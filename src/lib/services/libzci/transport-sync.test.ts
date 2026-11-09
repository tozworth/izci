import { describe, expect, it } from 'vitest';
import type { CoreSnapshot } from './protocol';
import {
  buildTransportEventCheckpoint,
  planEndedAdvance,
  planTransportProgress,
  transportPositionSeconds,
  transportSubsong
} from './transport-sync';

function core(overrides: Partial<CoreSnapshot> = {}): CoreSnapshot {
  return {
    session: 1,
    revision: 1,
    generation: 7,
    state: 'Playing',
    requested: 'Running',
    running: 'Running',
    position_frames: 96_000,
    consumed_frames: 96_000,
    output_rate: 48_000,
    total_frames: 192_000,
    sample_rate: 48_000,
    provider: null,
    volume: 1,
    mute: false,
    decoding_eof: false,
    pending_operation: false,
    error: null,
    tag: { session: 1, instance: 1, operation: 1, generation: 7 },
    subsong: 1,
    module: {
      selected_subsong: 2,
      order: 0,
      pattern: 0,
      row: 0,
      first_row: 0,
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

describe('transport sync composer', () => {
  it('plans progress checkpoints with observation, gain key, and count flags', () => {
    const result = planTransportProgress({ snapshot: core(), access: 'granted', lastSentAt: 0, now: 2_001 });
    expect(result.observation.normalizationRevision).toBe(3);
    expect(result.observation.playCounts?.pending).toBe(1);
    expect(result.checkpoint).toEqual({ kind: 'checkpoint', position_seconds: 2, subsong: 2 });
    expect(result.gainKey).toBe('7/3');
    expect(result.pendingPlayCounts).toBe(true);
    expect(result.skippedPlayCounts).toBe(false);
  });

  it('holds progress checkpoints behind access, pending ops, and the throttle', () => {
    expect(planTransportProgress({ snapshot: core(), access: '', lastSentAt: 0, now: 10_000 }).checkpoint).toBeNull();
    expect(
      planTransportProgress({ snapshot: core({ pending_operation: true }), access: 'granted', lastSentAt: 0, now: 10_000 })
        .checkpoint
    ).toBeNull();
    expect(planTransportProgress({ snapshot: core(), access: 'granted', lastSentAt: 1_000, now: 2_000 }).checkpoint).toBeNull();
  });

  it('prefers module subsong, falls back to top-level, and converts positions', () => {
    expect(transportSubsong(core())).toBe(2);
    expect(transportSubsong(core({ module: null }))).toBe(1);
    expect(transportSubsong(core({ module: null, subsong: null }))).toBeNull();
    expect(transportPositionSeconds(core())).toBe(2);
  });

  it('builds event-edge checkpoints mirroring the crude handler', () => {
    expect(buildTransportEventCheckpoint(core(), 'pause')).toEqual({
      kind: 'checkpoint',
      position_seconds: 2,
      subsong: 2
    });
    expect(buildTransportEventCheckpoint(core(), 'seek', 12.5)).toEqual({
      kind: 'checkpoint',
      position_seconds: 12.5,
      subsong: 2
    });
    expect(buildTransportEventCheckpoint(core(), 'subsong', 4)).toEqual({
      kind: 'checkpoint',
      position_seconds: 2,
      subsong: 4
    });
    expect(() => buildTransportEventCheckpoint(core(), 'seek', Number.NaN)).toThrow();
    expect(() => buildTransportEventCheckpoint(core(), 'subsong', -1)).toThrow();
  });

  it('advances the queue once per Ended generation', () => {
    const ended = planEndedAdvance(core({ state: 'Ended' }), null);
    expect(ended.checkpoint).toEqual({ kind: 'checkpoint', position_seconds: 2, subsong: 2 });
    expect(ended.next).toEqual({ kind: 'next', ended: true });
    expect(ended.markGeneration).toBe(7);
    expect(planEndedAdvance(core({ state: 'Playing' }), null)).toEqual({
      checkpoint: null,
      next: null,
      markGeneration: null
    });
    expect(planEndedAdvance(core({ state: 'Ended' }), 7)).toEqual({
      checkpoint: null,
      next: null,
      markGeneration: null
    });
    expect(() => planEndedAdvance(core({ state: 'Ended' }), -1)).toThrow();
  });
});
