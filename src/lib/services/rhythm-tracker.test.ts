import { describe, expect, it } from 'vitest';
import { KICK_VOICE, RHYTHM_FFT_SIZE, RHYTHM_VOICE_COUNT } from './rhythm-detector';
import { AnalyserEmulator, createRhythmSignal, type RhythmSignal } from './rhythm-test-signal';
import { RhythmTracker } from './rhythm-tracker';

function createAnalyser(signal: RhythmSignal, latency = { baseLatency: 0, outputLatency: 0 }) {
  const emulator = new AnalyserEmulator(RHYTHM_FFT_SIZE);
  const context = { currentTime: 0, sampleRate: signal.sampleRate, ...latency };
  let reads = 0;

  return {
    fftSize: RHYTHM_FFT_SIZE,
    context,
    get reads() {
      return reads;
    },
    getFloatFrequencyData(output: Float32Array<ArrayBuffer>) {
      reads += 1;
      emulator.readFloat(signal.samples, Math.floor(context.currentTime * signal.sampleRate), output);
    }
  };
}

/** Steps the tracker at 60 fps and returns when each kick onset is released, in audio time. */
function collectKickOnsets(tracker: RhythmTracker, analyser: ReturnType<typeof createAnalyser>, seconds: number, offsetMs = 0): number[] {
  const released: number[] = [];

  for (let frame = 1; frame < seconds * 60; frame += 1) {
    analyser.context.currentTime = frame / 60;

    if (tracker.sample((frame / 60) * 1000, 1, offsetMs).onsets[KICK_VOICE] > 0) {
      released.push(analyser.context.currentTime);
    }
  }

  return released;
}

describe('RhythmTracker', () => {
  it('reports hits that decay between onsets instead of holding a level', () => {
    const signal = createRhythmSignal({ seconds: 8, drive: 3 });
    const analyser = createAnalyser(signal);
    const tracker = new RhythmTracker();
    const kickLevels: number[] = [];

    tracker.setAnalyser(analyser);

    for (let frame = 1; frame < 8 * 60; frame += 1) {
      analyser.context.currentTime = frame / 60;
      kickLevels.push(tracker.sample((frame / 60) * 1000, 1, 0).envelopes[KICK_VOICE]);
    }

    const settled = kickLevels.slice(120);

    expect(Math.max(...settled)).toBeGreaterThan(0.6);
    expect(Math.min(...settled)).toBeLessThan(0.05);
  });

  it('holds hits back by the output latency so they land with what is audible', () => {
    const signal = createRhythmSignal({ seconds: 6, drive: 3 });
    const measure = (latency: { baseLatency: number; outputLatency: number }, offsetMs = 0) => {
      const tracker = new RhythmTracker();
      const analyser = createAnalyser(signal, latency);
      tracker.setAnalyser(analyser);
      return collectKickOnsets(tracker, analyser, 6, offsetMs);
    };
    const baseline = measure({ baseLatency: 0, outputLatency: 0 });
    const delayed = measure({ baseLatency: 0.02, outputLatency: 0.15 });
    const offset = measure({ baseLatency: 0, outputLatency: 0 }, 100);

    expect(baseline.length).toBeGreaterThan(3);
    expect(delayed.length).toBe(baseline.length);
    // 170 ms of output latency minus what detection and presentation already used.
    expect(delayed[2] - baseline[2]).toBeCloseTo(0.14, 1);
    expect(offset[2] - baseline[2]).toBeCloseTo(0.1, 1);
  });

  it('only analyses when the audio clock moved', () => {
    const signal = createRhythmSignal({ seconds: 1 });
    const analyser = createAnalyser(signal);
    const tracker = new RhythmTracker();

    tracker.setAnalyser(analyser);
    analyser.context.currentTime = 0.5;
    tracker.sample(1000, 1, 0);
    tracker.sample(1016, 1, 0);
    tracker.sample(1033, 1, 0);

    expect(analyser.reads).toBe(1);
  });

  it('lets presence fall while the audio clock is stopped', () => {
    const signal = createRhythmSignal({ seconds: 3, drive: 3 });
    const analyser = createAnalyser(signal);
    const tracker = new RhythmTracker();
    let timestamp = 0;

    tracker.setAnalyser(analyser);

    for (let frame = 1; frame < 2 * 60; frame += 1) {
      analyser.context.currentTime = frame / 60;
      timestamp = (frame / 60) * 1000;
      tracker.sample(timestamp, 1, 0);
    }

    expect(tracker.sample(timestamp + 1, 1, 0).presence).toBeGreaterThan(0.3);

    for (let frame = 0; frame < 3 * 60; frame += 1) {
      timestamp += 1000 / 60;
      tracker.sample(timestamp, 1, 0);
    }

    expect(tracker.sample(timestamp + 16, 1, 0).presence).toBeLessThan(0.01);
  });

  it('decays cleanly and reports nothing without an analyser', () => {
    const tracker = new RhythmTracker();
    const frame = tracker.sample(1000, 1, 0);

    expect(Array.from(frame.envelopes)).toEqual(new Array(RHYTHM_VOICE_COUNT).fill(0));
    expect(Array.from(frame.onsets)).toEqual(new Array(RHYTHM_VOICE_COUNT).fill(0));
    expect(frame.presence).toBe(0);
  });
});
