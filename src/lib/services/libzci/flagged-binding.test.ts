import { describe, expect, it, vi, afterEach } from 'vitest';
import { get } from 'svelte/store';
import { createProfileBinding } from './profile-binding';
import { createElectedProfileBinding } from './elected-binding';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  getFlaggedProfileStore,
  getFlaggedWorkerHandle,
  isFlaggedOwner,
  setFlaggedBinding
} from './flagged-binding';
import type { OwnerChannelLocks, OwnerChannelTransport } from './owner-channel';
import type { ProfileOwnerHandle } from './profile-owner';

function mockDirectWorker(): { workerClass: unknown; posted: unknown[] } {
  const posted: unknown[] = [];
  class MockWorker {
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror: unknown = null;
    constructor(public url: URL, public options: { type: string }) {}
    postMessage(message: unknown): void {
      posted.push(message);
    }
    terminate(): void {}
  }
  return { workerClass: MockWorker, posted };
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

function mockOwnerWorker(): ProfileOwnerHandle & { posted: unknown[]; terminate: ReturnType<typeof vi.fn> } {
  const posted: unknown[] = [];
  const terminate = vi.fn();
  const inner = {
    postMessage(message: unknown): void {
      posted.push(message);
    },
    terminate,
    onmessage: null as unknown,
    onerror: null as unknown
  } as unknown as Worker;
  const handle = { worker: inner, name: 'default' } as unknown as ProfileOwnerHandle & {
    posted: unknown[];
    terminate: ReturnType<typeof vi.fn>;
  };
  (handle as { posted: unknown[] }).posted = posted;
  (handle as { terminate: ReturnType<typeof vi.fn> }).terminate = terminate;
  return handle;
}

describe('flagged binding singleton', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('starts empty and stays empty until main.ts publishes a binding', () => {
    expect(getFlaggedBinding()).toBeNull();
    expect(getFlaggedProfileStore()).toBeNull();
    expect(isFlaggedOwner()).toBe(false);
    expect(getFlaggedWorkerHandle()).toBeNull();
    expect(() => closeFlaggedBinding('no binding')).not.toThrow();
  });

  it('publishes a direct binding with its store, owner flag, and worker handle', () => {
    const { workerClass } = mockDirectWorker();
    vi.stubGlobal('Worker', workerClass as never);
    const binding = createProfileBinding('default');
    setFlaggedBinding(binding);

    expect(getFlaggedBinding()).toBe(binding);
    expect(getFlaggedProfileStore()).toBe(binding.store);
    expect(isFlaggedOwner()).toBe(true);
    expect(getFlaggedWorkerHandle()).toBe(binding.handle);
    // Unified observation is reachable without touching the worker.
    expect(get(binding.store.queueFacade.view)).toBeNull();
    expect(get(binding.store.access)).toBe('');
    expect(get(binding.store.observation)).toMatchObject({ access: '', queue: null, catalog: null });

    closeFlaggedBinding('test done');
    expect(getFlaggedBinding()).toBeNull();
    expect(getFlaggedProfileStore()).toBeNull();
    expect(isFlaggedOwner()).toBe(false);
  });

  it('publishes an elected owner with its worker and closes the worker on teardown', async () => {
    const channel = mockChannel();
    const worker = mockOwnerWorker();
    const owner = await createElectedProfileBinding({
      profile: 'default',
      selfId: 'owner-1',
      randomId: () => 'term-1',
      createChannel: () => channel,
      locks: mockLocks({ held: true }),
      spawnWorker: () => worker
    });
    expect(owner.isOwner).toBe(true);
    setFlaggedBinding(owner);

    expect(getFlaggedProfileStore()).toBe(owner.store);
    expect(isFlaggedOwner()).toBe(true);
    expect(getFlaggedWorkerHandle()).toBe(worker);

    // Snapshot observation flows through the same store main.ts publishes.
    const store = getFlaggedProfileStore();
    store?.client.handleMessage({
      type: 'snapshot',
      profile: {
        revision: 4,
        catalog_revision: 4,
        sources: [],
        queue: { items: [], current: null, up_next: [] },
        position_seconds: 0
      },
      access: 'granted'
    });
    expect(get(store!.access)).toBe('granted');

    closeFlaggedBinding('test done');
    expect(worker.terminate).toHaveBeenCalled();
    expect(getFlaggedBinding()).toBeNull();
  });

  it('publishes an elected follower without a worker handle', async () => {
    const channel = mockChannel();
    let spawned = 0;
    const follower = await createElectedProfileBinding({
      profile: 'default',
      selfId: 'client-1',
      createChannel: () => channel,
      locks: mockLocks(null),
      spawnWorker: () => {
        spawned += 1;
        return mockOwnerWorker();
      }
    });
    expect(follower.isOwner).toBe(false);
    expect(spawned).toBe(0);
    setFlaggedBinding(follower);

    expect(getFlaggedProfileStore()).toBe(follower.store);
    expect(isFlaggedOwner()).toBe(false);
    expect(getFlaggedWorkerHandle()).toBeNull();

    closeFlaggedBinding('test done');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('replaces the binding and closes the previous one only when asked', () => {
    const { workerClass } = mockDirectWorker();
    vi.stubGlobal('Worker', workerClass as never);
    const first = createProfileBinding('first');
    const second = createProfileBinding('second');
    const firstClose = vi.spyOn(first, 'close');
    setFlaggedBinding(first);
    expect(getFlaggedProfileStore()).toBe(first.store);

    // Publishing a new binding swaps the singleton; the previous binding
    // stays alive until its own close (main.ts never double-publishes).
    setFlaggedBinding(second);
    expect(getFlaggedProfileStore()).toBe(second.store);
    expect(firstClose).not.toHaveBeenCalled();

    closeFlaggedBinding('test done');
    expect(getFlaggedBinding()).toBeNull();
    first.close();
    second.close();
  });
});
