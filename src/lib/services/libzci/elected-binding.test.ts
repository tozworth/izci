import { describe, expect, it, vi, afterEach } from 'vitest';
import { createElectedProfileBinding } from './elected-binding';
import type { OwnerChannelLocks, OwnerChannelTransport } from './owner-channel';
import type { ProfileOwnerHandle } from './profile-owner';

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

function mockWorker(): ProfileOwnerHandle & { posted: unknown[]; terminate: ReturnType<typeof vi.fn> } {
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

describe('elected profile binding', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('spawns the worker only when elected owner', async () => {
    const channel = mockChannel();
    const worker = mockWorker();
    const spawned: string[] = [];
    const owner = await createElectedProfileBinding({
      profile: 'default',
      selfId: 'owner-1',
      randomId: () => 'term-1',
      createChannel: () => channel,
      locks: mockLocks({ held: true }),
      spawnWorker: (name) => {
        spawned.push(name);
        return worker;
      }
    });
    expect(owner.isOwner).toBe(true);
    expect(spawned).toEqual(['default']);
    expect(owner.worker).not.toBeNull();
    expect(channel.posted).toContainEqual({ type: 'owner', term: 'term-1' });
    // Owner posts flow to the worker; simulate the worker result.
    const pending = owner.store.client.queue({ kind: 'clear_up_next' }, 'test');
    const last = (worker as unknown as { posted: unknown[] }).posted.at(-1) as { request: string };
    expect(last).toMatchObject({ type: 'queue' });
    (worker.worker.onmessage as unknown as (event: MessageEvent) => void)({
      data: {
        type: 'result',
        request: last.request,
        value: { duplicate: false, appended: [], revision: 5, load: null, stop: false }
      }
    } as unknown as MessageEvent);
    await expect(pending).resolves.toMatchObject({ revision: 5 });
    owner.close();
    expect((worker as unknown as { terminate: ReturnType<typeof vi.fn> }).terminate).toHaveBeenCalled();
  });

  it('creates no worker for followers and fails commands fast', async () => {
    const channel = mockChannel();
    let spawned = 0;
    const client = await createElectedProfileBinding({
      profile: 'default',
      selfId: 'client-1',
      createChannel: () => channel,
      locks: mockLocks(null),
      spawnWorker: () => {
        spawned += 1;
        return mockWorker();
      }
    });
    expect(client.isOwner).toBe(false);
    expect(client.worker).toBeNull();
    expect(spawned).toBe(0);
    expect(channel.posted).toContainEqual({ type: 'hello', from: 'client-1' });
    await expect(client.store.client.restore()).rejects.toThrow('owned by another document');
    // Throwing transports leave no orphaned request behind.
    expect(client.store.client.pending).toBe(0);
    client.close();
  });
});
