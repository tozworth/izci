import { describe, expect, it } from 'vitest';
import {
  isQueueSnapshotStale,
  toQueueSnapshotView,
  validateCoreQueueSettings,
  validateQueueSnapshot,
  type CoreProfileQueueState
} from './queue-snapshot';
import { coreQueueSettingsForInput } from './queue-commands';

const state: CoreProfileQueueState = {
  revision: 7,
  catalog_revision: 4,
  sources: [
    { key: 'a', kind: 'browser_handle', locator: 'fs:a', display_path: '/music/one.mp3' },
    { key: 'b', kind: 'ephemeral', locator: 'blob:b', display_path: 'plain-file.ogg' }
  ],
  queue: {
    items: [
      { id: 1, source_key: 'a', subsong: null },
      { id: 2, source_key: 'b', subsong: 3 },
      { id: 3, source_key: 'gone', subsong: null }
    ],
    current: 2,
    up_next: [3]
  },
  position_seconds: 12.5
};

function settings() {
  return coreQueueSettingsForInput({
    shuffle: true,
    repeatMode: 'all',
    previousRestartSeconds: 3,
    volume: 0.8,
    mute: false,
    replayGainMode: 'track',
    replayGainPreampDb: 1.5,
    playCountEnabled: true,
    playCountThresholdSeconds: 30
  });
}

describe('core queue snapshot probe', () => {
  it('joins occurrences with source references', () => {
    const view = toQueueSnapshotView(state);
    expect(view.revision).toBe(7);
    expect(view.catalogRevision).toBe(4);
    expect(view.rows).toEqual([
      { occurrenceId: 1, title: '/music/one.mp3', displayPath: '/music/one.mp3', restorable: true, source: state.sources[0], subsong: null, isCurrent: false },
      { occurrenceId: 2, title: 'plain-file.ogg', displayPath: 'plain-file.ogg', restorable: false, source: state.sources[1], subsong: 3, isCurrent: true },
      // Unknown sources stay visible under their key instead of dropping.
      { occurrenceId: 3, title: 'gone', displayPath: 'gone', restorable: false, source: null, subsong: null, isCurrent: false }
    ]);
    expect(view.currentId).toBe(2);
    expect(view.upNext).toEqual([3]);
    expect(view.positionSeconds).toBe(12.5);
  });

  it('guards re-renders on the core revision', () => {
    expect(isQueueSnapshotStale(null, state)).toBe(true);
    expect(isQueueSnapshotStale(7, state)).toBe(false);
    expect(isQueueSnapshotStale(6, { ...state, revision: 8 })).toBe(true);
  });

  it('validates snapshots before facade feeding', () => {
    expect(() => validateQueueSnapshot(state)).not.toThrow();
    expect(() => validateQueueSnapshot({ ...state, revision: -1 })).toThrow('revision');
    expect(() => validateQueueSnapshot({ ...state, catalog_revision: 1.5 })).toThrow('catalog revision');
    expect(() => validateQueueSnapshot({ ...state, sources: 'x' as never })).toThrow('sources');
    expect(() =>
      validateQueueSnapshot({ ...state, queue: { ...state.queue, items: [{ id: 0, source_key: 'a', subsong: null }] } })
    ).toThrow('item id');
    expect(() => validateQueueSnapshot({ ...state, queue: { ...state.queue, current: 0 } })).toThrow('current');
    expect(() => validateQueueSnapshot({ ...state, position_seconds: Number.NaN })).toThrow('position');
  });
});

describe('core queue settings observation', () => {
  it('projects absent settings to null for backward compatibility', () => {
    expect(toQueueSnapshotView(state).settings).toBeNull();
    expect(() => validateQueueSnapshot(state)).not.toThrow();
  });

  it('projects present settings through validation', () => {
    const withSettings = { ...state, settings: settings() };
    expect(() => validateQueueSnapshot(withSettings)).not.toThrow();
    const view = toQueueSnapshotView(withSettings);
    expect(view.settings?.shuffle).toBe(true);
    expect(view.settings?.repeat).toBe('all');
    expect(view.settings?.volume).toBe(0.8);
    expect(view.settings?.replay_gain.mode).toBe('track');
    expect(view.settings?.play_counts.threshold_seconds).toBe(30);
  });

  it('rejects out-of-range settings rows before facades update', () => {
    expect(() => validateCoreQueueSettings(settings())).not.toThrow();
    expect(() => validateQueueSnapshot({ ...state, settings: { ...settings(), volume: 2 } })).toThrow('volume');
    expect(() =>
      validateQueueSnapshot({ ...state, settings: { ...settings(), previous_restart_seconds: -1 } })
    ).toThrow('previous_restart_seconds');
    expect(() => validateCoreQueueSettings('loud' as never)).toThrow('settings');
  });
});
