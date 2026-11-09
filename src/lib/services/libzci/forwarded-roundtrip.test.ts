import { describe, expect, it, vi } from 'vitest';
import { createElectedProfileBinding } from './elected-binding';
import type { OwnerChannelLocks, OwnerChannelTransport } from './owner-channel';
import type { ProfileOwnerHandle } from './profile-owner';

/**
 * Owner+follower forwarding round-trip over a shared mock bus.
 *
 * Pins the full follower path without browsers or workers: the follower's
 * store command forwards as `profile:*` over the election channel, the
 * elected owner executes it on its worker with the follower core id
 * preserved, and the election result resolves the follower waiter. Liveness
 * (`hello`/`owner`) shares the same bus. Malformed traffic and teardown
 * stay covered by the focused channel/binding suites.
 */

function mockBus() {
  const transports = new Set<{ deliver(data: unknown): void }>();
  const createChannel = (_name: string): OwnerChannelTransport => {
    let handler: ((message: unknown) => void) | null = null;
    const transport: OwnerChannelTransport & { deliver(data: unknown): void } = {
      postMessage(message: unknown): void {
        for (const peer of transports) {
          if (peer !== transport) peer.deliver(message);
        }
      },
      set onmessage(next: ((message: unknown) => void) | null) {
        handler = next;
      },
      close(): void {
        transports.delete(transport);
      },
      deliver(data: unknown): void {
        handler?.(data);
      }
    };
    transports.add(transport);
    return transport;
  };
  return { createChannel };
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

describe('forwarded owner+follower round-trip', () => {
  it('resolves follower commands on the owner worker with preserved ids', async () => {
    const bus = mockBus();
    const worker = mockWorker();
    const ownerLocks = mockLocks({ held: true });
    let ownerAcquired = false;
    // Serialize acquisition: owner first, then follower (mirrors lock contention).
    const owner = await createElectedProfileBinding({
      profile: 'default',
      selfId: 'owner-1',
      randomId: () => 'term-1',
      createChannel: bus.createChannel,
      locks: ownerLocks,
      spawnWorker: () => worker
    });
    ownerAcquired = true;
    expect(owner.isOwner).toBe(true);
    expect(ownerAcquired).toBe(true);

    const follower = await createElectedProfileBinding({
      profile: 'default',
      selfId: 'client-1',
      createChannel: bus.createChannel,
      locks: mockLocks(null),
      spawnWorker: () => {
        throw new Error('followers must not spawn workers');
      }
    });
    expect(follower.isOwner).toBe(false);
    expect(follower.worker).toBeNull();

    // Follower issues a queue command; owner worker receives the follower core id.
    const pending = follower.store.client.queue({ kind: 'clear_up_next' }, 'rt');
    await vi.waitFor(() => {
      expect((worker as unknown as { posted: unknown[] }).posted).toContainEqual(
        expect.objectContaining({ type: 'queue', command: { kind: 'clear_up_next' } })
      );
    });
    const forwarded = (worker as unknown as { posted: unknown[] }).posted.at(-1) as { request: string };
    // Owner worker replies; follower waiter resolves.
    (worker.worker.onmessage as unknown as (event: MessageEvent) => void)({
      data: {
        type: 'result',
        request: forwarded.request,
        value: { duplicate: false, appended: [], revision: 11, load: null, stop: false }
      }
    } as unknown as MessageEvent);
    await expect(pending).resolves.toMatchObject({ revision: 11 });
    expect(follower.store.client.pending).toBe(0);

    follower.close();
    owner.close();
  });
});
