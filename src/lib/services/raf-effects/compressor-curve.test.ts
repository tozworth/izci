import { describe, expect, it } from 'vitest';
import { compressorLatencyFrames, createCompressorCurve, waveShaperLatencyFrames } from './compressor-curve';

describe('native compressor model', () => {
  it('matches the makeup gain Chromium applies to a quiet steady signal', () => {
    // Measured from OfflineAudioContext renders of a -70 dBFS sine (2026-11).
    const measured: Array<[threshold: number, knee: number, ratio: number, makeupDb: number]> = [
      [-32, 20, 12, 12.119],
      [-15.2, 11.5, 5.9, 4.997],
      [-3, 3, 1, 0.022],
      [-3.5, 1.5, 20, 1.746],
      [-20, 6, 4, 7.852],
      [-8, 1.5, 20, 4.311],
      [-24, 0, 1, 0]
    ];
    for (const [threshold, knee, ratio, makeupDb] of measured) {
      expect(createCompressorCurve(threshold, knee, ratio).autoMakeupDb).toBeCloseTo(makeupDb, 2);
    }
  });

  it('passes levels below threshold and follows the ratio above the knee', () => {
    const curve = createCompressorCurve(-20, 6, 4);
    expect(curve.outputDb(-40)).toBeCloseTo(-40, 6);
    expect(curve.outputDb(-6) - curve.outputDb(-10)).toBeCloseTo(1, 6);
  });

  it('reports the measured native lookahead and oversampling delays', () => {
    expect(compressorLatencyFrames(44_100)).toBe(264);
    expect(compressorLatencyFrames(48_000)).toBe(288);
    expect(waveShaperLatencyFrames('none')).toBe(0);
    expect(waveShaperLatencyFrames('2x')).toBe(128);
    expect(waveShaperLatencyFrames('4x')).toBe(192);
  });
});
