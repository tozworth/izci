import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RAF_EFFECT_REGISTRY } from '../raf-effect-registry';
import {
  PITCH_LATENCY_FRAMES,
  createPitchNode,
  disposePitchNode,
  pitchShiftSemitones,
  semitoneToFactor,
  updatePitchNode
} from './pitch';
import { FakeContext } from './test-audio-context';
import type { RafPitchQuality, RafPitchSettings } from '$lib/types';

const SAMPLE_RATE = 48_000;
const QUALITY_VALUES: Record<RafPitchQuality, number> = { 'low-latency': 0, 'high-quality': 1 };

interface WorkletParameters {
  pitch: number;
  quality?: number;
  sharpness?: number;
  formants?: number;
}

interface MockProcessor {
  config: { latency: number } | null;
  process: (inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>) => boolean;
}

function loadPitchProcessor(): new () => MockProcessor {
  let Processor: (new () => MockProcessor) | undefined;
  new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', readFileSync('public/raf-pitch.worklet.js').toString())(
    class { port = { postMessage: () => undefined, onmessage: null }; },
    (_name: string, value: typeof Processor) => { Processor = value; },
    SAMPLE_RATE
  );
  expect(Processor).toBeDefined();
  return Processor as NonNullable<typeof Processor>;
}

const PitchProcessor = loadPitchProcessor();

function render(channels: Float32Array[], parameters: WorkletParameters, outputChannels = channels.length): { output: Float32Array[]; processor: MockProcessor } {
  const processor = new PitchProcessor();
  const length = channels[0].length;
  const output = Array.from({ length: outputChannels }, () => new Float32Array(length));
  const parameterArrays = Object.fromEntries(Object.entries(parameters).map(([key, value]) => [key, new Float32Array([value])]));
  for (let offset = 0; offset < length; offset += 128) {
    const inBlock = channels.map((channel) => {
      const block = new Float32Array(128);
      block.set(channel.subarray(offset, offset + 128));
      return block;
    });
    const outBlock = output.map(() => new Float32Array(128));
    processor.process([inBlock], [outBlock], parameterArrays);
    outBlock.forEach((block, index) => output[index].set(block.subarray(0, Math.min(128, length - offset)), offset));
  }
  return { output, processor };
}

function sine(seconds: number, frequency: number, amplitude = 0.5, phase = 0): Float32Array {
  const samples = new Float32Array(Math.round(seconds * SAMPLE_RATE));
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = amplitude * Math.sin(2 * Math.PI * frequency * index / SAMPLE_RATE + phase);
  }
  return samples;
}

function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0;
    return state / 4_294_967_296 * 2 - 1;
  };
}

// Short decaying noise burst: a drum-like transient.
function burst(seconds: number, at: number): Float32Array {
  const samples = new Float32Array(Math.round(seconds * SAMPLE_RATE));
  const next = random(7);
  const start = Math.round(at * SAMPLE_RATE);
  for (let index = 0; index < 0.006 * SAMPLE_RATE; index += 1) {
    samples[start + index] = 0.8 * next() * Math.exp(-index / (0.0015 * SAMPLE_RATE));
  }
  return samples;
}

function energy(samples: Float32Array, start: number, end: number): number {
  let sum = 0;
  for (let index = Math.max(0, Math.round(start)); index < Math.min(samples.length, Math.round(end)); index += 1) {
    sum += samples[index] * samples[index];
  }
  return sum;
}

// Least-squares fit of one sinusoid; returns its amplitude and the residual
// energy relative to the segment (dB, lower is cleaner).
function fitSine(samples: Float32Array, frequency: number): { amplitude: number; residualDb: number } {
  const omega = 2 * Math.PI * frequency / SAMPLE_RATE;
  let ss = 0, sc = 0, cc = 0, ys = 0, yc = 0, total = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const s = Math.sin(omega * index);
    const c = Math.cos(omega * index);
    ss += s * s; sc += s * c; cc += c * c;
    ys += samples[index] * s; yc += samples[index] * c;
    total += samples[index] * samples[index];
  }
  const determinant = ss * cc - sc * sc;
  const a = (ys * cc - yc * sc) / determinant;
  const b = (yc * ss - ys * sc) / determinant;
  let residual = 0;
  for (let index = 0; index < samples.length; index += 1) {
    residual += (samples[index] - a * Math.sin(omega * index) - b * Math.cos(omega * index)) ** 2;
  }
  return { amplitude: Math.hypot(a, b), residualDb: 10 * Math.log10(residual / total) };
}

describe('Raf pitch worklet', () => {
  it.each(['low-latency', 'high-quality'] as const)('reports the %s latency the node advertises', (quality) => {
    const { processor } = render([new Float32Array(256)], { pitch: 1, quality: QUALITY_VALUES[quality] });
    expect(processor.config?.latency).toBe(PITCH_LATENCY_FRAMES[quality]);
  });

  it.each(['low-latency', 'high-quality'] as const)('reconstructs its input exactly at unity pitch (%s)', (quality) => {
    const left = sine(0.6, 440);
    const right = burst(0.6, 0.2);
    const { output } = render([left, right], { pitch: 1, quality: QUALITY_VALUES[quality], sharpness: 1 });
    const latency = PITCH_LATENCY_FRAMES[quality];

    let maxError = 0;
    for (let index = 0; index + latency < left.length; index += 1) {
      maxError = Math.max(maxError, Math.abs(output[0][index + latency] - left[index]), Math.abs(output[1][index + latency] - right[index]));
    }
    expect(maxError).toBeLessThan(1e-5);
  });

  it.each([
    ['an octave up', 2, 440],
    ['an octave down', 0.5, 880],
    ['a fifth up', 2 ** (7 / 12), 440],
    ['three semitones down', 2 ** (-3 / 12), 440]
  ])('shifts a sine %s cleanly and keeps its amplitude', (_label, ratio, frequency) => {
    const input = sine(1.2, frequency);
    const { output } = render([input, input], { pitch: ratio, quality: 1, sharpness: 0.5 });
    const latency = PITCH_LATENCY_FRAMES['high-quality'];
    const segment = output[0].slice(latency + 9_600, latency + 9_600 + 24_000);

    const fit = fitSine(segment, frequency * ratio);
    expect(fit.amplitude).toBeGreaterThan(0.45);
    expect(fit.amplitude).toBeLessThan(0.55);
    expect(fit.residualDb).toBeLessThan(-40);
  });

  it('keeps a shifted drum hit in place instead of smearing it over the window', () => {
    const input = burst(1, 0.4);
    const latency = PITCH_LATENCY_FRAMES['high-quality'];
    const onset = 0.4 * SAMPLE_RATE + latency;

    const sharp = render([input, input], { pitch: 2 ** (5 / 12), quality: 1, sharpness: 0.5 }).output[0];
    const smooth = render([input, input], { pitch: 2 ** (5 / 12), quality: 1, sharpness: 0 }).output[0];
    const preEcho = (samples: Float32Array) => 10 * Math.log10(
      energy(samples, onset - 0.06 * SAMPLE_RATE, onset - 0.004 * SAMPLE_RATE) / energy(samples, onset - 0.004 * SAMPLE_RATE, onset + 0.01 * SAMPLE_RATE)
    );

    expect(preEcho(sharp)).toBeLessThan(-30);
    expect(preEcho(sharp)).toBeLessThan(preEcho(smooth) - 15);
  });

  it('shares phase rotations across channels without leaking between them', () => {
    const left = sine(1, 330);
    const silent = new Float32Array(left.length);
    const { output } = render([left, silent], { pitch: 2 ** (4 / 12), quality: 1, sharpness: 1 });
    const latency = PITCH_LATENCY_FRAMES['high-quality'];

    const leftEnergy = energy(output[0], latency + 9_600, latency + 33_600);
    const rightEnergy = energy(output[1], latency + 9_600, latency + 33_600);
    expect(leftEnergy).toBeGreaterThan(100);
    expect(rightEnergy).toBeLessThan(leftEnergy * 1e-10);
  });

  it('duplicates a mono input across a stereo output', () => {
    const input = sine(0.5, 440);
    const { output } = render([input], { pitch: 1.5, quality: 0 }, 2);
    expect(Array.from(output[1])).toEqual(Array.from(output[0]));
    expect(energy(output[0], 0, output[0].length)).toBeGreaterThan(10);
  });

  it('preserves a vowel-like spectral envelope when formant preservation is on', () => {
    const envelope = (frequency: number) => {
      let gain = 0.02;
      for (const [centre, width] of [[700, 130], [1_220, 170], [2_600, 250]]) gain += 1 / (1 + ((frequency - centre) / width) ** 2);
      return gain;
    };
    const fundamental = 140;
    const input = new Float32Array(SAMPLE_RATE * 1.5);
    for (let harmonic = 1; fundamental * harmonic < 8_000; harmonic += 1) {
      const partial = sine(1.5, fundamental * harmonic, envelope(fundamental * harmonic) * 0.08, harmonic * 1.3);
      for (let index = 0; index < input.length; index += 1) input[index] += partial[index];
    }
    const ratio = 2 ** (7 / 12);
    const latency = PITCH_LATENCY_FRAMES['high-quality'];
    const deviation = (formants: number) => {
      const segment = render([input, input], { pitch: ratio, quality: 1, sharpness: 0.5, formants }).output[0]
        .slice(latency + 12_000, latency + 36_000);
      const errors: number[] = [];
      for (let harmonic = 1; fundamental * ratio * harmonic < 5_000; harmonic += 1) {
        const frequency = fundamental * ratio * harmonic;
        errors.push(20 * Math.log10(fitSine(segment, frequency).amplitude / envelope(frequency)));
      }
      const mean = errors.reduce((sum, value) => sum + value, 0) / errors.length;
      return Math.sqrt(errors.reduce((sum, value) => sum + (value - mean) ** 2, 0) / errors.length);
    };

    expect(deviation(1)).toBeLessThan(4);
    expect(deviation(0)).toBeGreaterThan(8);
  });
});

describe('Pitch node', () => {
  const settings: RafPitchSettings = {
    id: 'pitch',
    type: 'pitch',
    enabled: true,
    dryWet: 100,
    semitones: 0,
    cents: 0,
    quality: 'high-quality',
    sharpness: 50,
    preserveFormants: false
  };

  it('maps semitones and cents to a clamped resample factor', () => {
    expect(semitoneToFactor(0)).toBe(1);
    expect(semitoneToFactor(12)).toBeCloseTo(2);
    expect(semitoneToFactor(-12)).toBeCloseTo(0.5);
    expect(semitoneToFactor(99)).toBe(2);
    expect(pitchShiftSemitones({ semitones: 3, cents: -25 })).toBeCloseTo(2.75);
    expect(pitchShiftSemitones({ semitones: 12, cents: 50 })).toBe(12);
    expect(pitchShiftSemitones({ semitones: -12, cents: -50 })).toBe(-12);
  });

  it('falls back to a latency-free dry path when the worklet is unavailable', async () => {
    const context = new FakeContext();
    const node = createPitchNode(context as unknown as BaseAudioContext, settings);

    await node.ready;

    expect(node.worklet).toBeNull();
    expect(node.latencyFrames).toBe(0);
    expect(node.nodes).toHaveLength(2);
    expect((node.input as unknown as { connections: Array<{ destination: unknown }> }).connections[0]?.destination).toBe(node.output);

    updatePitchNode(node, { ...settings, semitones: 5, quality: 'low-latency' }, context as unknown as BaseAudioContext, settings);
    disposePitchNode(node);
    expect(node.disposed).toBe(true);
  });

  it('normalizes stored settings into the current shape', () => {
    const normalize = RAF_EFFECT_REGISTRY.pitch.normalize;
    expect(normalize({ ...settings, semitones: 4.6, cents: 80, quality: 'bogus', sharpness: 140, preserveFormants: 'yes' })).toMatchObject({
      semitones: 5,
      cents: 50,
      quality: 'high-quality',
      sharpness: 100,
      preserveFormants: false
    });
    expect(normalize({ id: 'pitch', type: 'pitch', enabled: true, dryWet: 100, semitones: -3, engine: 'granular', grainSize: 4096 })).toEqual({
      ...settings,
      semitones: -3
    });
  });
});
