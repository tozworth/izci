import { describe, expect, it, vi } from 'vitest';
import { createOwnerChannel, type OwnerChannelLocks, type OwnerChannelTransport } from './owner-channel';

function mockChannel(): OwnerChannelTransport & { posted: unknown[]; inject(data: unknown): void } {
  const posted: unknown[] = [];
  let handler: ((message: unknown) => void) | null = null;
  const transport = {
    posted,
    postMessage(message: unknown): void {
      posted.push(message);
    },
    close(): void {},
    inject(data: unknown): void {
      handler?.(data);
    }
  } as OwnerChannelTransport & { posted: unknown[]; inject(data: unknown): void };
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

describe('owner channel wiring', () => {
  it('validates the profile namespace', () => {
    const channel = mockChannel();
    expect(() =>
      createOwnerChannel({ profile: 'bad name!', createChannel: () => channel, locks: mockLocks(null) })
    ).toThrow('Invalid profile name');
  });

  it('becomes owner when the lock is granted and announces its term', async () => {
    const channel = mockChannel();
    const owner = createOwnerChannel({
      profile: 'default',
      selfId: 'owner-1',
      randomId: () => 'term-1',
      createChannel: () => channel,
      locks: mockLocks({ held: true })
    });
    expect(owner.channelName).toBe('izci-v1-default');
    expect(owner.lockName).toBe('izci-profile-v1-default');
    await owner.acquire();
    expect(owner.state.isOwner).toBe(true);
    expect(owner.state.term).toBe('term-1');
    expect(channel.posted).toContainEqual({ type: 'owner', term: 'term-1' });
    owner.close();
  });

  it('stays client when the lock is unavailable and says hello', async () => {
    const channel = mockChannel();
    const client = createOwnerChannel({
      profile: 'default',
      selfId: 'client-1',
      createChannel: () => channel,
      locks: mockLocks(null)
    });
    await client.acquire();
    expect(client.state.isOwner).toBe(false);
    expect(channel.posted).toContainEqual({ type: 'hello', from: 'client-1' });
    client.close();
  });

  it('routes owner hello into snapshots and client snapshots into acks', () => {
    const ownerChannel = mockChannel();
    const owner = createOwnerChannel({
      profile: 'default',
      selfId: 'owner-1',
      randomId: () => 'term-1',
      createChannel: () => ownerChannel,
      locks: mockLocks({ held: true })
    });
    owner.state.isOwner = true;
    owner.state.term = 'term-1';
    const observations: unknown[] = [];
    const clientChannel = mockChannel();
    const seen: string[] = [];
    const client = createOwnerChannel({
      profile: 'default',
      selfId: 'client-1',
      createChannel: () => clientChannel,
      locks: mockLocks(null),
      onObservation: (observation) => void observations.push(observation),
      onConnected: () => void seen.push('connected')
    });
    // Client learns the owner term and answers hello.
    client.handleMessage({ type: 'owner', term: 'term-1' });
    expect(clientChannel.posted).toContainEqual({ type: 'hello', from: 'client-1' });
    // Owner publishes, then routes the client hello into a snapshot post.
    owner.publish({ profile: { revision: 1 } });
    owner.handleMessage({ type: 'hello', from: 'client-1' });
    const snapshot = ownerChannel.posted.find((message) => (message as { type?: string }).type === 'snapshot');
    expect(snapshot).toMatchObject({ type: 'snapshot', to: 'client-1', term: 'term-1' });
    // Client observes the snapshot, connects once, and acks it.
    client.handleMessage(snapshot);
    expect(observations).toHaveLength(1);
    expect(seen).toEqual(['connected']);
    expect(clientChannel.posted).toContainEqual({
      type: 'ack',
      from: 'client-1',
      sequence: (snapshot as { sequence: number }).sequence
    });
    owner.close();
    client.close();
  });

  it('executes owner requests and ignores malformed traffic', () => {
    const ownerChannel = mockChannel();
    const results: Array<[string, { value?: unknown; error?: string }]> = [];
    const owner = createOwnerChannel({
      profile: 'default',
      selfId: 'owner-1',
      createChannel: () => ownerChannel,
      locks: mockLocks({ held: true }),
      execute: (action) => ({ value: `ran:${action}` }),
      onResult: (id, outcome) => void results.push([id, outcome])
    });
    owner.state.isOwner = true;
    owner.state.term = 'term-1';
    owner.handleMessage({ type: 'request', from: 'client-1', id: 'a', action: 'queue', args: [], revision: 1 });
    expect(ownerChannel.posted).toContainEqual({ type: 'result', to: 'client-1', id: 'a', value: 'ran:queue' });
    // Malformed traffic never throws or posts.
    const posted = ownerChannel.posted.length;
    owner.handleMessage({ type: 'bogus' });
    owner.handleMessage(null);
    expect(ownerChannel.posted).toHaveLength(posted);
    owner.close();
  });

  it('ticks liveness and stops posting after close', async () => {
    const channel = mockChannel();
    const errors: string[] = [];
    const binding = createOwnerChannel({
      profile: 'default',
      selfId: 'client-1',
      createChannel: () => channel,
      locks: mockLocks(null),
      onError: (message) => void errors.push(message)
    });
    binding.tick();
    expect(channel.posted).toContainEqual({ type: 'hello', from: 'client-1' });
    binding.close();
    const posted = channel.posted.length;
    binding.tick();
    binding.handleMessage({ type: 'owner', term: 'term-9' });
    expect(channel.posted).toHaveLength(posted);
    expect(errors).toHaveLength(0);
  });

  it('executes forwarded profile requests asynchronously without the state machine', async () => {
    const ownerChannel = mockChannel();
    const owner = createOwnerChannel({
      profile: 'default',
      selfId: 'owner-1',
      createChannel: () => ownerChannel,
      locks: mockLocks({ held: true }),
      executeForwarded: async (action, args) => ({ value: `forwarded:${action}:${JSON.stringify(args)}` })
    });
    owner.state.isOwner = true;
    owner.state.term = 'term-1';
    owner.handleMessage({
      type: 'request',
      from: 'client-1',
      id: 'f1',
      action: 'profile:queue',
      args: [{ command: { kind: 'clear_up_next' }, request: '9/q' }],
      revision: 9
    });
    await vi.waitFor(() => {
      expect(ownerChannel.posted).toContainEqual({
        type: 'result',
        to: 'client-1',
        id: 'f1',
        value: 'forwarded:profile:queue:[{"command":{"kind":"clear_up_next"},"request":"9/q"}]'
      });
    });
    // Non-profile requests still use the synchronous state machine.
    owner.handleMessage({ type: 'request', from: 'client-1', id: 's1', action: 'queue', args: [], revision: 1 });
    expect(ownerChannel.posted).toContainEqual({
      type: 'result',
      to: 'client-1',
      id: 's1',
      error: 'No owner executor'
    });
    owner.close();
  });

  it('ignores forwarded profile requests when not owner', () => {
    const channel = mockChannel();
    const client = createOwnerChannel({
      profile: 'default',
      selfId: 'client-1',
      createChannel: () => channel,
      locks: mockLocks(null),
      executeForwarded: async () => ({ value: 'must-not-run' })
    });
    client.handleMessage({
      type: 'request',
      from: 'client-2',
      id: 'f1',
      action: 'profile:queue',
      args: [{}],
      revision: 1
    });
    expect(channel.posted).not.toContainEqual(expect.objectContaining({ type: 'result', to: 'client-2', id: 'f1' }));
    client.close();
  });
});
