import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const SAMPLE_RATE = 48_000;
const QUANTUM = 128;
const LOOKAHEAD = 96;

interface Processor {
  process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, number[]>): boolean;
}

function createProcessor(): Processor {
  const source = readFileSync(resolve(__dirname, '../../../../public/raf-lookahead-limiter.worklet.js'), 'utf8');
  let Processor: (new (options: unknown) => Processor) | null = null;
  runInNewContext(source, {
    sampleRate: SAMPLE_RATE,
    AudioWorkletProcessor: class {},
    registerProcessor: (_name: string, constructor: new (options: unknown) => Processor) => { Processor = constructor; }
  });
  if (!Processor) throw new Error('The worklet did not register a processor.');
  return new (Processor as new (options: unknown) => Processor)({ processorOptions: { lookaheadFrames: LOOKAHEAD } });
}

function run(left: Float32Array, right: Float32Array, ceiling: number): [Float32Array, Float32Array] {
  const processor = createProcessor();
  const outLeft = new Float32Array(left.length);
  const outRight = new Float32Array(right.length);
  const parameters = { ceiling: [ceiling], releaseSeconds: [0.08] };
  for (let start = 0; start < left.length; start += QUANTUM) {
    const blockLeft = new Float32Array(QUANTUM);
    const blockRight = new Float32Array(QUANTUM);
    processor.process(
      [[left.subarray(start, start + QUANTUM), right.subarray(start, start + QUANTUM)]],
      [[blockLeft, blockRight]],
      parameters
    );
    const count = Math.min(QUANTUM, left.length - start);
    outLeft.set(blockLeft.subarray(0, count), start);
    outRight.set(blockRight.subarray(0, count), start);
  }
  return [outLeft, outRight];
}

/** Noise with sparse, sharp transients well above the ceiling, louder on the right. */
function transientMaterial(): [Float32Array, Float32Array] {
  let seed = 7;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647 * 2 - 1;
  };
  const length = SAMPLE_RATE;
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const hit = index % 4_800 < 40 ? 4 : 1;
    left[index] = random() * 0.3 * hit;
    right[index] = random() * 0.35 * hit;
  }
  return [left, right];
}

describe('lookahead limiter worklet', () => {
  it('never lets a sample past the ceiling and never adds gain', () => {
    const [left, right] = transientMaterial();
    const ceiling = 10 ** (-2.5 / 20);
    const [outLeft, outRight] = run(left, right, ceiling);
    const shift = LOOKAHEAD - 1;
    let peak = 0;
    for (let index = 0; index < outLeft.length; index += 1) {
      peak = Math.max(peak, Math.abs(outLeft[index]), Math.abs(outRight[index]));
      if (index >= shift) {
        expect(Math.abs(outLeft[index])).toBeLessThanOrEqual(Math.abs(left[index - shift]) + 1e-7);
      }
    }
    expect(peak).toBeLessThanOrEqual(ceiling);
    expect(peak).toBeGreaterThan(ceiling * 0.9);
  });

  it('is stereo-linked: both channels share one gain', () => {
    const [left, right] = transientMaterial();
    const [outLeft, outRight] = run(left, right, 0.5);
    const shift = LOOKAHEAD - 1;
    for (let index = shift + 2_000; index < shift + 2_100; index += 1) {
      const leftGain = outLeft[index] / left[index - shift];
      const rightGain = outRight[index] / right[index - shift];
      expect(leftGain).toBeCloseTo(rightGain, 5);
    }
  });

  it('passes material under the ceiling unchanged after exactly lookahead - 1 frames', () => {
    const length = SAMPLE_RATE / 4;
    const tone = new Float32Array(length);
    for (let index = 0; index < length; index += 1) tone[index] = 0.4 * Math.sin(2 * Math.PI * 440 * index / SAMPLE_RATE);
    const [output] = run(tone, tone, 0.5);
    for (let index = 0; index < length; index += 1) {
      expect(output[index]).toBe(index < LOOKAHEAD - 1 ? 0 : tone[index - (LOOKAHEAD - 1)]);
    }
  });

  it('recovers to unity after a transient', () => {
    const length = SAMPLE_RATE;
    const signal = new Float32Array(length).fill(0.1);
    for (let index = 1_000; index < 1_050; index += 1) signal[index] = 0.95;
    const [output] = run(signal, signal, 0.5);
    const peakAt = 1_000 + LOOKAHEAD - 1;
    // The gain ramps down ahead of the peak, lands it on the ceiling, then releases.
    expect(output[peakAt - 10]).toBeLessThan(0.1);
    expect(output[peakAt]).toBeCloseTo(0.5, 4);
    expect(output[length - 1]).toBeCloseTo(0.1, 4);
  });
});
