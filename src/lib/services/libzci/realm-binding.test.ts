import { describe, expect, it, vi, afterEach } from 'vitest';
import { getFlaggedBinding, getFlaggedProfileStore, closeFlaggedBinding } from './flagged-binding';
import { setupFlaggedRealmBinding } from './realm-binding';
import type { OwnerChannelLocks, OwnerChannelTransport } from './owner-channel';
import type { ProfileOwnerHandle } from './profile-owner';

function mockDirectWorker(posted: unknown[] = []): { workerClass: unknown } {
  class MockWorker {
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror: unknown = null;
    constructor(public url: URL, public options: { type: string }) {}
    postMessage(message: unknown): void {
      posted.push(message);
    }
    terminate(): void {}
  }
  return { workerClass: MockWorker };
}

function mockChannel(): OwnerChannelTransport & { posted: unknown[] } {
  const posted: unknown[] = [];
  let handler: ((message: unknown) => void) | null = null;
  const transport = {
    posted,
    postMessage(message: unknown): void {
      posted.push(message);
    },
    close(): void {}
  } as OwnerChannelTransport & { posted: unknown[] };
  Object.defineProperty(transport, 'onmessage', {
    get: () => handler,
    set: (next: ((message: unknown) => void) | null) => {
      handler = next;
    }
  });
  return transport;
}

function mockLocks(granted: unknown): OwnerChannelLocks {
  return {
    request: async (_name: string, _options: { ifAvailable: boolean }, callback: (lock: unknown) => Promise<void>) => {
      await callback(granted);
    }
  };
}

function mockOwnerWorker(): ProfileOwnerHandle & { terminate: ReturnType<typeof vi.fn> } {
  const terminate = vi.fn();
  const inner = {
    postMessage(): void {},
    terminate,
    onmessage: null as unknown,
    onerror: null as unknown
  } as unknown as Worker;
  const handle = { worker: inner, name: 'default' } as unknown as ProfileOwnerHandle & {
    terminate: ReturnType<typeof vi.fn>;
  };
  (handle as { terminate: ReturnType<typeof vi.fn> }).terminate = terminate;
  return handle;
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('flagged realm bootstrap', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('stays inert when the flag is off', () => {
    const spawnWorker = vi.fn(() => mockOwnerWorker());
    const teardown = vi.fn();
    for (const search of ['', '?libzci-profile=0', '?other=1']) {
      setupFlaggedRealmBinding({ search, spawnWorker, createChannel: () => mockChannel(), locks: mockLocks({}), onTeardown: teardown });
    }
    expect(spawnWorker).not.toHaveBeenCalled();
    expect(teardown).not.toHaveBeenCalled();
    expect(getFlaggedBinding()).toBeNull();
  });

  it('takes the direct binding without election APIs and tears down on pagehide', () => {
    const { workerClass } = mockDirectWorker();
    vi.stubGlobal('Worker', workerClass as never);
    let teardown: (() => void) | undefined;
    setupFlaggedRealmBinding({
      search: '?libzci-profile=1',
      locks: null,
      createChannel: null,
      onTeardown: (handler) => {
        teardown = handler;
      }
    });
    expect(getFlaggedProfileStore()).not.toBeNull();
    expect(teardown).toBeDefined();
    teardown?.();
    expect(getFlaggedBinding()).toBeNull();
  });

  it('reports direct-spawn failures through onError without publishing', () => {
    const errors: Error[] = [];
    setupFlaggedRealmBinding({
      search: '?libzci-profile=1',
      locks: null,
      createChannel: null,
      onError: (error) => {
        errors.push(error);
      },
      onTeardown: () => undefined
    });
    // No Worker stub: the real spawn throws in the unit realm.
    expect(getFlaggedBinding()).toBeNull();
    expect(errors).toHaveLength(1);
  });

  it('elects an owner with a worker when the lock is granted', async () => {
    const worker = mockOwnerWorker();
    const spawnWorker = vi.fn(() => worker);
    const errors: Error[] = [];
    let teardown: (() => void) | undefined;
    setupFlaggedRealmBinding({
      search: '?libzci-profile=1',
      createChannel: () => mockChannel(),
      locks: mockLocks({ held: true }),
      spawnWorker,
      onError: (error) => {
        errors.push(error);
      },
      onTeardown: (handler) => {
        teardown = handler;
      }
    });
    await flush();
    expect(errors).toEqual([]);
    expect(spawnWorker).toHaveBeenCalledWith('default');
    expect(getFlaggedProfileStore()).not.toBeNull();
    teardown?.();
    expect(getFlaggedBinding()).toBeNull();
    expect(worker.terminate).toHaveBeenCalled();
  });

  it('elects a follower without spawning when the lock is held elsewhere', async () => {
    const spawnWorker = vi.fn(() => mockOwnerWorker());
    setupFlaggedRealmBinding({
      search: '?libzci-profile=1',
      createChannel: () => mockChannel(),
      locks: mockLocks(null),
      spawnWorker,
      onTeardown: () => undefined
    });
    await flush();
    expect(spawnWorker).not.toHaveBeenCalled();
    const binding = getFlaggedBinding();
    if (binding && 'isOwner' in binding) {
      expect(binding.isOwner).toBe(false);
      expect(getFlaggedProfileStore()).toBe(binding.store);
    } else {
      expect.unreachable('expected the elected follower shape');
    }
  });

  it('falls back to the direct binding when election fails', async () => {
    const { workerClass } = mockDirectWorker();
    vi.stubGlobal('Worker', workerClass as never);
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const errors: Error[] = [];
    setupFlaggedRealmBinding({
      search: '?libzci-profile=1',
      createChannel: () => {
        throw new Error('channel boom');
      },
      locks: mockLocks({ held: true }),
      spawnWorker: () => mockOwnerWorker(),
      onError: (error) => {
        errors.push(error);
      },
      onTeardown: () => undefined
    });
    await flush();
    // Election died opening the channel; the direct binding still publishes.
    expect(getFlaggedProfileStore()).not.toBeNull();
    expect(errors).toEqual([]);
    expect(errorLog).toHaveBeenCalled();
  });

  it('ticks elected channels until teardown, never for direct bindings', async () => {
    const { ELECTION_TICK_MS } = await import('./owner-election');
    const channel = mockChannel();
    const worker = mockOwnerWorker();
    const scheduled: { handler: () => void; ms: number }[] = [];
    const cleared: unknown[] = [];
    let teardown: (() => void) | undefined;
    setupFlaggedRealmBinding({
      search: '?libzci-profile=1',
      createChannel: () => channel,
      locks: mockLocks({ held: true }),
      spawnWorker: () => worker,
      onTeardown: (handler) => {
        teardown = handler;
      },
      scheduleTick: (handler, ms) => {
        const handle = scheduled.length;
        scheduled.push({ handler, ms });
        return handle;
      },
      clearTick: (handle) => {
        cleared.push(handle);
      }
    });
    await flush();
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0].ms).toBe(ELECTION_TICK_MS);

    // The liveness tick re-announces ownership (and would retry snapshots).
    channel.posted.length = 0;
    scheduled[0].handler();
    expect(channel.posted).toContainEqual(expect.objectContaining({ type: 'owner' }));

    teardown?.();
    expect(cleared).toEqual([0]);
    expect(getFlaggedBinding()).toBeNull();
  });

  it('ticks follower hellos so the owner keeps the client registered', async () => {
    const channel = mockChannel();
    const scheduled: { handler: () => void; ms: number }[] = [];
    setupFlaggedRealmBinding({
      search: '?libzci-profile=1',
      createChannel: () => channel,
      locks: mockLocks(null),
      spawnWorker: () => mockOwnerWorker(),
      onTeardown: () => undefined,
      scheduleTick: (handler, ms) => {
        const handle = scheduled.length;
        scheduled.push({ handler, ms });
        return handle;
      },
      clearTick: () => undefined
    });
    await flush();
    expect(scheduled).toHaveLength(1);
    channel.posted.length = 0;
    scheduled[0].handler();
    expect(channel.posted).toContainEqual({ type: 'hello', from: expect.any(String) });
  });

  it('schedules no tick for direct bindings', () => {
    const { workerClass } = mockDirectWorker();
    vi.stubGlobal('Worker', workerClass as never);
    const scheduleTick = vi.fn(() => 0);
    setupFlaggedRealmBinding({
      search: '?libzci-profile=1',
      locks: null,
      createChannel: null,
      onTeardown: () => undefined,
      scheduleTick
    });
    expect(getFlaggedProfileStore()).not.toBeNull();
    expect(scheduleTick).not.toHaveBeenCalled();
  });
});
