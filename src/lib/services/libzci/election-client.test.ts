import { describe, expect, it, vi } from 'vitest';
import {
  createElectionState,
  enqueueElectionRequest,
  handleElectionMessage,
  pendingSnapshotEffects,
  publishElectionObservation,
  tickElection,
  type ElectionEffect
} from './election-client';
import type { ElectionMessage } from './owner-election';

function posts(effects: ElectionEffect[]): ElectionMessage[] {
  return effects.filter((effect) => effect.kind === 'post').map((effect) => (effect as { message: ElectionMessage }).message);
}

describe('election client state machine', () => {
  it('tracks owner terms and answers with hello', () => {
    const client = createElectionState('doc-1');
    const effects = handleElectionMessage(client, { type: 'owner', term: 'term-1' }, { now: 1_000 });
    expect(client.term).toBe('term-1');
    expect(client.heartbeat).toBe(1_000);
    expect(posts(effects)).toEqual([{ type: 'hello', from: 'doc-1' }]);
    // Same term re-announced: heartbeat moves, no hello storm.
    const again = handleElectionMessage(client, { type: 'owner', term: 'term-1' }, { now: 2_000 });
    expect(client.heartbeat).toBe(2_000);
    expect(posts(again)).toEqual([]);
    expect(() => createElectionState('')).toThrow();
  });

  it('registers hello clients and serves snapshots by sequence', () => {
    const owner = createElectionState('owner');
    owner.isOwner = true;
    owner.term = 'term-1';
    publishElectionObservation(owner, { revision: 4 });
    const hello = handleElectionMessage(owner, { type: 'hello', from: 'doc-1' }, { now: 1_000 });
    expect(posts(hello).map((message) => message.type).sort()).toEqual(['owner', 'snapshot']);
    // stalled documents get one snapshot in flight; acks release the next.
    const snapshot = posts(hello).find((message) => message.type === 'snapshot') as { sequence: number };
    const ack = handleElectionMessage(owner, { type: 'ack', from: 'doc-1', sequence: snapshot.sequence }, { now: 2_000 });
    expect(posts(ack)).toEqual([]);
    publishElectionObservation(owner, { revision: 5 });
    expect(posts(pendingSnapshotEffects(owner))).toHaveLength(1);
    // Client cap enforced.
    for (let index = 0; index < 20; index += 1) {
      handleElectionMessage(owner, { type: 'hello', from: `doc-${index}` }, { now: 3_000 });
    }
    expect(owner.clients.size).toBe(16);
  });

  it('delivers snapshots to attached documents with ack/observe', () => {
    const client = createElectionState('doc-1');
    client.term = 'term-1';
    const effects = handleElectionMessage(
      client,
      { type: 'snapshot', to: 'doc-1', term: 'term-1', sequence: 2, observation: { revision: 4 } },
      { now: 1_000 }
    );
    expect(client.connected).toBe(true);
    expect(effects).toContainEqual({ kind: 'connected' });
    expect(effects).toContainEqual({ kind: 'observe', observation: { revision: 4 } });
    expect(posts(effects)).toEqual([{ type: 'ack', from: 'doc-1', sequence: 2 }]);
    // Wrong term/to stays silent.
    expect(
      handleElectionMessage(client, { type: 'snapshot', to: 'doc-2', term: 'term-1', sequence: 3, observation: null }, { now: 2_000 })
    ).toEqual([]);
  });

  it('executes owner requests once and replays duplicates from cache', () => {
    const owner = createElectionState('owner');
    owner.isOwner = true;
    owner.term = 'term-1';
    const execute = vi.fn(() => ({ value: 42 }));
    const request: ElectionMessage = { type: 'request', from: 'doc-1', id: 'req-1', action: 'queue', args: [], revision: 4 };
    const first = handleElectionMessage(owner, request, { now: 1_000, execute });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(posts(first)).toEqual([{ type: 'result', to: 'doc-1', id: 'req-1', value: 42 }]);
    const second = handleElectionMessage(owner, request, { now: 2_000, execute });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(posts(second)).toEqual([{ type: 'result', to: 'doc-1', id: 'req-1', value: 42 }]);
    // Executor failures surface as error results, not throws.
    const failing = handleElectionMessage(
      owner,
      { type: 'request', from: 'doc-1', id: 'req-2', action: 'queue', args: [], revision: 4 },
      { now: 3_000, execute: () => { throw new Error('core busy'); } }
    );
    expect(posts(failing)).toEqual([{ type: 'result', to: 'doc-1', id: 'req-2', error: 'Error: core busy' }]);
  });

  it('resolves document results and enforces the pending cap', () => {
    const client = createElectionState('doc-1');
    const seen: unknown[] = [];
    const message = enqueueElectionRequest(client, 'queue', [], 4, 'req-1', 1_000);
    expect(message).toMatchObject({ type: 'request', from: 'doc-1', id: 'req-1' });
    const effects = handleElectionMessage(
      client,
      { type: 'result', to: 'doc-1', id: 'req-1', value: 7 },
      { now: 2_000, onLocalResult: (_id, outcome) => seen.push(outcome) }
    );
    expect(effects).toEqual([]);
    expect(client.pending.size).toBe(0);
    expect(seen).toEqual([{ value: 7 }]);
    for (let index = 0; index < 32; index += 1) {
      enqueueElectionRequest(client, 'queue', [], 4, `req-${index}`, 3_000);
    }
    expect(() => enqueueElectionRequest(client, 'queue', [], 4, 'req-overflow', 3_000)).toThrow('budget exhausted');
  });

  it('ticks heartbeats, owner loss, and request timeouts', () => {
    const owner = createElectionState('owner');
    owner.isOwner = true;
    owner.term = 'term-1';
    expect(posts(tickElection(owner, 1_000))).toEqual([{ type: 'owner', term: 'term-1' }]);
    const client = createElectionState('doc-1');
    client.latest = { revision: 4 };
    client.heartbeat = 0;
    const effects = tickElection(client, 3_501);
    expect(posts(effects)).toEqual([{ type: 'hello', from: 'doc-1' }]);
    expect(effects).toContainEqual({
      kind: 'observe',
      observation: { revision: 4, ownership: 'owner lost; reopening paused' }
    });
    enqueueElectionRequest(client, 'queue', [], 4, 'req-stale', 0);
    const timeout = tickElection(client, 30_001);
    expect(timeout).toContainEqual({ kind: 'error', message: 'Owner unavailable; reconnect and inspect the saved revision' });
    expect(client.pending.size).toBe(0);
    // Malformed channel traffic is ignored.
    expect(handleElectionMessage(client, { type: 'bogus' } as never, { now: 0 })).toEqual([]);
  });
});
