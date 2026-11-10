import { describe, expect, it } from 'vitest';
import {
  effectiveLinearGain,
  isNormalizationActive,
  validateCoreNormalization,
  type CoreNormalization
} from './normalization';

const active: CoreNormalization = { origin: 'track', gain_db: -6, linear: 0.5, clipping_limited: false };
const idle: CoreNormalization = { origin: 'off', gain_db: 0, linear: 1, clipping_limited: false };

describe('core normalization observation', () => {
  it('validates snapshots and flags active gains', () => {
    expect(() => validateCoreNormalization(active)).not.toThrow();
    expect(isNormalizationActive(active)).toBe(true);
    expect(isNormalizationActive(idle)).toBe(false);
    expect(effectiveLinearGain(active)).toBe(0.5);
    expect(() => validateCoreNormalization({ ...active, origin: 'bogus' as never })).toThrow();
    expect(() => validateCoreNormalization({ ...active, linear: Number.NaN })).toThrow();
  });

  it('accepts every core gain origin', () => {
    for (const origin of ['off', 'missing', 'track', 'album', 'r128_track', 'r128_album'] as const) {
      expect(() => validateCoreNormalization({ ...active, origin })).not.toThrow();
    }
  });

  it('rejects invalid origins without touching valid snapshots', () => {
    for (const origin of ['bogus', '', 'TRACK', 'Track', null, undefined, 7] as unknown[]) {
      expect(() => validateCoreNormalization({ ...active, origin: origin as never })).toThrow('normalization origin');
    }
    // The valid fixture still validates after the rejection sweep.
    expect(() => validateCoreNormalization(active)).not.toThrow();
  });

  it('rejects non-finite or missing gain_db', () => {
    expect(() => validateCoreNormalization({ ...active, gain_db: Number.NaN })).toThrow('gain_db');
    expect(() => validateCoreNormalization({ ...active, gain_db: Number.POSITIVE_INFINITY })).toThrow('gain_db');
    expect(() => validateCoreNormalization({ ...active, gain_db: Number.NEGATIVE_INFINITY })).toThrow('gain_db');
    expect(() => validateCoreNormalization({ ...active, gain_db: 'quiet' as never })).toThrow('gain_db');
    // Negative, zero, and positive gains are all legitimate corrections.
    for (const gain_db of [-12, 0, 3.5]) {
      expect(() => validateCoreNormalization({ ...active, gain_db })).not.toThrow();
    }
  });

  it('rejects non-finite, negative, or missing linear gain', () => {
    for (const linear of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.5, -1, 'loud' as never, null as never, undefined as never] as unknown[]) {
      expect(() => validateCoreNormalization({ ...active, linear: linear as never })).toThrow('linear');
    }
    // Unity and silence are valid linear gains.
    for (const linear of [0, 1, 2.25]) {
      expect(() => validateCoreNormalization({ ...active, linear })).not.toThrow();
    }
  });

  it('rejects non-boolean clipping flags', () => {
    for (const clipping_limited of [0, 1, 'false', null, undefined] as unknown[]) {
      expect(() => validateCoreNormalization({ ...active, clipping_limited: clipping_limited as never })).toThrow('clipping_limited');
    }
    expect(() => validateCoreNormalization({ ...active, clipping_limited: true })).not.toThrow();
  });

  it('flags every non-off origin as active', () => {
    for (const origin of ['missing', 'track', 'album', 'r128_track', 'r128_album'] as const) {
      expect(isNormalizationActive({ ...active, origin })).toBe(true);
    }
    expect(isNormalizationActive({ ...active, origin: 'off' })).toBe(false);
  });

  it('falls back to unity on bad linear input for display', () => {
    for (const linear of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, 'loud', null, undefined] as unknown[]) {
      expect(effectiveLinearGain({ ...active, linear: linear as never })).toBe(1);
    }
    expect(effectiveLinearGain({ ...active, linear: 0 })).toBe(0);
    expect(effectiveLinearGain({ ...active, linear: 0.5 })).toBe(0.5);
  });
});
