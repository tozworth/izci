import { describe, expect, it, vi, afterEach } from 'vitest';
import { get } from 'svelte/store';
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

  it('forwards follower commands over the election channel', async () => {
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
    // Follower queue command forwards as an election request (no throw).
    const pending = client.store.client.queue({ kind: 'clear_up_next' }, 'fwd');
    const election = channel.posted.find(
      (message) => (message as { type?: string }).type === 'request'
    ) as { type: string; from: string; id: string; action: string; args: unknown[]; revision: number };
    expect(election).toMatchObject({ type: 'request', action: 'profile:queue' });
    expect(client.store.client.pending).toBe(1);
    // Owner reply arrives as an election result; follower resolves the core waiter.
    client.channel.handleMessage({
      type: 'result',
      to: 'client-1',
      id: election.id,
      value: { duplicate: false, appended: [], revision: 9, load: null, stop: false }
    });
    await expect(pending).resolves.toMatchObject({ revision: 9 });
    expect(client.store.client.pending).toBe(0);
    client.close();
  });

  it('executes forwarded follower requests on the owner worker', async () => {
    const channel = mockChannel();
    const worker = mockWorker();
    const owner = await createElectedProfileBinding({
      profile: 'default',
      selfId: 'owner-1',
      randomId: () => 'term-1',
      createChannel: () => channel,
      locks: mockLocks({ held: true }),
      spawnWorker: () => worker
    });
    expect(owner.isOwner).toBe(true);
    // Follower profile request arrives over the election channel.
    owner.channel.handleMessage({
      type: 'request',
      from: 'client-9',
      id: 'e-1',
      action: 'profile:queue',
      args: [{ command: { kind: 'clear_up_next' }, request: '9/follower' }],
      revision: 9
    });
    // Owner forwards to its worker with the follower core id preserved.
    await vi.waitFor(() => {
      expect((worker as unknown as { posted: unknown[] }).posted).toContainEqual({
        type: 'queue',
        command: { kind: 'clear_up_next' },
        request: '9/follower'
      });
    });
    // Worker replies; owner posts the election result for the follower.
    const posted = (worker as unknown as { posted: unknown[] }).posted;
    const forwarded = posted.at(-1) as { request: string };
    (worker.worker.onmessage as unknown as (event: MessageEvent) => void)({
      data: {
        type: 'result',
        request: forwarded.request,
        value: { duplicate: false, appended: [], revision: 9, load: null, stop: false }
      }
    } as unknown as MessageEvent);
    await vi.waitFor(() => {
      expect(channel.posted).toContainEqual({
        type: 'result',
        to: 'client-9',
        id: 'e-1',
        value: { duplicate: false, appended: [], revision: 9, load: null, stop: false }
      });
    });
    owner.close();
  });

  it('relays owner snapshots to attached followers', async () => {
    const ownerTransport = mockChannel();
    const followerTransport = mockChannel();
    const worker = mockWorker();
    const owner = await createElectedProfileBinding({
      profile: 'default',
      selfId: 'owner-1',
      randomId: () => 'term-1',
      createChannel: () => ownerTransport,
      locks: mockLocks({ held: true }),
      spawnWorker: () => worker
    });
    const follower = await createElectedProfileBinding({
      profile: 'default',
      selfId: 'client-1',
      createChannel: () => followerTransport,
      locks: mockLocks(null),
      spawnWorker: () => {
        throw new Error('followers never spawn');
      }
    });
    expect(owner.isOwner).toBe(true);
    expect(follower.isOwner).toBe(false);

    // BroadcastChannel semantics: posts cross to the other document, never echo.
    let deliveredOwner = 0;
    let deliveredFollower = 0;
    const pump = (): void => {
      for (let round = 0; round < 5; round += 1) {
        let moved = false;
        while (deliveredOwner < ownerTransport.posted.length) {
          follower.channel.handleMessage(ownerTransport.posted[deliveredOwner++]);
          moved = true;
        }
        while (deliveredFollower < followerTransport.posted.length) {
          owner.channel.handleMessage(followerTransport.posted[deliveredFollower++]);
          moved = true;
        }
        if (!moved) return;
      }
    };
    const emitOwnerSnapshot = (revision: number, access: string): void => {
      (worker.worker.onmessage as unknown as (event: MessageEvent) => void)({
        data: {
          type: 'snapshot',
          profile: {
            revision,
            catalog_revision: revision,
            sources: [],
            queue: { items: [], current: null, up_next: [] },
            position_seconds: 0
          },
          access,
          scan: { state: 'idle', root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
        }
      } as unknown as MessageEvent);
    };

    pump();
    expect(get(follower.store.access)).toBe('');
    emitOwnerSnapshot(2, 'granted');
    pump();
    expect(get(follower.store.queueFacade.view)?.revision).toBe(2);
    expect(get(follower.store.access)).toBe('granted');

    // A second generation flows after the ack round-trip, without any ticks.
    emitOwnerSnapshot(3, 'granted');
    pump();
    expect(get(follower.store.queueFacade.view)?.revision).toBe(3);

    // Wrong-term snapshots drop in the state machine; well-formed-term but
    // malformed payloads drop in the relay. Neither touches the facades.
    follower.channel.handleMessage({ type: 'snapshot', to: 'client-1', term: 'other-term', sequence: 9, observation: null });
    follower.channel.handleMessage({ type: 'snapshot', to: 'client-1', term: 'term-1', sequence: 9, observation: { bogus: true } });
    expect(get(follower.store.queueFacade.view)?.revision).toBe(3);
    expect(get(follower.store.access)).toBe('granted');

    owner.close();
    follower.close();
  });

  it('publishes nothing while the owner has no attached clients', async () => {
    const channel = mockChannel();
    const worker = mockWorker();
    const owner = await createElectedProfileBinding({
      profile: 'default',
      selfId: 'owner-1',
      randomId: () => 'term-1',
      createChannel: () => channel,
      locks: mockLocks({ held: true }),
      spawnWorker: () => worker
    });
    (worker.worker.onmessage as unknown as (event: MessageEvent) => void)({
      data: {
        type: 'snapshot',
        profile: {
          revision: 1,
          catalog_revision: 1,
          sources: [],
          queue: { items: [], current: null, up_next: [] },
          position_seconds: 0
        },
        access: 'granted'
      }
    } as unknown as MessageEvent);
    expect(get(owner.store.queueFacade.view)?.revision).toBe(1);
    expect(channel.posted.filter((message) => (message as { type?: string }).type === 'snapshot')).toEqual([]);
    owner.close();
  });
});
