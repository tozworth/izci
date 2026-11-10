import { describe, expect, it } from 'vitest';
import {
  hasPendingPlayCounts,
  hasSkippedPlayCounts,
  validatePlayCountSnapshot,
  PLAY_COUNTS_MAX_ID,
  PLAY_COUNTS_MAX_PENDING,
  PLAY_COUNTS_MAX_THRESHOLD,
  type CorePlayCountSnapshot
} from './play-counts';

const snapshot: CorePlayCountSnapshot = {
  settings: { enabled: true, threshold_seconds: 15 },
  credited_seconds: 12.5,
  pending: 1,
  overflowed: 0
};

describe('core play-count observation', () => {
  it('validates snapshots and flags pending/skipped work', () => {
    expect(() => validatePlayCountSnapshot(snapshot)).not.toThrow();
    expect(hasPendingPlayCounts(snapshot)).toBe(true);
    expect(hasSkippedPlayCounts(snapshot)).toBe(false);
    expect(hasSkippedPlayCounts({ ...snapshot, pending: 0, overflowed: 2 })).toBe(true);
    expect(() => validatePlayCountSnapshot({ ...snapshot, pending: 65 })).toThrow();
    expect(() => validatePlayCountSnapshot({ ...snapshot, credited_seconds: Number.NaN })).toThrow();
    expect(() =>
      validatePlayCountSnapshot({ ...snapshot, settings: { enabled: true, threshold_seconds: 0 } })
    ).toThrow();
  });

  it('pins the core budget constants', () => {
    expect(PLAY_COUNTS_MAX_PENDING).toBe(64);
    expect(PLAY_COUNTS_MAX_THRESHOLD).toBe(3_600);
    expect(PLAY_COUNTS_MAX_ID).toBe(9_007_199_254_740_991);
  });

  it('accepts absent settings and both enabled states', () => {
    const { settings, ...rest } = snapshot;
    void settings;
    expect(() => validatePlayCountSnapshot(rest)).not.toThrow();
    expect(() =>
      validatePlayCountSnapshot({ ...snapshot, settings: { enabled: false, threshold_seconds: 15 } })
    ).not.toThrow();
  });

  it('rejects non-boolean settings flags', () => {
    for (const enabled of [0, 1, 'true', null, undefined] as unknown[]) {
      expect(() =>
        validatePlayCountSnapshot({ ...snapshot, settings: { enabled: enabled as never, threshold_seconds: 15 } })
      ).toThrow('settings enabled');
    }
    // The valid fixture still validates after the rejection sweep.
    expect(() => validatePlayCountSnapshot(snapshot)).not.toThrow();
  });

  it('holds the threshold to whole seconds in 1..3600', () => {
    for (const threshold_seconds of [1, 2, 3_600]) {
      expect(() =>
        validatePlayCountSnapshot({ ...snapshot, settings: { enabled: true, threshold_seconds } })
      ).not.toThrow();
    }
    for (const threshold_seconds of [0, -1, 3_601, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '15' as unknown, null as unknown, undefined as unknown] as unknown[]) {
      expect(() =>
        validatePlayCountSnapshot({
          ...snapshot,
          settings: { enabled: true, threshold_seconds: threshold_seconds as never }
        })
      ).toThrow('threshold');
    }
  });

  it('rejects negative or non-finite credited seconds', () => {
    expect(() => validatePlayCountSnapshot({ ...snapshot, credited_seconds: 0 })).not.toThrow();
    for (const credited_seconds of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.5, -1, 'half' as unknown, null as unknown] as unknown[]) {
      expect(() =>
        validatePlayCountSnapshot({ ...snapshot, credited_seconds: credited_seconds as never })
      ).toThrow('credited_seconds');
    }
  });

  it('bounds pending qualifications to 0..64 whole plays', () => {
    for (const pending of [0, 1, 64]) {
      expect(() => validatePlayCountSnapshot({ ...snapshot, pending })).not.toThrow();
    }
    for (const pending of [65, 100, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 'many' as unknown, null as unknown] as unknown[]) {
      expect(() => validatePlayCountSnapshot({ ...snapshot, pending: pending as never })).toThrow('pending');
    }
  });

  it('bounds overflowed qualifications to safe non-negative ids', () => {
    for (const overflowed of [0, 1, PLAY_COUNTS_MAX_ID]) {
      expect(() => validatePlayCountSnapshot({ ...snapshot, overflowed })).not.toThrow();
    }
    for (const overflowed of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, PLAY_COUNTS_MAX_ID + 1, 'lost' as unknown, null as unknown] as unknown[]) {
      expect(() => validatePlayCountSnapshot({ ...snapshot, overflowed: overflowed as never })).toThrow('overflowed');
    }
  });

  it('flags pending and skipped work as truth tables', () => {
    expect(hasPendingPlayCounts({ ...snapshot, pending: 0 })).toBe(false);
    expect(hasPendingPlayCounts({ ...snapshot, pending: 1 })).toBe(true);
    expect(hasPendingPlayCounts({ ...snapshot, pending: 64 })).toBe(true);
    expect(hasSkippedPlayCounts({ ...snapshot, overflowed: 0 })).toBe(false);
    expect(hasSkippedPlayCounts({ ...snapshot, overflowed: 1 })).toBe(true);
    expect(hasSkippedPlayCounts({ ...snapshot, overflowed: PLAY_COUNTS_MAX_ID })).toBe(true);
  });
});
