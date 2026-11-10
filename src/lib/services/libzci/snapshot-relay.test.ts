import { describe, expect, it } from 'vitest';
import { fromRelayObservation, toRelayObservation } from './snapshot-relay';
import type { CoreProfileQueueState } from './queue-snapshot';

function queueState(revision: number): CoreProfileQueueState {
  return {
    revision,
    catalog_revision: revision,
    sources: [{ key: 'a', kind: 'browser_handle', locator: 'fs:a', display_path: '/music/one.mp3' }],
    queue: { items: [{ id: 1, source_key: 'a', subsong: null }], current: 1, up_next: [] },
    position_seconds: 0
  };
}

function scanObservation() {
  return { state: 'scanning' as const, root: 3, visited: 8, accepted: 1, ignored: 0, detail: 'run' };
}

describe('snapshot relay', () => {
  it('projects a worker snapshot to the channel payload', () => {
    expect(
      toRelayObservation({ profile: queueState(2), access: 'granted', scan: scanObservation() })
    ).toEqual({ profile: queueState(2), access: 'granted', scan: scanObservation() });
  });

  it('round-trips the full triple back into an owner message', () => {
    const relayed = toRelayObservation({ profile: queueState(2), access: 'granted', scan: scanObservation() });
    expect(fromRelayObservation(relayed)).toEqual({
      type: 'snapshot',
      profile: queueState(2),
      access: 'granted',
      scan: scanObservation()
    });
  });

  it('tolerates absent access and scan', () => {
    expect(fromRelayObservation(toRelayObservation({ profile: queueState(0) }))).toEqual({
      type: 'snapshot',
      profile: queueState(0)
    });
  });

  it('ignores extra keys such as the owner-loss ownership note', () => {
    const message = fromRelayObservation({
      ...toRelayObservation({ profile: queueState(4), access: 'granted' }),
      ownership: 'owner lost; reopening paused'
    });
    expect(message).toMatchObject({ type: 'snapshot', access: 'granted' });
    expect(message && 'ownership' in message).toBe(false);
  });

  it('rejects non-object and profile-less traffic', () => {
    for (const observation of [null, undefined, 7, 'snapshot', [], { access: 'granted' }, { profile: null }]) {
      expect(fromRelayObservation(observation)).toBeNull();
    }
  });

  it('rejects invalid profiles', () => {
    expect(fromRelayObservation({ profile: { ...queueState(1), revision: -1 } })).toBeNull();
    expect(
      fromRelayObservation({ profile: { ...queueState(1), queue: { items: 'nope', current: null, up_next: [] } } })
    ).toBeNull();
  });

  it('rejects non-string access and invalid scans', () => {
    expect(fromRelayObservation({ profile: queueState(1), access: 7 })).toBeNull();
    expect(fromRelayObservation({ profile: queueState(1), scan: { state: 'melting' } })).toBeNull();
    expect(fromRelayObservation({ profile: queueState(1), scan: { ...scanObservation(), visited: -2 } })).toBeNull();
  });
});
