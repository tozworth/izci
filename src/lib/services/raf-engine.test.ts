import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rafSettings } from '$lib/stores/raf-settings';
import { playbackSettings } from '$lib/stores/playback-settings';
import type { RafGraphicEqSettings, RafPitchSettings } from '$lib/types';
import { sloptimizerLatencyFrames } from './raf-effects/sloptimizer';
import type { FakeParam } from './raf-effects/test-audio-context';
import { RafEngine, sameEffectSettings, sameTopology } from './raf-engine';
import { FakeContext } from './raf-effects/test-audio-context';

describe('RafEngine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    playbackSettings.reset();
    rafSettings.reset();
  });

  afterEach(() => {
    rafSettings.reset();
    playbackSettings.reset();
    vi.useRealTimers();
  });

  it('keeps parameter updates on existing nodes and disposes replaced topology', () => {
    const context = new FakeContext();
    const engine = new RafEngine(context as unknown as BaseAudioContext);
    rafSettings.addEffect('graphic-eq');
    const effect = rafSettings.getSnapshot().effects[0] as RafGraphicEqSettings;
    const filterCount = context.filters.length;
    const oldFilters = [...context.filters];

    rafSettings.updateEffect(effect.id, (current) => ({ ...current, preampDb: 6 } as RafGraphicEqSettings));
    expect(context.filters).toHaveLength(filterCount);
    expect(context.gains.some((gain) => gain.gain.ramps.some((value) => value < 1))).toBe(true);

    rafSettings.removeEffect(effect.id);
    vi.advanceTimersByTime(30);
    expect(oldFilters.every((filter) => filter.disconnectCalls > 0)).toBe(true);
    engine.destroy();
  });

  it('updates only the effect whose settings changed', () => {
    const context = new FakeContext();
    const engine = new RafEngine(context as unknown as BaseAudioContext);
    rafSettings.addEffect('graphic-eq');
    rafSettings.addEffect('graphic-eq');
    const effects = rafSettings.getSnapshot().effects as RafGraphicEqSettings[];
    const activeFilters = context.filters.slice(-22);
    const firstFilters = activeFilters.slice(0, 10);
    const secondFilters = activeFilters.slice(11, 21);

    rafSettings.updateEffect(effects[0].id, (effect) => {
      const current = effect as RafGraphicEqSettings;
      const bandGainsDb = [...current.bandGainsDb];
      bandGainsDb[0] = 4;
      return { ...current, bandGainsDb };
    });

    expect(firstFilters[0].gain.ramps).toEqual([4]);
    expect(firstFilters.slice(1).every((filter) => filter.gain.ramps.length === 0)).toBe(true);
    expect(secondFilters.every((filter) => filter.gain.ramps.length === 0)).toBe(true);
    engine.destroy();
  });

  it('ignores a structurally identical rack delivery', () => {
    const context = new FakeContext();
    const engine = new RafEngine(context as unknown as BaseAudioContext);
    rafSettings.addEffect('graphic-eq');
    const activeFilters = context.filters.slice(-11, -1);
    const duplicate = JSON.parse(JSON.stringify(rafSettings.getSnapshot()));

    rafSettings.replace(duplicate);

    expect(activeFilters.every((filter) => filter.gain.ramps.length === 0)).toBe(true);
    engine.destroy();
  });

  it('treats only stable ID/type order as the same topology', () => {
    const first = [{ id: 'a', type: 'stereo-width' as const, enabled: true, dryWet: 100, widthDb: 0 }];
    expect(sameTopology(first, [{ ...first[0], enabled: false }])).toBe(true);
    expect(sameTopology(first, [{ ...first[0], id: 'b' }])).toBe(false);
  });

  it('compares effect settings structurally', () => {
    const first: RafGraphicEqSettings = {
      id: 'eq',
      type: 'graphic-eq',
      enabled: true,
      dryWet: 100,
      preampDb: 0,
      bandGainsDb: [0, 1]
    };

    expect(sameEffectSettings(first, { ...first, bandGainsDb: [...first.bandGainsDb] })).toBe(true);
    expect(sameEffectSettings(first, { ...first, bandGainsDb: [0, 2] })).toBe(false);
  });

  it('compares pitch settings structurally', () => {
    const first: RafPitchSettings = {
      id: 'pitch',
      type: 'pitch',
      enabled: true,
      dryWet: 100,
      semitones: 3,
      cents: 0,
      quality: 'high-quality',
      sharpness: 50,
      preserveFormants: false
    };

    expect(sameEffectSettings(first, { ...first, semitones: 3 })).toBe(true);
    expect(sameEffectSettings(first, { ...first, semitones: -2 })).toBe(false);
    expect(sameEffectSettings(first, { ...first, cents: 10 })).toBe(false);
    expect(sameEffectSettings(first, { ...first, quality: 'low-latency' })).toBe(false);
    expect(sameEffectSettings(first, { ...first, sharpness: 80 })).toBe(false);
    expect(sameEffectSettings(first, { ...first, preserveFormants: true })).toBe(false);
  });

  it('keeps the Playback feature gate separate from rack power', () => {
    const context = new FakeContext();
    const engine = new RafEngine(context as unknown as BaseAudioContext);
    const dryGain = context.gains[2];

    expect(playbackSettings.getSnapshot().enableRaf).toBe(false);
    expect(dryGain.gain.ramps.at(-1)).toBe(1);

    playbackSettings.update({ enableRaf: true });
    expect(dryGain.gain.ramps.at(-1)).toBe(0);

    rafSettings.setEnabled(false);
    expect(playbackSettings.getSnapshot().enableRaf).toBe(true);
    expect(dryGain.gain.ramps.at(-1)).toBe(1);
    engine.destroy();
  });

  it('detaches and reconnects the wet rack around a full bypass', () => {
    playbackSettings.update({ enableRaf: true });
    const context = new FakeContext();
    const engine = new RafEngine(context as unknown as BaseAudioContext);
    // input, output, rack dry, fade normalize, fade restore
    const fadeNormalize = context.gains[3];
    const connectionsBeforeBypass = fadeNormalize.connections.length;

    rafSettings.setEnabled(false);
    vi.advanceTimersByTime(30);
    expect(fadeNormalize.disconnectCalls).toBeGreaterThan(0);

    rafSettings.setEnabled(true);
    expect(fadeNormalize.connections.length).toBeGreaterThan(connectionsBeforeBypass);
    engine.destroy();
  });

  it('detaches a bypassed effect processor and reconnects it when enabled', () => {
    playbackSettings.update({ enableRaf: true });
    const context = new FakeContext();
    const engine = new RafEngine(context as unknown as BaseAudioContext);
    rafSettings.addEffect('graphic-eq');
    const effect = rafSettings.getSnapshot().effects[0] as RafGraphicEqSettings;
    const processorInput = context.gains.find((gain) =>
      gain.connections.some(({ destination }) => destination === context.filters.at(-11))
    );
    const entry = context.gains.find((gain) =>
      gain.connections.some(({ destination }) => destination === processorInput)
    );
    expect(entry).toBeDefined();
    const connectionCount = entry!.connections.length;

    rafSettings.updateEffect(effect.id, (current) => ({ ...current, enabled: false }));
    vi.advanceTimersByTime(25);
    expect(entry!.disconnectCalls).toBeGreaterThan(0);

    rafSettings.updateEffect(effect.id, (current) => ({ ...current, enabled: true }));
    expect(entry!.connections.length).toBeGreaterThan(connectionCount);
    engine.destroy();
  });

  it('bypasses and restores one effect type without changing rack settings', () => {
    const context = new FakeContext();
    const engine = new RafEngine(context as unknown as BaseAudioContext);
    rafSettings.addEffect('auto-amp');
    const settingsBeforeBypass = rafSettings.getSnapshot();
    const effectPathGains = context.gains;

    engine.setBypassedEffectTypes(['auto-amp']);
    expect(effectPathGains.some((gain) => gain.gain.ramps.at(-1) === 0)).toBe(true);
    expect(effectPathGains.some((gain) => gain.gain.ramps.at(-1) === 1)).toBe(true);
    expect(rafSettings.getSnapshot()).toEqual(settingsBeforeBypass);

    engine.setBypassedEffectTypes([]);
    expect(rafSettings.getSnapshot()).toEqual(settingsBeforeBypass);
    engine.destroy();
  });

  it('crossfades an enabled effect between dry and wet with its dryWet control', () => {
    playbackSettings.update({ enableRaf: true });
    const context = new FakeContext();
    const engine = new RafEngine(context as unknown as BaseAudioContext);
    rafSettings.addEffect('graphic-eq');
    const effect = rafSettings.getSnapshot().effects[0] as RafGraphicEqSettings;

    rafSettings.updateEffect(effect.id, (current) => ({ ...current, dryWet: 40 }));
    expect(context.gains.filter((gain) => gain.gain.ramps.some((value) => value === 0.4))).toHaveLength(1);
    expect(context.gains.filter((gain) => gain.gain.ramps.some((value) => value === 0.6))).toHaveLength(1);

    // Bypassing still routes the effect fully dry regardless of the mix.
    rafSettings.updateEffect(effect.id, (current) => ({ ...current, enabled: false }));
    expect(context.gains.filter((gain) => gain.gain.ramps.at(-1) === 1 && gain.gain.ramps.includes(0.6))).toHaveLength(1);
    expect(context.gains.filter((gain) => gain.gain.ramps.at(-1) === 0 && gain.gain.ramps.includes(0.4))).toHaveLength(1);
    engine.destroy();
  });

  it('delays an effect dry path by its wet latency so mixes stay aligned', () => {
    playbackSettings.update({ enableRaf: true });
    const context = new FakeContext();
    const engine = new RafEngine(context as unknown as BaseAudioContext);
    rafSettings.addEffect('sloptimizer');
    const latencySeconds = sloptimizerLatencyFrames(48_000) / 48_000;
    // The engine's bypass delay plus Sloptimizer's transparent and phase-aligned dry paths.
    expect(context.delays.filter((delay) => Math.abs(delay.delayTime.value - latencySeconds) < 1e-9)).toHaveLength(3);

    // A partial mix takes the phase-aligned dry; the plain bypass dry stays closed.
    const effect = rafSettings.getSnapshot().effects[0];
    rafSettings.updateEffect(effect.id, (current) => ({ ...current, dryWet: 40 }));
    const ramped = (value: number) => context.gains.filter((gain) => gain.gain.ramps.at(-1) === value);
    expect(ramped(0.6)).toHaveLength(1);
    expect(ramped(0.4)).toHaveLength(1);
    const alignedMix = ramped(0.6)[0];
    expect(context.delays.some((delay) => delay.connections.some(({ destination }) => destination === alignedMix as unknown))).toBe(true);
    engine.destroy();
  });

  it('normalizes transition fades before the chain and restores them after its latency', () => {
    playbackSettings.update({ enableRaf: true });
    const context = new FakeContext();
    const engine = new RafEngine(context as unknown as BaseAudioContext);
    rafSettings.addEffect('sloptimizer');
    const normalize = context.gains[3].gain as unknown as FakeParam;
    const restore = context.gains[4].gain as unknown as FakeParam;

    engine.setTransitionEnvelope({ kind: 'curve', startTime: 1, duration: 2, values: new Float32Array([1, 0.5, 0]) });
    expect(normalize.curves.at(-1)).toEqual({ values: [1, 2, 1000], time: 1, duration: 2 });
    expect(restore.curves.at(-1)?.values).toEqual([1, 0.5, 0]);
    expect(restore.curves.at(-1)?.time).toBeCloseTo(1 + sloptimizerLatencyFrames(48_000) / 48_000);

    engine.setTransitionEnvelope({ kind: 'constant', value: 0.25 });
    expect(normalize.sets.at(-1)).toEqual({ value: 4, time: 1 });
    expect(restore.sets.at(-1)?.value).toBe(0.25);
    engine.destroy();
  });

  it('gates effect tails on pause only when Raf is not kept active', () => {
    const context = new FakeContext();
    const engine = new RafEngine(context as unknown as BaseAudioContext);
    const gate = context.gains[1].gain as unknown as FakeParam;
    const value = () => gate.ramps.at(-1) ?? 1;

    engine.setTransportPaused(true);
    expect(value()).toBe(1);

    playbackSettings.update({ keepRafActiveAfterPause: false });
    expect(value()).toBe(0);

    engine.setTransportPaused(false);
    expect(value()).toBe(1);
    engine.setTransportPaused(true);
    expect(value()).toBe(0);

    playbackSettings.update({ keepRafActiveAfterPause: true });
    expect(value()).toBe(1);
    engine.destroy();
  });
});
