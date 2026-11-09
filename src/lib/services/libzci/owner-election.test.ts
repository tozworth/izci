import { describe, expect, it } from 'vitest';
import {
  ELECTION_CLIENT_SEEN_MS,
  ELECTION_MAX_CLIENTS,
  ELECTION_MAX_PENDING,
  ELECTION_MAX_RESULTS,
  ELECTION_OWNER_TIMEOUT_MS,
  ELECTION_REQUEST_TIMEOUT_MS,
  ELECTION_TICK_MS,
  ElectionResultCache,
  isElectionOwnerLost,
  isElectionRequestStale,
  makeElectionRequestKey,
  parseElectionRequestKey,
  pruneElectionClients,
  validateElectionMessage,
  type ElectionClientRecord
} from './owner-election';
import { OWNER_MAX_IN_FLIGHT } from './owner-client';

describe('owner election boundary', () => {
  it('pins budgets and timeouts shared with the crude runtime', () => {
    expect(ELECTION_TICK_MS).toBe(1_000);
    expect(ELECTION_OWNER_TIMEOUT_MS).toBe(3_500);
    expect(ELECTION_CLIENT_SEEN_MS).toBe(30_000);
    expect(ELECTION_REQUEST_TIMEOUT_MS).toBe(30_000);
    expect(ELECTION_MAX_CLIENTS).toBe(16);
    expect(ELECTION_MAX_RESULTS).toBe(64);
    expect(ELECTION_MAX_PENDING).toBe(OWNER_MAX_IN_FLIGHT);
    expect(OWNER_MAX_IN_FLIGHT).toBe(32);
  });

  it('accepts well-formed election messages', () => {
    expect(() => validateElectionMessage({ type: 'hello', from: 'doc-1' })).not.toThrow();
    expect(() => validateElectionMessage({ type: 'owner', term: 'term-1' })).not.toThrow();
    expect(() =>
      validateElectionMessage({ type: 'snapshot', to: 'doc-1', term: 'term-1', sequence: 2, observation: null })
    ).not.toThrow();
    expect(() => validateElectionMessage({ type: 'ack', from: 'doc-1', sequence: 2 })).not.toThrow();
    expect(() => validateElectionMessage({ type: 'error', term: 'term-1', error: 'boom' })).not.toThrow();
    expect(() =>
      validateElectionMessage({ type: 'request', from: 'doc-1', id: 'req-1', action: 'queue', args: [], revision: 4 })
    ).not.toThrow();
    expect(() => validateElectionMessage({ type: 'result', to: 'doc-1', id: 'req-1', value: 1 })).not.toThrow();
    expect(() => validateElectionMessage({ type: 'result', to: 'doc-1', id: 'req-1', error: 'busy' })).not.toThrow();
  });

  it('rejects malformed election messages', () => {
    expect(() => validateElectionMessage({ type: 'hello', from: '' })).toThrow();
    expect(() => validateElectionMessage({ type: 'owner', term: '' })).toThrow();
    expect(() =>
      validateElectionMessage({ type: 'snapshot', to: 'doc-1', term: 'term-1', sequence: -1, observation: null })
    ).toThrow();
    expect(() => validateElectionMessage({ type: 'ack', from: 'doc-1', sequence: 1.5 })).toThrow();
    expect(() => validateElectionMessage({ type: 'error', term: 'term-1', error: '' })).toThrow();
    expect(() =>
      validateElectionMessage({ type: 'request', from: 'doc/1', id: 'req-1', action: 'queue', args: [], revision: 0 })
    ).toThrow();
    expect(() =>
      validateElectionMessage({ type: 'request', from: 'doc-1', id: 'req-1', action: '', args: [], revision: 0 })
    ).toThrow();
    expect(() =>
      validateElectionMessage({ type: 'request', from: 'doc-1', id: 'req-1', action: 'queue', args: 'x' as never, revision: 0 })
    ).toThrow();
    expect(() => validateElectionMessage({ type: 'result', to: 'doc-1', id: 'req/1' })).toThrow();
    expect(() => validateElectionMessage({ type: 'bogus' } as never)).toThrow();
  });

  it('round-trips request dedup keys', () => {
    expect(makeElectionRequestKey(4, 'doc-1', 'req-1')).toBe('4:doc-1/req-1');
    expect(parseElectionRequestKey('4:doc-1/req-1')).toEqual({ revision: 4, from: 'doc-1', id: 'req-1' });
    expect(() => makeElectionRequestKey(-1, 'doc-1', 'req-1')).toThrow();
    expect(() => makeElectionRequestKey(0, 'doc:1', 'req-1')).toThrow();
    expect(() => parseElectionRequestKey('nope')).toThrow();
  });

  it('prunes clients and detects owner/request timeouts at the boundary', () => {
    const clients = new Map<string, ElectionClientRecord>([
      ['fresh', { pending: false, sequence: 1, seen: 1 }],
      ['stale', { pending: false, sequence: 1, seen: 0 }]
    ]);
    const survivors = pruneElectionClients(clients, 30_001);
    expect([...survivors.keys()]).toEqual(['fresh']);
    expect(isElectionOwnerLost(0, 3_500)).toBe(false);
    expect(isElectionOwnerLost(0, 3_501)).toBe(true);
    expect(isElectionRequestStale(0, 30_000)).toBe(false);
    expect(isElectionRequestStale(0, 30_001)).toBe(true);
  });

  it('evicts the oldest completed result when full', () => {
    const cache = new ElectionResultCache();
    for (let index = 0; index < ELECTION_MAX_RESULTS; index += 1) {
      const key = `0:doc/req-${index}`;
      cache.set(key, Promise.resolve({ value: index }));
      cache.complete(key);
    }
    expect(cache.size).toBe(ELECTION_MAX_RESULTS);
    cache.set('1:doc/req-new', Promise.resolve({ value: 'new' }));
    expect(cache.size).toBe(ELECTION_MAX_RESULTS);
    expect(cache.has('0:doc/req-0')).toBe(false);
    expect(cache.has('1:doc/req-new')).toBe(true);
  });
});
