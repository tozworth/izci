import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { calculateUpwardBoostDb } from './sloptimizer';

const SAMPLE_RATE = 48_000;
const QUANTUM = 128;

interface Processor {
  process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, number[]>): boolean;
}

function loadProcessor(): new () => Processor {
  const source = readFileSync(resolve(__dirname, '../../../../public/raf-upward-compressor.worklet.js'), 'utf8');
  let processor: (new () => Processor) | null = null;
  runInNewContext(source, {
    sampleRate: SAMPLE_RATE,
    AudioWorkletProcessor: class {},
    registerProcessor: (_name: string, constructor: new () => Processor) => { processor = constructor; }
  });
  if (!processor) throw new Error('The worklet did not register a processor.');
  return processor;
}

/** Steps a 1 kHz tone through levels that cross the threshold, floor, and boost range. */
function steppedTone(): Float32Array {
  const levelsDb = [-50, -20, -80, -35, -10, -60, -28, -45];
  const samples = new Float32Array(SAMPLE_RATE * 2);
  for (let index = 0; index < samples.length; index += 1) {
    const levelDb = levelsDb[Math.floor(index / (SAMPLE_RATE * 0.05)) % levelsDb.length];
    samples[index] = 10 ** (levelDb / 20) * Math.sin(2 * Math.PI * 1000 * index / SAMPLE_RATE);
  }
  return samples;
}

describe('upward compressor worklet', () => {
  it.each([0, 0.8, 1])('tracks per-sample gain evaluation at speed %s', (speed) => {
    const Processor = loadProcessor();
    const processor = new Processor();
    const input = steppedTone();
    const output = new Float32Array(input.length);
    const parameters = { thresholdDb: [-24], ratio: [4], maximumBoostDb: [12], speed: [speed] };
    for (let start = 0; start < input.length; start += QUANTUM) {
      const block = new Float32Array(QUANTUM);
      processor.process([[input.subarray(start, start + QUANTUM)]], [[block]], parameters);
      output.set(block, start);
    }

    const attack = Math.exp(-1 / ((30 - 27 * speed) / 1000 * SAMPLE_RATE));
    const release = Math.exp(-1 / ((320 - 250 * speed) / 1000 * SAMPLE_RATE));
    let envelope = 0;
    let maximumErrorDb = 0;
    let squaredErrorDb = 0;
    let compared = 0;
    for (let index = 0; index < input.length; index += 1) {
      const peak = Math.abs(input[index]);
      const coefficient = peak > envelope ? attack : release;
      envelope = coefficient * envelope + (1 - coefficient) * peak;
      if (peak < 1e-6) continue;
      const referenceDb = calculateUpwardBoostDb(20 * Math.log10(Math.max(envelope, 1e-8)), -24, 4, 12);
      const errorDb = Math.abs(20 * Math.log10(output[index] / input[index]) - referenceDb);
      maximumErrorDb = Math.max(maximumErrorDb, errorDb);
      squaredErrorDb += errorDb ** 2;
      compared += 1;
    }
    expect(maximumErrorDb).toBeLessThan(1.25);
    expect(Math.sqrt(squaredErrorDb / compared)).toBeLessThan(0.02);
  });
});
