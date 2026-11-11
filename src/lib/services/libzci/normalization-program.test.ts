import { describe, expect, it } from 'vitest';
import {
  buildStreamReplayGainSettings,
  buildWorkletGainSchedule,
  effectiveReplayGain,
  parseGainSchedule
} from './normalization-program';
import type { CoreSnapshot } from './protocol';

function snapshot(overrides: Partial<CoreSnapshot> = {}): CoreSnapshot {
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

describe('core normalization program bridge', () => {
  it('parses a valid single-point schedule', () => {
    const schedule = parseGainSchedule(JSON.stringify({ revision: 3, points: [{ source_frame: 0, linear: 0.5 }] }));
    expect(schedule).toEqual({ revision: 3, points: [{ source_frame: 0, linear: 0.5 }] });
  });

  it('parses a multi-point chained schedule in frame order', () => {
    const schedule = parseGainSchedule(
      JSON.stringify({
        revision: 9,
        points: [
          { source_frame: 0, linear: 1 },
          { source_frame: 48_000, linear: 0.25 },
          { source_frame: 96_000, linear: 2 }
        ]
      })
    );
    expect(schedule.points.map((point) => point.source_frame)).toEqual([0, 48_000, 96_000]);
    expect(schedule.revision).toBe(9);
  });

  it('wraps a schedule for one engine generation', () => {
    const message = buildWorkletGainSchedule(
      7,
      JSON.stringify({ revision: 3, points: [{ source_frame: 0, linear: 0.5 }] })
    );
    expect(message).toEqual({
      type: 'gain-schedule',
      generation: 7,
      revision: 3,
      points: [{ source_frame: 0, linear: 0.5 }]
    });
  });

  it('rejects malformed schedules before they reach the worklet', () => {
    expect(() => parseGainSchedule('not json')).toThrow('not JSON');
    expect(() => parseGainSchedule(JSON.stringify({ revision: 3 }))).toThrow('points');
    expect(() => parseGainSchedule(JSON.stringify({ revision: 3, points: [] }))).toThrow('points');
    expect(() =>
      parseGainSchedule(
        JSON.stringify({ revision: 3, points: Array.from({ length: 1025 }, (_, index) => ({ source_frame: index, linear: 1 })) })
      )
    ).toThrow('points');
    expect(() => parseGainSchedule(JSON.stringify({ revision: -1, points: [{ source_frame: 0, linear: 1 }] }))).toThrow(
      'revision'
    );
    expect(() => parseGainSchedule(JSON.stringify({ revision: 3, points: [{ source_frame: 0.5, linear: 1 }] }))).toThrow(
      'frame'
    );
    expect(() =>
      parseGainSchedule(
        JSON.stringify({
          revision: 3,
          points: [
            { source_frame: 0, linear: 1 },
            { source_frame: 0, linear: 1 }
          ]
        })
      )
    ).toThrow('advance');
    expect(() =>
      parseGainSchedule(
        JSON.stringify({
          revision: 3,
          points: [
            { source_frame: 100, linear: 1 },
            { source_frame: 50, linear: 1 }
          ]
        })
      )
    ).toThrow('advance');
    for (const linear of [Number.NaN, -0.5, 1000.5, 'loud' as never]) {
      expect(() => parseGainSchedule(JSON.stringify({ revision: 3, points: [{ source_frame: 0, linear }] }))).toThrow(
        'linear'
      );
    }
    expect(() => buildWorkletGainSchedule(-1, JSON.stringify({ revision: 0, points: [{ source_frame: 0, linear: 1 }] }))).toThrow(
      'generation'
    );
  });

  it('reads the effective linear fallback with unity for absent or bad input', () => {
    expect(
      effectiveReplayGain(
        snapshot({ normalization: { origin: 'track', gain_db: -6, linear: 0.5, clipping_limited: false } })
      )
    ).toBe(0.5);
    expect(effectiveReplayGain(snapshot())).toBe(1);
    expect(effectiveReplayGain(snapshot({ normalization: null, normalization_revision: 3 }))).toBe(1);
    for (const linear of [Number.NaN, -1, 1000.5, 'loud' as never]) {
      expect(
        effectiveReplayGain(snapshot({ normalization: { origin: 'track', gain_db: 0, linear, clipping_limited: false } }))
      ).toBe(1);
    }
  });

  it('builds matching load-time and edit-time ReplayGain payloads', () => {
    expect(buildStreamReplayGainSettings('track', 0)).toEqual({
      mode: 'track',
      fallback: true,
      preamp_db: 0,
      missing_gain_db: 0,
      r128_target_lufs: -18,
      prevent_clipping: true
    });
    expect(buildStreamReplayGainSettings('album', -2.5).preamp_db).toBe(-2.5);
    expect(buildStreamReplayGainSettings('off', 12).mode).toBe('off');
    expect(() => buildStreamReplayGainSettings('once' as never, 0)).toThrow('ReplayGain mode');
    // Stray console values clamp into the transport domain instead of
    // throwing the playback path.
    expect(buildStreamReplayGainSettings('track', 99).preamp_db).toBe(12);
    expect(buildStreamReplayGainSettings('track', -99).preamp_db).toBe(-12);
    expect(buildStreamReplayGainSettings('track', Number.NaN).preamp_db).toBe(0);
  });
});
