import { RHYTHM_VOICE_COUNT, RhythmDetector, type RhythmHit } from './rhythm-detector';

/** Live drum reaction state for one rendered frame. Transient by nature and never persisted. */
export interface RhythmFrame {
  /** Decaying 0-1 envelopes per voice, indexed by the rhythm-detector voice constants. */
  envelopes: Float64Array;
  /** Strength of an onset released this frame per voice, 0 when there was none. */
  onsets: Float64Array;
  /** 0-1 loudness relative to the track's recent ceiling. */
  presence: number;
}

type RhythmAnalyser = Pick<AnalyserNode, 'fftSize' | 'getFloatFrequencyData'> & {
  readonly context: Pick<BaseAudioContext, 'currentTime' | 'sampleRate'> & {
    readonly baseLatency?: number;
    readonly outputLatency?: number;
  };
};

const ENVELOPE_SECONDS = [0.15, 0.11, 0.06];
const PRESENCE_RELEASE_SECONDS = 0.35;
const MAX_FRAME_SECONDS = 0.1;
const STALLED_AUDIO_SECONDS = 0.25;
/**
 * Hits are reported about 22 ms after they enter the analysis window and take another frame or so
 * to reach the screen, so that much of the output latency has already passed by the time they draw.
 */
const DETECTION_AND_PRESENTATION_SECONDS = 0.03;
const MAX_DELAY_SECONDS = 0.5;

export class RhythmTracker {
  private analyser: RhythmAnalyser | null = null;
  private detector: RhythmDetector | null = null;
  private spectrum = new Float32Array(0);
  private readonly pending: RhythmHit[] = [];
  private readonly frame: RhythmFrame = {
    envelopes: new Float64Array(RHYTHM_VOICE_COUNT),
    onsets: new Float64Array(RHYTHM_VOICE_COUNT),
    presence: 0
  };
  private lastTimestamp = 0;
  private lastAudioTime = -1;
  private lastAudioAdvanceAt = 0;

  setAnalyser(analyser: RhythmAnalyser | null): void {
    if (analyser === this.analyser) {
      return;
    }

    this.analyser = analyser;
    this.detector = analyser ? new RhythmDetector(analyser.context.sampleRate, analyser.fftSize) : null;
    this.spectrum = new Float32Array(analyser ? analyser.fftSize / 2 : 0);
    this.pending.length = 0;
    this.lastAudioTime = -1;
  }

  /** Advances to `timestamp` (milliseconds). The returned frame is reused by the next call. */
  sample(timestamp: number, sensitivity: number, syncOffsetMs: number): RhythmFrame {
    const { frame } = this;
    const elapsed = this.lastTimestamp ? (timestamp - this.lastTimestamp) / 1000 : 0;
    const deltaSeconds = Math.min(MAX_FRAME_SECONDS, Math.max(0, elapsed));
    this.lastTimestamp = timestamp;

    // Hits queued before a long gap (hidden window, another visualizer style) are no longer on time.
    if (elapsed > STALLED_AUDIO_SECONDS) {
      this.pending.length = 0;
    }

    for (let voice = 0; voice < RHYTHM_VOICE_COUNT; voice += 1) {
      frame.envelopes[voice] *= Math.exp(-deltaSeconds / ENVELOPE_SECONDS[voice]);
      frame.onsets[voice] = 0;
    }

    const { analyser, detector } = this;
    let audioAdvancing = false;

    if (analyser && detector) {
      const audioTime = analyser.context.currentTime;

      if (audioTime !== this.lastAudioTime) {
        this.lastAudioTime = audioTime;
        this.lastAudioAdvanceAt = timestamp;
        analyser.getFloatFrequencyData(this.spectrum);
        detector.process(this.spectrum, audioTime, sensitivity, this.pending);
      }

      audioAdvancing = (timestamp - this.lastAudioAdvanceAt) / 1000 < STALLED_AUDIO_SECONDS;
      this.releaseHits(audioTime, this.getDelaySeconds(analyser, syncOffsetMs));
    }

    frame.presence =
      audioAdvancing && detector
        ? detector.presence
        : frame.presence * Math.exp(-deltaSeconds / PRESENCE_RELEASE_SECONDS);

    return frame;
  }

  private getDelaySeconds(analyser: RhythmAnalyser, syncOffsetMs: number): number {
    const { baseLatency = 0, outputLatency = 0 } = analyser.context;
    const delay = baseLatency + outputLatency - DETECTION_AND_PRESENTATION_SECONDS + syncOffsetMs / 1000;

    return Math.min(MAX_DELAY_SECONDS, Math.max(0, delay));
  }

  private releaseHits(audioTime: number, delaySeconds: number): void {
    const { frame, pending } = this;
    let released = 0;

    while (released < pending.length && pending[released].time + delaySeconds <= audioTime) {
      const { voice, strength, onset } = pending[released];
      frame.envelopes[voice] = Math.max(frame.envelopes[voice], strength);

      if (onset) {
        frame.onsets[voice] = Math.max(frame.onsets[voice], strength);
      }

      released += 1;
    }

    if (released > 0) {
      pending.splice(0, released);
    }
  }
}
