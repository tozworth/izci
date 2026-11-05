/**
 * Test support: a deterministic drum-and-mix synthesizer with known hit times, and an emulation of
 * the AnalyserNode frequency pipeline from the Web Audio specification.
 */

export interface RhythmGroundTruth {
  kick: number[];
  snare: number[];
  hat: number[];
}

export interface RhythmSignal {
  samples: Float32Array;
  sampleRate: number;
  truth: RhythmGroundTruth;
}

export interface RhythmSignalOptions {
  seconds: number;
  sampleRate?: number;
  bpm?: number;
  /** Hi-hat hits per beat. */
  hatsPerBeat?: number;
  /** 'four-on-floor' stacks a kick under every snare; 'backbeat' alternates them. */
  pattern?: 'four-on-floor' | 'backbeat';
  drums?: boolean;
  /** Sustained chords, bass and noise under the drums. */
  bed?: boolean;
  /** Linear gain before the master limiter. Above roughly 2 this behaves like a loud modern master. */
  drive?: number;
  /** Linear gain after the limiter. */
  outputGain?: number;
  seed?: number;
}

function createRandom(seed: number): () => number {
  let state = seed >>> 0 || 1;

  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0xffffffff;
  };
}

function addKick(target: Float64Array, start: number, sampleRate: number, gain: number): void {
  const length = Math.floor(sampleRate * 0.28);
  let phase = 0;

  for (let index = 0; index < length && start + index < target.length; index += 1) {
    const t = index / sampleRate;
    const frequency = 48 + 130 * Math.exp(-t / 0.028);
    phase += (2 * Math.PI * frequency) / sampleRate;
    const click = t < 0.003 ? 0.25 * (1 - t / 0.003) : 0;
    target[start + index] += gain * (Math.sin(phase) * Math.exp(-t / 0.09) + click);
  }
}

function addSnare(target: Float64Array, start: number, sampleRate: number, gain: number, random: () => number): void {
  const length = Math.floor(sampleRate * 0.25);
  let previous = 0;

  for (let index = 0; index < length && start + index < target.length; index += 1) {
    const t = index / sampleRate;
    const noise = random() * 2 - 1;
    const bright = noise - previous * 0.6;
    previous = noise;
    target[start + index] += gain * (
      0.55 * Math.sin(2 * Math.PI * 195 * t) * Math.exp(-t / 0.05) +
      0.6 * bright * Math.exp(-t / 0.075)
    );
  }
}

function addHat(target: Float64Array, start: number, sampleRate: number, gain: number, random: () => number): void {
  const length = Math.floor(sampleRate * 0.07);
  let previous = 0;
  let previousDifference = 0;

  for (let index = 0; index < length && start + index < target.length; index += 1) {
    const t = index / sampleRate;
    const noise = random() * 2 - 1;
    const difference = noise - previous;
    const bright = difference - previousDifference;
    previous = noise;
    previousDifference = difference;
    target[start + index] += gain * bright * Math.exp(-t / 0.018);
  }
}

function addBed(target: Float64Array, sampleRate: number, bpm: number, random: () => number): void {
  const barSeconds = (60 / bpm) * 4;
  const chords = [
    [110, 164.81, 220, 277.18],
    [98, 146.83, 196, 246.94],
    [87.31, 130.81, 174.61, 220],
    [82.41, 123.47, 164.81, 207.65]
  ];
  let lowNoise = 0;

  for (let index = 0; index < target.length; index += 1) {
    const t = index / sampleRate;
    const bar = Math.floor(t / barSeconds);
    const chord = chords[bar % chords.length];
    // Phase modulation for a constant ±0.4% vibrato, however long the signal runs.
    const vibratoPhase = (0.004 / 5.5) * Math.sin(2 * Math.PI * 5.5 * t);
    let pad = 0;

    for (const root of chord) {
      for (let harmonic = 1; harmonic <= 6; harmonic += 1) {
        const frequency = root * harmonic;
        pad += Math.sin(2 * Math.PI * frequency * t + frequency * vibratoPhase) / harmonic;
      }
    }

    const bass = Math.sin(2 * Math.PI * (chord[0] / 2) * t);
    const noise = random() * 2 - 1;
    lowNoise += (noise - lowNoise) * 0.35;
    target[index] += 0.022 * pad + 0.16 * bass + 0.018 * lowNoise + 0.004 * noise;
  }
}

export function createRhythmSignal(options: RhythmSignalOptions): RhythmSignal {
  const sampleRate = options.sampleRate ?? 48_000;
  const bpm = options.bpm ?? 128;
  const hatsPerBeat = options.hatsPerBeat ?? 2;
  const pattern = options.pattern ?? 'backbeat';
  const drive = options.drive ?? 1;
  const outputGain = options.outputGain ?? 1;
  const random = createRandom(options.seed ?? 12_345);
  const mix = new Float64Array(Math.floor(options.seconds * sampleRate));
  const truth: RhythmGroundTruth = { kick: [], snare: [], hat: [] };
  const beatSeconds = 60 / bpm;

  if (options.bed !== false) {
    addBed(mix, sampleRate, bpm, random);
  }

  if (options.drums !== false) {
    for (let beat = 0; beat * beatSeconds < options.seconds - 0.3; beat += 1) {
      const time = beat * beatSeconds;
      const start = Math.floor(time * sampleRate);
      const isBackbeat = beat % 2 === 1;

      if (pattern === 'four-on-floor' || !isBackbeat) {
        addKick(mix, start, sampleRate, 0.75);
        truth.kick.push(time);
      }

      if (isBackbeat) {
        addSnare(mix, start, sampleRate, 0.42, random);
        truth.snare.push(time);
      }

      for (let hat = 0; hat < hatsPerBeat; hat += 1) {
        const hatTime = time + (hat * beatSeconds) / hatsPerBeat;
        // Accents vary so detection cannot lean on every hit being identical.
        addHat(mix, Math.floor(hatTime * sampleRate), sampleRate, 0.05 + 0.05 * random(), random);
        truth.hat.push(hatTime);
      }
    }
  }

  const samples = new Float32Array(mix.length);

  for (let index = 0; index < mix.length; index += 1) {
    samples[index] = Math.tanh(mix[index] * drive) * outputGain;
  }

  return { samples, sampleRate, truth };
}

function blackmanWindow(size: number): Float64Array {
  const window = new Float64Array(size);

  for (let index = 0; index < size; index += 1) {
    const phase = (2 * Math.PI * index) / size;
    window[index] = 0.42 - 0.5 * Math.cos(phase) + 0.08 * Math.cos(2 * phase);
  }

  return window;
}

function fftInPlace(real: Float64Array, imaginary: Float64Array): void {
  const size = real.length;

  for (let index = 1, reversed = 0; index < size; index += 1) {
    let bit = size >> 1;

    for (; reversed & bit; bit >>= 1) {
      reversed ^= bit;
    }

    reversed ^= bit;

    if (index < reversed) {
      [real[index], real[reversed]] = [real[reversed], real[index]];
      [imaginary[index], imaginary[reversed]] = [imaginary[reversed], imaginary[index]];
    }
  }

  for (let length = 2; length <= size; length <<= 1) {
    const angle = (-2 * Math.PI) / length;

    for (let start = 0; start < size; start += length) {
      for (let offset = 0; offset < length / 2; offset += 1) {
        const cos = Math.cos(angle * offset);
        const sin = Math.sin(angle * offset);
        const even = start + offset;
        const odd = even + length / 2;
        const oddReal = real[odd] * cos - imaginary[odd] * sin;
        const oddImaginary = real[odd] * sin + imaginary[odd] * cos;
        real[odd] = real[even] - oddReal;
        imaginary[odd] = imaginary[even] - oddImaginary;
        real[even] += oddReal;
        imaginary[even] += oddImaginary;
      }
    }
  }
}

/** The spec's Blackman-window FFT, reporting what `getFloatFrequencyData` reports for a given write head. */
export class AnalyserEmulator {
  private readonly window: Float64Array;
  private readonly real: Float64Array;
  private readonly imaginary: Float64Array;
  private readonly smoothed: Float64Array;

  constructor(private readonly fftSize: number, private readonly smoothingTimeConstant = 0) {
    this.window = blackmanWindow(fftSize);
    this.real = new Float64Array(fftSize);
    this.imaginary = new Float64Array(fftSize);
    this.smoothed = new Float64Array(fftSize / 2);
  }

  /** Fills `output` with decibels for the `fftSize` samples ending at `endSample`. */
  readFloat(samples: Float32Array, endSample: number, output: Float32Array): void {
    this.analyse(samples, endSample);

    for (let bin = 0; bin < output.length; bin += 1) {
      output[bin] = 20 * Math.log10(this.smoothed[bin]);
    }
  }

  /** Fills `output` the way `getByteFrequencyData` does, including clamping to the decibel range. */
  readByte(samples: Float32Array, endSample: number, output: Uint8Array, minDb: number, maxDb: number): void {
    this.analyse(samples, endSample);

    for (let bin = 0; bin < output.length; bin += 1) {
      const db = 20 * Math.log10(this.smoothed[bin]);
      output[bin] = Math.max(0, Math.min(255, Math.floor((255 / (maxDb - minDb)) * (db - minDb))));
    }
  }

  private analyse(samples: Float32Array, endSample: number): void {
    const { fftSize, real, imaginary, window } = this;

    for (let index = 0; index < fftSize; index += 1) {
      const sample = samples[endSample - fftSize + index] ?? 0;
      real[index] = sample * window[index];
      imaginary[index] = 0;
    }

    fftInPlace(real, imaginary);

    for (let bin = 0; bin < this.smoothed.length; bin += 1) {
      const magnitude = Math.hypot(real[bin], imaginary[bin]) / fftSize;
      this.smoothed[bin] = this.smoothingTimeConstant * this.smoothed[bin] + (1 - this.smoothingTimeConstant) * magnitude;
    }
  }
}

export interface HitScore {
  precision: number;
  recall: number;
  matched: number;
  detected: number;
  expected: number;
}

/** Greedy one-to-one matching of detections to expected times; unmatched detections count against precision. */
export function scoreHits(detected: number[], expected: number[], toleranceSeconds: number): HitScore {
  const used = new Array<boolean>(expected.length).fill(false);
  let matched = 0;

  for (const time of detected) {
    let best = -1;
    let bestDistance = toleranceSeconds;

    for (let index = 0; index < expected.length; index += 1) {
      const distance = Math.abs(expected[index] - time);

      if (!used[index] && distance <= bestDistance) {
        best = index;
        bestDistance = distance;
      }
    }

    if (best >= 0) {
      used[best] = true;
      matched += 1;
    }
  }

  return {
    precision: detected.length ? matched / detected.length : 1,
    recall: expected.length ? matched / expected.length : 1,
    matched,
    detected: detected.length,
    expected: expected.length
  };
}
