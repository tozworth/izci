import { describe, expect, it } from 'vitest';
import {
  CRYSTALIZER_FREQUENCIES,
  createCrystalizerNode,
  intensityToFactor,
  updateCrystalizerNode
} from './crystalizer';
import { GRAPHIC_EQ_FREQUENCIES, GRAPHIC_EQ_Q, createGraphicEqNode, updateGraphicEqNode } from './graphic-eq';
import { createStereoWidthNode, stereoWidthToMidSideGains, updateStereoWidthNode } from './mid-side';
import { createReverbNode, createRoomImpulse, reverbMixToGains, updateReverbNode } from './reverb';
import {
  calculateUpwardBoostDb,
  createCeilingClampCurve,
  createSafeLimiterCurve,
  createSloptimizerNode,
  deriveSloptimizerGraphParameters,
  limiterLookaheadFrames,
  mapSlopToParameters,
  SLOPTIMIZER_CROSSOVERS,
  SLOPTIMIZER_MAKEUP_REFERENCE_DB,
  SLOPTIMIZER_SIDE_SLOP_DEFAULT,
  sideSlopAmount,
  sloptimizerIsTransparent,
  sloptimizerLatencyFrames,
  updateSloptimizerNode
} from './sloptimizer';
import { createCompressorCurve } from './compressor-curve';
import { FakeAudioBuffer, FakeContext, FakeParam } from './test-audio-context';

describe('Graphic EQ DSP', () => {
  it('builds a preamp followed by ten octave-spaced peaking filters and ramps updates', () => {
    const context = new FakeContext();
    const settings = { id: 'eq', type: 'graphic-eq' as const, enabled: true, dryWet: 100, preampDb: 0, bandGainsDb: GRAPHIC_EQ_FREQUENCIES.map(() => 0) };
    const node = createGraphicEqNode(context as unknown as BaseAudioContext, settings);
    expect(context.filters.slice(0, 10).map((filter) => filter.frequency.value)).toEqual([...GRAPHIC_EQ_FREQUENCIES]);
    expect(context.filters.every((filter) => filter.type === 'peaking' && filter.Q.value === GRAPHIC_EQ_Q)).toBe(true);
    updateGraphicEqNode(node, { ...settings, preampDb: 6, bandGainsDb: settings.bandGainsDb.map((_, index) => index) }, context as unknown as BaseAudioContext);
    expect((node.preamp.gain as unknown as FakeParam).ramps.at(-1)).toBeCloseTo(10 ** (6 / 20));
    expect((node.filters[9].gain as unknown as FakeParam).ramps.at(-1)).toBe(9);
    expect((node.headroom.gain as unknown as FakeParam).ramps.at(-1)).toBeLessThan(1);
  });

  it('ramps only the EQ parameters that changed', () => {
    const context = new FakeContext();
    const settings = { id: 'eq', type: 'graphic-eq' as const, enabled: true, dryWet: 100, preampDb: 0, bandGainsDb: GRAPHIC_EQ_FREQUENCIES.map(() => 0) };
    const node = createGraphicEqNode(context as unknown as BaseAudioContext, settings);
    const bandGainsDb = [...settings.bandGainsDb];
    bandGainsDb[4] = -2.5;

    updateGraphicEqNode(node, { ...settings, bandGainsDb }, context as unknown as BaseAudioContext, settings);

    expect((node.preamp.gain as unknown as FakeParam).ramps).toHaveLength(0);
    expect((node.filters[4].gain as unknown as FakeParam).ramps).toEqual([-2.5]);
    expect(node.filters.every((filter, index) => index === 4 || (filter.gain as unknown as FakeParam).ramps.length === 0)).toBe(true);
    expect((node.headroom.gain as unknown as FakeParam).ramps).toHaveLength(1);
  });
});

describe('Stereo Width DSP', () => {
  it('uses a normalized matrix and attenuation-only width gains', () => {
    const context = new FakeContext();
    const settings = { id: 'width', type: 'stereo-width' as const, enabled: true, dryWet: 100, widthDb: 0 };
    const node = createStereoWidthNode(context as unknown as BaseAudioContext, settings);
    const coefficients = context.gains.map((gain) => gain.gain.value);
    expect(coefficients.filter((gain) => gain === Math.SQRT1_2)).toHaveLength(6);
    expect(coefficients.filter((gain) => gain === -Math.SQRT1_2)).toHaveLength(2);
    expect(node.midGain.gain.value).toBe(1);
    expect(node.sideGain.gain.value).toBe(1);
    updateStereoWidthNode(node, { ...settings, widthDb: 12 }, context as unknown as BaseAudioContext);
    expect((node.midGain.gain as unknown as FakeParam).ramps.at(-1)).toBeCloseTo(10 ** (-12 / 20));
    expect((node.sideGain.gain as unknown as FakeParam).ramps.at(-1)).toBe(1);
    expect(stereoWidthToMidSideGains(-12)).toEqual({ mid: 1, side: 10 ** (-12 / 20) });
  });
});

describe('Crystalizer DSP', () => {
  it('builds thirteen transient bands, stays transparent at zero, and adds response-derived headroom', () => {
    const context = new FakeContext();
    const settings = {
      id: 'crystalizer',
      type: 'crystalizer' as const,
      enabled: true,
      dryWet: 100,
      bandIntensities: CRYSTALIZER_FREQUENCIES.map(() => 0),
      bandMuted: CRYSTALIZER_FREQUENCIES.map(() => false),
      bandBypassed: CRYSTALIZER_FREQUENCIES.map(() => false)
    };
    const node = createCrystalizerNode(context as unknown as BaseAudioContext, settings);
    expect(node.bands).toHaveLength(13);
    expect(context.iirs).toHaveLength(13);
    expect(context.delays).toHaveLength(14);
    expect(node.dryDelay.delayTime.value).toBe(1 / context.sampleRate);
    expect(node.headroom.gain.value).toBe(1);

    const bandIntensities = [...settings.bandIntensities];
    bandIntensities[12] = 32;
    updateCrystalizerNode(node, { ...settings, bandIntensities }, context as unknown as BaseAudioContext);
    expect((node.bands[12].intensity.gain as unknown as FakeParam).ramps.at(-1)).toBe(intensityToFactor(32));
    expect((node.headroom.gain as unknown as FakeParam).ramps.at(-1)).toBeLessThan(1);
  });

  it('ramps only the Crystalizer band that changed', () => {
    const context = new FakeContext();
    const settings = {
      id: 'crystalizer',
      type: 'crystalizer' as const,
      enabled: true,
      dryWet: 100,
      bandIntensities: CRYSTALIZER_FREQUENCIES.map(() => 0),
      bandMuted: CRYSTALIZER_FREQUENCIES.map(() => false),
      bandBypassed: CRYSTALIZER_FREQUENCIES.map(() => false)
    };
    const node = createCrystalizerNode(context as unknown as BaseAudioContext, settings);
    const bandIntensities = [...settings.bandIntensities];
    bandIntensities[3] = 16;

    updateCrystalizerNode(node, { ...settings, bandIntensities }, context as unknown as BaseAudioContext, settings);

    expect((node.bands[3].intensity.gain as unknown as FakeParam).ramps).toEqual([intensityToFactor(16)]);
    expect(node.bands.every((band, index) => index === 3 || (band.intensity.gain as unknown as FakeParam).ramps.length === 0)).toBe(true);
    expect(node.bands.every((band) => (band.mute.gain as unknown as FakeParam).ramps.length === 0)).toBe(true);
    expect((node.headroom.gain as unknown as FakeParam).ramps).toHaveLength(1);
  });
});

describe('Sloptimizer DSP', () => {
  const baseSettings = (slop: number) => ({
    id: 'sloptimizer',
    type: 'sloptimizer' as const,
    enabled: true,
    dryWet: 100,
    advanced: false,
    slop,
    customized: false,
    lowCrossoverHz: SLOPTIMIZER_CROSSOVERS[0],
    highCrossoverHz: SLOPTIMIZER_CROSSOVERS[1],
    midSide: false,
    sideSlop: SLOPTIMIZER_SIDE_SLOP_DEFAULT,
    ...mapSlopToParameters(slop)
  });
  const asContext = (context: FakeContext) => context as unknown as BaseAudioContext;
  const ramps = (parameter: AudioParam) => (parameter as unknown as FakeParam).ramps;

  it('maps the macro nonlinearly from transparent to aggressive settings', () => {
    const zero = mapSlopToParameters(0);
    const middle = mapSlopToParameters(50);
    const maximum = mapSlopToParameters(100);
    expect(zero).toMatchObject({
      lowLiftDb: 0,
      midLiftDb: 0,
      highLiftDb: 0,
      density: 0,
      upwardRatio: 1,
      upwardMaximumBoostDb: 0,
      ceilingDb: 0
    });
    expect(middle.density).toBeGreaterThan(60);
    expect(mapSlopToParameters(25).highLiftDb).toBeGreaterThan(4);
    expect(middle.lowLiftDb).toBeGreaterThan(middle.midLiftDb);
    expect(middle.highLiftDb).toBeGreaterThan(middle.lowLiftDb);
    expect(maximum).toMatchObject({
      lowLiftDb: 9,
      midLiftDb: 3,
      highLiftDb: 11,
      density: 100,
      speed: 80,
      upwardRatio: 4,
      upwardThresholdDb: -22,
      upwardMaximumBoostDb: 13,
      ceilingDb: -1
    });
  });

  it('boosts only the useful range below the upward threshold', () => {
    expect(calculateUpwardBoostDb(-18, -24, 4, 12)).toBe(0);
    expect(calculateUpwardBoostDb(-32, -24, 4, 12)).toBe(6);
    expect(calculateUpwardBoostDb(-60, -24, 4, 12)).toBe(12);
    expect(calculateUpwardBoostDb(-69, -24, 4, 12)).toBe(6);
    expect(calculateUpwardBoostDb(-72, -24, 4, 12)).toBe(0);
    expect(calculateUpwardBoostDb(-32, -24, 1, 12)).toBe(0);
  });

  it('uses a dry path at zero and a bounded three-band maximizer when active', () => {
    const context = new FakeContext();
    const settings = baseSettings(0);
    const node = createSloptimizerNode(asContext(context), settings);
    expect(node.stereo.bands).toHaveLength(3);
    // Three band compressors; the limiter is a worklet, not a native compressor.
    expect(context.compressors).toHaveLength(3);
    expect(node.midSide).toBeNull();
    expect(node.stereo.bands.map((band) => band.filters.map((filter) => filter.frequency.value))).toEqual([
      [180, 180, 3000],
      [180, 180, 3000, 3000],
      [180, 180, 3000, 3000]
    ]);
    expect(node.stereo.bands.map((band) => band.filters.map((filter) => filter.type))).toEqual([
      ['lowpass', 'lowpass', 'allpass'],
      ['highpass', 'highpass', 'lowpass', 'lowpass'],
      ['highpass', 'highpass', 'highpass', 'highpass']
    ]);
    // Web Audio reads lowpass/highpass Q in dB (Butterworth = -3.01 dB) but allpass Q linearly.
    const qValues = node.stereo.bands.flatMap((band) => band.filters.map((filter) => [filter.type, filter.Q.value] as const));
    expect(qValues.every(([type, q]) => type === 'allpass' ? q === Math.SQRT1_2 : Math.abs(q - -3.0103) < 1e-4)).toBe(true);
    expect(node.latencyFrames).toBe(288 + 95 + 128);
    expect(node.dryDelay.delayTime.value).toBeCloseTo(node.latencyFrames / 48_000);
    expect(node.dry.gain.value).toBe(1);
    expect(node.processed.gain.value).toBe(0);
    expect(sloptimizerIsTransparent(settings)).toBe(true);

    const active = baseSettings(100);
    updateSloptimizerNode(node, active, asContext(context), settings);
    expect(ramps(node.dry.gain).at(-1)).toBe(0);
    expect(ramps(node.processed.gain).at(-1)).toBe(1);
    const band = createCompressorCurve(-32, 20, 12);
    const compensationDb = SLOPTIMIZER_MAKEUP_REFERENCE_DB - band.outputDb(SLOPTIMIZER_MAKEUP_REFERENCE_DB) - band.autoMakeupDb;
    expect(ramps(node.stereo.bands[2].lift.gain).at(-1)).toBeCloseTo(10 ** ((11 + compensationDb) / 20));
    expect(Math.max(...(node.saturator.curve ?? []))).toBeLessThanOrEqual(10 ** (-1 / 20));
    expect(Math.max(...(node.ceilingClamp.curve ?? []))).toBeCloseTo(10 ** (-1 / 20), 6);
    expect(node.ceilingClamp.oversample).toBe('none');

    const focusedBass = { ...active, lowCrossoverHz: 120 };
    updateSloptimizerNode(node, focusedBass, asContext(context), active);
    expect(node.stereo.bands.map((band) => band.filters.map((filter) => ramps(filter.frequency)))).toEqual([
      [[120], [120], []],
      [[120], [120], [], []],
      [[120], [120], [], []]
    ]);
  });

  it('replaces hidden compressor makeup with gain matched at the reference level', () => {
    for (const slop of [10, 50, 100]) {
      const settings = { ...baseSettings(slop), lowLiftDb: 0, midLiftDb: 0, highLiftDb: 0 };
      const { main, limiterCeiling } = deriveSloptimizerGraphParameters(settings, 48_000);
      const band = createCompressorCurve(main.threshold, main.knee, main.ratio);
      const netAtReferenceDb = band.outputDb(SLOPTIMIZER_MAKEUP_REFERENCE_DB) + band.autoMakeupDb
        + 20 * Math.log10(main.bandGains[0]);
      expect(netAtReferenceDb).toBeCloseTo(SLOPTIMIZER_MAKEUP_REFERENCE_DB, 6);
      expect(20 * Math.log10(limiterCeiling)).toBeCloseTo(settings.ceilingDb - 0.5, 9);
    }
  });

  it('reports a latency of band lookahead, limiter lookahead, and clipper oversampling', () => {
    expect(limiterLookaheadFrames(48_000)).toBe(96);
    expect(limiterLookaheadFrames(44_100)).toBe(88);
    expect(sloptimizerLatencyFrames(44_100)).toBe(264 + 87 + 128);
    expect(sloptimizerLatencyFrames(48_000)).toBe(288 + 95 + 128);
  });

  it('holds the limiter path at its lookahead delay until the worklet is live', () => {
    const context = new FakeContext();
    const node = createSloptimizerNode(asContext(context), baseSettings(50));
    const lookaheadSeconds = 95 / 48_000;
    expect(context.delays.some((delay) => Math.abs(delay.delayTime.value - lookaheadSeconds) < 1e-12)).toBe(true);
    expect(node.limiter).toBeNull();
    expect(node.limiterBypass.gain.value).toBe(1);
    expect(node.limiterWet.gain.value).toBe(0);
  });

  it('builds mid/side cores on first use and crossfades between modes', () => {
    const context = new FakeContext();
    const stereo = baseSettings(60);
    const node = createSloptimizerNode(asContext(context), stereo);
    expect(node.midSide).toBeNull();

    const midSide = { ...stereo, midSide: true, sideSlop: 90 };
    // Side slop is relative to Slop, so mid/side at Slop 0 stays transparent.
    expect(sloptimizerIsTransparent({ ...baseSettings(0), midSide: true, sideSlop: 100 })).toBe(true);
    expect(sloptimizerIsTransparent({ ...baseSettings(20), midSide: true, sideSlop: 0 })).toBe(false);
    expect(sideSlopAmount(60, 0)).toBeCloseTo(45);
    expect(sideSlopAmount(60, 100)).toBeCloseTo(90);
    expect(sideSlopAmount(100, 50)).toBeCloseTo(87.5);
    updateSloptimizerNode(node, midSide, asContext(context), stereo);
    const stage = node.midSide!;
    expect(stage).not.toBeNull();
    expect(context.compressors).toHaveLength(9);
    // The mid core follows Slop, the side core its own amount, sharing crossovers.
    const graph = deriveSloptimizerGraphParameters(midSide, 48_000);
    expect(stage.mid.bands[2].lift.gain.value).toBeCloseTo(graph.main.bandGains[2]);
    expect(stage.side.bands[2].lift.gain.value).toBeCloseTo(graph.side.bandGains[2]);
    expect(graph.side.bandGains[2]).not.toBeCloseTo(graph.main.bandGains[2]);
    expect(stage.side.bands[0].filters[0].frequency.value).toBe(180);
    expect(stage.input.channelCount).toBe(2);
    expect(stage.input.channelInterpretation).toBe('speakers');
    expect(ramps(node.stereoOutput.gain).at(-1)).toBe(0);
    expect(ramps(stage.output.gain).at(-1)).toBe(1);

    // Changing only the side amount leaves the mid core and the mode alone.
    const louderSide = { ...midSide, sideSlop: 40 };
    const midRampCount = ramps(stage.mid.bands[2].lift.gain).length;
    updateSloptimizerNode(node, louderSide, asContext(context), midSide);
    expect(ramps(stage.mid.bands[2].lift.gain)).toHaveLength(midRampCount);
    expect(ramps(stage.side.bands[2].lift.gain).at(-1))
      .toBeCloseTo(deriveSloptimizerGraphParameters(louderSide, 48_000).side.bandGains[2]);

    updateSloptimizerNode(node, { ...louderSide, midSide: false }, asContext(context), louderSide);
    expect(node.midSide).toBe(stage);
    expect(ramps(node.stereoOutput.gain).at(-1)).toBe(1);
    expect(ramps(stage.output.gain).at(-1)).toBe(0);
  });

  it('keeps limiter curves monotonic, symmetric, and beneath their ceiling', () => {
    const curve = createSafeLimiterCurve(-1);
    const ceiling = 10 ** (-1 / 20);
    expect(curve[0]).toBeCloseTo(-ceiling);
    expect(curve.at(-1)).toBeCloseTo(ceiling);
    expect(curve[Math.floor(curve.length / 2)]).toBeCloseTo(0);
    expect(Array.from(curve).every((value, index) => index === 0 || value >= curve[index - 1])).toBe(true);
    const clampCurve = createCeilingClampCurve(-1);
    expect(clampCurve[Math.floor(clampCurve.length * 0.6)]).toBeCloseTo(0.2, 3);
    expect(Math.max(...clampCurve)).toBeCloseTo(ceiling, 6);
  });
});

describe('Reverb DSP', () => {
  it('builds a deterministic stereo room impulse with a decaying tail', () => {
    const firstContext = new FakeContext();
    const secondContext = new FakeContext();
    const first = createRoomImpulse(firstContext as unknown as BaseAudioContext, 55, 2.2) as unknown as FakeAudioBuffer;
    const second = createRoomImpulse(secondContext as unknown as BaseAudioContext, 55, 2.2) as unknown as FakeAudioBuffer;

    expect(first.numberOfChannels).toBe(2);
    expect(first.length).toBe(Math.ceil(2.2 * firstContext.sampleRate));
    expect(first.channels[0]).toEqual(second.channels[0]);
    expect(first.channels[0]).not.toEqual(first.channels[1]);
    expect(first.channels[0].some((sample) => sample !== 0)).toBe(true);
  });

  it('uses equal-power mix and crossfades impulse changes', () => {
    const context = new FakeContext();
    const settings = {
      id: 'reverb',
      type: 'reverb' as const,
      enabled: true,
      dryWet: 100,
      mix: 18,
      roomSize: 55,
      decaySeconds: 2.2,
      preDelayMs: 18,
      dampingHz: 9_000
    };
    const node = createReverbNode(context as unknown as BaseAudioContext, settings);
    expect(context.convolvers).toHaveLength(2);
    expect(node.slots[0].gain.gain.value).toBe(1);
    expect(node.slots[1].gain.gain.value).toBe(0);
    expect(reverbMixToGains(50).dry).toBeCloseTo(Math.SQRT1_2);
    expect(reverbMixToGains(50).wet).toBeCloseTo(Math.SQRT1_2);

    updateReverbNode(node, { ...settings, roomSize: 80, mix: 30 }, context as unknown as BaseAudioContext, settings);
    expect(node.activeSlot).toBe(1);
    expect((node.slots[0].gain.gain as unknown as FakeParam).ramps.at(-1)).toBe(0);
    expect((node.slots[1].gain.gain as unknown as FakeParam).ramps.at(-1)).toBe(1);
    expect((node.wet.gain as unknown as FakeParam).ramps.at(-1)).toBeCloseTo(reverbMixToGains(30).wet);
    expect(context.buffers).toHaveLength(2);
  });
});
