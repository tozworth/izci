import { describe, expect, it } from 'vitest';
import { CRYSTALIZER_FREQUENCIES } from './raf-effects/crystalizer';
import { GRAPHIC_EQ_FREQUENCIES } from './raf-effects/graphic-eq';
import { mapSlopToParameters, SLOPTIMIZER_CROSSOVERS } from './raf-effects/sloptimizer';
import { normalizeRafEffect, RAF_EFFECT_DEFINITIONS, RAF_EFFECT_REGISTRY } from './raf-effect-registry';
import type { RafSloptimizerSettings } from '$lib/types';

describe('Raf effect registry', () => {
  it('declares the built-ins with independent defaults', () => {
    expect(RAF_EFFECT_DEFINITIONS.map((definition) => definition.type)).toEqual([
      'auto-amp',
      'graphic-eq',
      'stereo-width',
      'crystalizer',
      'sloptimizer',
      'reverb',
      'pitch',
      'heat'
    ]);
    expect(RAF_EFFECT_REGISTRY['auto-amp'].createDefault('amp')).toMatchObject({
      id: 'amp',
      type: 'auto-amp',
      gainDb: 0,
      mode: 'off',
      targetDb: -1,
      lookaheadMs: 150
    });
    const first = RAF_EFFECT_REGISTRY['graphic-eq'].createDefault('first');
    const second = RAF_EFFECT_REGISTRY['graphic-eq'].createDefault('second');
    expect(first).toMatchObject({ id: 'first', enabled: true, preampDb: 0 });
    expect(first.type === 'graphic-eq' && first.bandGainsDb).toHaveLength(GRAPHIC_EQ_FREQUENCIES.length);
    expect(first).not.toBe(second);
    const crystalizer = RAF_EFFECT_REGISTRY.crystalizer.createDefault('crystalizer');
    expect(crystalizer.type === 'crystalizer' && crystalizer.bandIntensities).toEqual(
      CRYSTALIZER_FREQUENCIES.map(() => 0)
    );
    expect(RAF_EFFECT_REGISTRY.sloptimizer.createDefault('sloptimizer')).toMatchObject({
      id: 'sloptimizer',
      type: 'sloptimizer',
      advanced: false,
      slop: 0,
      customized: false,
      lowCrossoverHz: SLOPTIMIZER_CROSSOVERS[0],
      highCrossoverHz: SLOPTIMIZER_CROSSOVERS[1],
      midSide: false,
      sideSlop: 50,
      ...mapSlopToParameters(0)
    });
    // Stored Sloptimizers from before mid/side load with its defaults.
    const { midSide: _midSide, sideSlop: _sideSlop, ...stored } = RAF_EFFECT_REGISTRY.sloptimizer.createDefault('stored') as RafSloptimizerSettings;
    expect(normalizeRafEffect({ ...stored, slop: 40 })).toMatchObject({ slop: 40, midSide: false, sideSlop: 50 });
    expect(normalizeRafEffect({ ...stored, midSide: true, sideSlop: 140 })).toMatchObject({ midSide: true, sideSlop: 100 });
    expect(RAF_EFFECT_REGISTRY.reverb.createDefault('reverb')).toMatchObject({
      id: 'reverb',
      type: 'reverb',
      mix: 18,
      roomSize: 55,
      decaySeconds: 2.2,
      preDelayMs: 18,
      dampingHz: 9_000
    });
    expect(RAF_EFFECT_REGISTRY.pitch.createDefault('pitch')).toMatchObject({
      id: 'pitch',
      type: 'pitch',
      enabled: true,
      semitones: 0,
      cents: 0,
      quality: 'high-quality',
      sharpness: 50,
      preserveFormants: false
    });
    expect(RAF_EFFECT_REGISTRY.heat.createDefault('heat')).toMatchObject({
      id: 'heat',
      type: 'heat',
      enabled: true,
      driveDb: 0,
      outputDb: 0,
      colorDb: 0,
      asymmetry: 0
    });
  });
});
