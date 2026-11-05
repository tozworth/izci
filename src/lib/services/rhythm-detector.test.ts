import { describe, expect, it } from 'vitest';
import {
  HAT_VOICE,
  KICK_VOICE,
  RHYTHM_FFT_SIZE,
  RhythmDetector,
  SNARE_VOICE,
  type RhythmHit
} from './rhythm-detector';
import { AnalyserEmulator, createRhythmSignal, scoreHits, type RhythmSignal } from './rhythm-test-signal';

const TOLERANCE_SECONDS = 0.06;

interface RunOptions {
  fps?: number;
  /** Samples per audio-thread burst. `latencyHint: 'playback'` renders in chunks around this long. */
  burstSamples?: number;
  sensitivity?: number;
}

function runDetector(signal: RhythmSignal, options: RunOptions = {}): { hits: RhythmHit[]; detector: RhythmDetector } {
  const { fps = 60, burstSamples = 960, sensitivity = 1 } = options;
  const analyser = new AnalyserEmulator(RHYTHM_FFT_SIZE);
  const spectrum = new Float32Array(RHYTHM_FFT_SIZE / 2);
  const detector = new RhythmDetector(signal.sampleRate);
  const hits: RhythmHit[] = [];
  const frames = Math.floor((signal.samples.length / signal.sampleRate) * fps);

  for (let frame = 0; frame < frames; frame += 1) {
    const end = Math.floor(Math.floor((frame / fps) * signal.sampleRate) / burstSamples) * burstSamples;
    analyser.readFloat(signal.samples, end, spectrum);
    detector.process(spectrum, end / signal.sampleRate, sensitivity, hits);
  }

  return { hits, detector };
}

function onsetTimes(hits: RhythmHit[], voice: number): number[] {
  return hits.filter((hit) => hit.onset && hit.voice === voice).map((hit) => hit.time);
}

function score(signal: RhythmSignal, hits: RhythmHit[]) {
  return {
    kick: scoreHits(onsetTimes(hits, KICK_VOICE), signal.truth.kick, TOLERANCE_SECONDS),
    snare: scoreHits(onsetTimes(hits, SNARE_VOICE), signal.truth.snare, TOLERANCE_SECONDS),
    hat: scoreHits(onsetTimes(hits, HAT_VOICE), signal.truth.hat, TOLERANCE_SECONDS)
  };
}

/** Share of onsets that are not near any real drum hit, i.e. reactions that look random on screen. */
function strayShare(signal: RhythmSignal, hits: RhythmHit[]): number {
  const drums = [...signal.truth.kick, ...signal.truth.snare, ...signal.truth.hat];
  const onsets = hits.filter((hit) => hit.onset);
  const strays = onsets.filter((hit) => !drums.some((time) => Math.abs(time - hit.time) <= TOLERANCE_SECONDS));

  return strays.length / Math.max(onsets.length, 1);
}

describe('RhythmDetector', () => {
  it('finds kicks, snares and hi-hats over a sustained mix', () => {
    const signal = createRhythmSignal({ seconds: 24, drive: 1 });
    const { hits } = runDetector(signal);
    const result = score(signal, hits);

    expect(result.kick.recall).toBeGreaterThan(0.95);
    expect(result.snare.recall).toBeGreaterThan(0.95);
    expect(result.hat.recall).toBeGreaterThan(0.95);
    expect(result.hat.precision).toBeGreaterThan(0.95);
    expect(strayShare(signal, hits)).toBeLessThan(0.03);
  });

  it.each([3, 6])('keeps finding drums in a limited master (drive %d)', (drive) => {
    const signal = createRhythmSignal({ seconds: 24, drive });
    const { hits } = runDetector(signal);
    const result = score(signal, hits);

    expect(result.kick.recall).toBeGreaterThan(0.9);
    expect(result.snare.recall).toBeGreaterThan(0.9);
    expect(result.hat.recall).toBeGreaterThan(0.9);
    expect(strayShare(signal, hits)).toBeLessThan(0.05);
  });

  it('does not settle into a baseline and stop reacting on long tracks', () => {
    const signal = createRhythmSignal({ seconds: 90, drive: 4 });
    const { hits } = runDetector(signal);
    const late = (times: number[]) => times.filter((time) => time > 60);
    const lateScore = (voice: number, truth: number[]) =>
      scoreHits(late(onsetTimes(hits, voice)), late(truth), TOLERANCE_SECONDS);

    expect(lateScore(KICK_VOICE, signal.truth.kick).recall).toBeGreaterThan(0.9);
    expect(lateScore(SNARE_VOICE, signal.truth.snare).recall).toBeGreaterThan(0.9);
    expect(lateScore(HAT_VOICE, signal.truth.hat).recall).toBeGreaterThan(0.9);
  }, 60_000);

  it('reacts the same to a track 30 dB quieter', () => {
    const loud = createRhythmSignal({ seconds: 16 });
    const quiet = createRhythmSignal({ seconds: 16, outputGain: 10 ** (-30 / 20) });
    const loudResult = score(loud, runDetector(loud).hits);
    const quietResult = score(quiet, runDetector(quiet).hits);

    expect(quietResult.kick.recall).toBeCloseTo(loudResult.kick.recall, 1);
    expect(quietResult.snare.recall).toBeCloseTo(loudResult.snare.recall, 1);
    expect(quietResult.hat.recall).toBeCloseTo(loudResult.hat.recall, 1);
  });

  it('recovers when a track gets much quieter partway through', () => {
    const signal = createRhythmSignal({ seconds: 32, drive: 3 });

    for (let index = Math.floor(signal.samples.length / 2); index < signal.samples.length; index += 1) {
      signal.samples[index] *= 10 ** (-20 / 20);
    }

    const { hits } = runDetector(signal);
    const late = (times: number[]) => times.filter((time) => time > 22);

    expect(scoreHits(late(onsetTimes(hits, KICK_VOICE)), late(signal.truth.kick), TOLERANCE_SECONDS).recall).toBeGreaterThan(0.9);
    expect(scoreHits(late(onsetTimes(hits, HAT_VOICE)), late(signal.truth.hat), TOLERANCE_SECONDS).recall).toBeGreaterThan(0.85);
  });

  it.each([
    { fps: 30, burstSamples: 128 },
    { fps: 60, burstSamples: 128 },
    { fps: 144, burstSamples: 128 },
    { fps: 240, burstSamples: 960 }
  ])('is stable at $fps fps with $burstSamples-sample audio bursts', (options) => {
    const signal = createRhythmSignal({ seconds: 16, drive: 3 });
    const result = score(signal, runDetector(signal, options).hits);

    expect(result.kick.recall).toBeGreaterThan(0.85);
    expect(result.snare.recall).toBeGreaterThan(0.85);
    expect(result.hat.recall).toBeGreaterThan(0.9);
  });

  it('reports hits promptly', () => {
    const signal = createRhythmSignal({ seconds: 16, drive: 3 });
    const kicks = onsetTimes(runDetector(signal).hits, KICK_VOICE);
    const delays = signal.truth.kick.flatMap((time) => {
      const detected = kicks.find((candidate) => candidate >= time && candidate - time < TOLERANCE_SECONDS);
      return detected === undefined ? [] : [detected - time];
    });

    expect(delays.reduce((total, delay) => total + delay, 0) / delays.length).toBeLessThan(0.035);
  });

  it('stays mostly quiet over sustained music with no drums', () => {
    const signal = createRhythmSignal({ seconds: 30, drums: false, drive: 3 });
    const onsets = runDetector(signal).hits.filter((hit) => hit.onset);

    // Bass notes on chord changes may register, but this must not look like a beat.
    expect(onsets.length / 30).toBeLessThan(1.5);
  });

  it('never fires on silence and reports no presence', () => {
    const silence: RhythmSignal = {
      samples: new Float32Array(48_000 * 3),
      sampleRate: 48_000,
      truth: { kick: [], snare: [], hat: [] }
    };
    const { hits, detector } = runDetector(silence);

    expect(hits).toEqual([]);
    expect(detector.presence).toBe(0);
  });

  it('lets presence fall when the music stops', () => {
    const signal = createRhythmSignal({ seconds: 6, drive: 2 });
    signal.samples.fill(0, signal.sampleRate * 4);
    const analyser = new AnalyserEmulator(RHYTHM_FFT_SIZE);
    const spectrum = new Float32Array(RHYTHM_FFT_SIZE / 2);
    const detector = new RhythmDetector(signal.sampleRate);
    const hits: RhythmHit[] = [];
    let presenceWhilePlaying = 0;

    for (let frame = 0; frame < 6 * 60; frame += 1) {
      const end = Math.floor((frame / 60) * signal.sampleRate);
      analyser.readFloat(signal.samples, end, spectrum);
      detector.process(spectrum, end / signal.sampleRate, 1, hits);

      if (frame === 3.5 * 60) {
        presenceWhilePlaying = detector.presence;
      }
    }

    expect(presenceWhilePlaying).toBeGreaterThan(0.5);
    expect(detector.presence).toBeLessThan(0.01);
  });

  it('catches weaker hits as sensitivity rises', () => {
    const signal = createRhythmSignal({ seconds: 16, drive: 3 });
    const count = (sensitivity: number) => runDetector(signal, { sensitivity }).hits.filter((hit) => hit.onset).length;

    expect(count(2)).toBeGreaterThan(count(1));
    expect(count(1)).toBeGreaterThan(count(0.4));
  });

  it('ignores repeated audio clock values and does not treat a long gap as a transient', () => {
    const signal = createRhythmSignal({ seconds: 4, drive: 2 });
    const analyser = new AnalyserEmulator(RHYTHM_FFT_SIZE);
    const spectrum = new Float32Array(RHYTHM_FFT_SIZE / 2);
    const detector = new RhythmDetector(signal.sampleRate);
    const hits: RhythmHit[] = [];

    analyser.readFloat(signal.samples, 48_000, spectrum);
    detector.process(spectrum, 1, 1, hits);
    hits.length = 0;
    detector.process(spectrum, 1, 1, hits);
    expect(hits).toEqual([]);

    // Resuming mid-hit after the analyser went unread must not fire from the stale reference.
    const kickEnd = Math.floor((signal.truth.kick[4] + 0.01) * signal.sampleRate);
    analyser.readFloat(signal.samples, kickEnd, spectrum);
    detector.process(spectrum, kickEnd / signal.sampleRate, 1, hits);
    expect(hits).toEqual([]);
  });
});
