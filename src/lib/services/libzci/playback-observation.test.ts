import { describe, expect, it } from 'vitest';
import type { CoreSnapshot } from './protocol';
import { mapPlaybackObservation } from './playback-observation';

function core(overrides: Partial<CoreSnapshot> = {}): CoreSnapshot {
  return {
    session: 1,
    revision: 1,
    generation: 7,
    state: 'Playing',
    requested: 'Running',
    running: 'Running',
    position_frames: 48_000,
    consumed_frames: 48_000,
    output_rate: 48_000,
    total_frames: 96_000,
    sample_rate: 48_000,
    provider: { id: 'org.openmpt.libopenmpt', version: 'libopenmpt-0.8.4/m1', name: 'libopenmpt' },
    volume: 1,
    mute: false,
    decoding_eof: false,
    pending_operation: false,
    error: null,
    tag: { session: 1, instance: 1, operation: 1, generation: 7 },
    subsong: 1,
    capabilities: { subsongs: 2, channels: 4 },
    module: {
      selected_subsong: 1,
      order: 3,
      pattern: 5,
      row: 12,
      first_row: 8,
      rows: 16,
      channels: 4,
      cells: []
    },
    normalization: { origin: 'track', gain_db: -6, linear: 0.5, clipping_limited: false },
    normalization_revision: 3,
    play_counts: { settings: { enabled: true, threshold_seconds: 15 }, credited_seconds: 2, pending: 1, overflowed: 0 },
    ...overrides
  };
}

describe('playback observation composer', () => {
  it('combines transport, position, and validated observation', () => {
    const result = mapPlaybackObservation(core(), 'module');
    expect(result.playback).toMatchObject({ state: 'playing', backend: 'module', subsong: 1, subsongCount: 2 });
    expect(result.position).toEqual({ order: 3, pattern: 5, row: 12 });
    expect(result.observation.normalizationRevision).toBe(3);
    expect(result.gainKey).toBe('7/3');
    expect(result.pendingPlayCounts).toBe(true);
    expect(result.skippedPlayCounts).toBe(false);
  });

  it('stays backward compatible when observation fields are absent', () => {
    const { normalization, normalization_revision, play_counts, ...rest } = core();
    void normalization;
    void normalization_revision;
    void play_counts;
    const result = mapPlaybackObservation(rest, 'stream');
    expect(result.observation).toEqual({ normalization: null, normalizationRevision: null, playCounts: null });
    expect(result.gainKey).toBe('7/none');
    expect(result.pendingPlayCounts).toBe(false);
    expect(result.position).toEqual({ order: 3, pattern: 5, row: 12 });
  });

  it('rejects malformed present observations before facades', () => {
    expect(() => mapPlaybackObservation(core({ normalization: { origin: 'bogus', gain_db: 0, linear: 1, clipping_limited: false } as never }))).toThrow();
    expect(() => mapPlaybackObservation(core({ play_counts: { credited_seconds: 0, pending: 65, overflowed: 0 } as never }))).toThrow();
  });
});
