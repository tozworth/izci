import { describe, expect, it } from 'vitest';
import type { CoreSnapshot } from './protocol';
import {
  ENGINE_MAX_REVISION,
  engineGainScheduleKey,
  extractEngineObservation,
  validateNormalizationRevision
} from './engine-observation';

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
    provider: null,
    volume: 1,
    mute: false,
    decoding_eof: false,
    pending_operation: false,
    error: null,
    tag: { session: 1, instance: 1, operation: 1, generation: 7 },
    ...overrides
  };
}

const normalization = { origin: 'track' as const, gain_db: -6, linear: 0.5, clipping_limited: false };
const playCounts = {
  settings: { enabled: true, threshold_seconds: 15 },
  credited_seconds: 12.5,
  pending: 1,
  overflowed: 0
};

describe('engine normalization/play-count observation', () => {
  it('extracts validated observation when fields are present', () => {
    const observation = extractEngineObservation(
      core({ normalization, normalization_revision: 3, play_counts: playCounts })
    );
    expect(observation).toEqual({ normalization, normalizationRevision: 3, playCounts });
  });

  it('yields nulls when optional fields are absent', () => {
    expect(extractEngineObservation(core())).toEqual({
      normalization: null,
      normalizationRevision: null,
      playCounts: null
    });
    expect(extractEngineObservation(core({ normalization: null, play_counts: null }))).toEqual({
      normalization: null,
      normalizationRevision: null,
      playCounts: null
    });
  });

  it('rejects malformed present fields before they reach stores', () => {
    expect(() => extractEngineObservation(core({ normalization: { ...normalization, origin: 'bogus' } as never }))).toThrow();
    expect(() => extractEngineObservation(core({ normalization_revision: -1 }))).toThrow();
    expect(() => extractEngineObservation(core({ normalization_revision: ENGINE_MAX_REVISION + 1 }))).toThrow();
    expect(() => extractEngineObservation(core({ play_counts: { ...playCounts, pending: 65 } }))).toThrow();
    expect(() => validateNormalizationRevision(Number.NaN)).toThrow();
  });

  it('builds the crude-compatible gain-schedule key', () => {
    expect(engineGainScheduleKey(7, 3)).toBe('7/3');
    expect(engineGainScheduleKey(7, null)).toBe('7/none');
    expect(() => engineGainScheduleKey(-1, 3)).toThrow();
    expect(() => engineGainScheduleKey(7, -1)).toThrow();
  });
});
