/**
 * Percussive onset detection over unsmoothed AnalyserNode spectra.
 *
 * Each voice measures how far a few log-spaced sub-bands rose above their own very recent past.
 * Working on decibel rises keeps detection independent of track loudness, and comparing against a
 * time-based reference keeps it independent of how often the caller happens to sample. Thresholds
 * adapt to each voice's recent flux, so they follow the music instead of settling on a level that
 * the track can no longer exceed.
 */

export const RHYTHM_FFT_SIZE = 2048;

export const RHYTHM_VOICE_COUNT = 3;
export const KICK_VOICE = 0;
export const SNARE_VOICE = 1;
export const HAT_VOICE = 2;

export interface RhythmHit {
  voice: number;
  /** 0-1 accent relative to this voice's recent hits. */
  strength: number;
  /** False when this only raises the strength of the voice's latest hit as its transient peaks. */
  onset: boolean;
  /** The clock value passed to `process` for the frame that produced this hit. */
  time: number;
}

interface VoiceDefinition {
  subbandsHz: ReadonlyArray<readonly [number, number]>;
  attackSeconds: number;
  releaseDbPerSecond: number;
  refractorySeconds: number;
  /** How far above the mean a hit must rise, as a share of this voice's recent peak. */
  contrastRatio: number;
  /** Minimum rise above the mean. Narrow bands hold few bins and ripple more, so they need more. */
  minContrastDb: number;
}

const VOICES: readonly VoiceDefinition[] = [
  {
    subbandsHz: [[35, 70], [70, 110], [110, 160]],
    attackSeconds: 0.04,
    releaseDbPerSecond: 50,
    refractorySeconds: 0.11,
    contrastRatio: 0.4,
    minContrastDb: 3
  },
  {
    // Snare body and crack; the gap between them is where vocals and chords carry most of their energy.
    subbandsHz: [[180, 280], [280, 420], [1200, 1800], [1800, 2700], [2700, 4000], [4000, 5500]],
    attackSeconds: 0.03,
    releaseDbPerSecond: 60,
    refractorySeconds: 0.1,
    contrastRatio: 0.5,
    minContrastDb: 4
  },
  {
    subbandsHz: [[6500, 8000], [8000, 10000], [10000, 12500], [12500, 16000]],
    attackSeconds: 0.02,
    releaseDbPerSecond: 220,
    refractorySeconds: 0.06,
    contrastRatio: 0.3,
    minContrastDb: 1.5
  }
];

const SILENCE_DB = -120;
/** Anything this far below the track's recent loudest sub-band is dither or codec noise, not a hit. */
const NOISE_FLOOR_RANGE_DB = 70;
const PRESENCE_RANGE_DB = 30;
const MAX_SUBBAND_FLUX_DB = 18;
const REARM_RATIO = 0.5;
const COMPETITION_SECONDS = 0.06;
/**
 * Kick clicks are broadband and snare bodies leak into the kick band, so each drum also moves the
 * other's flux. When both cross together, each must reach this share of its own recent peak.
 */
const COMPETITION_RATIO = 0.85;
const MAX_FRAME_GAP_SECONDS = 0.25;
const MEAN_SECONDS = 1.5;
const PEAK_ATTACK_SECONDS = 0.03;
const PEAK_RELEASE_SECONDS = 4.5;
const CEILING_RELEASE_SECONDS = 8;
const PRESENCE_ATTACK_SECONDS = 0.05;
const PRESENCE_RELEASE_SECONDS = 0.35;

interface BinRange {
  start: number;
  end: number;
}

interface VoiceState {
  subbandOffset: number;
  subbandCount: number;
  attackSeconds: number;
  releaseDbPerSecond: number;
  refractorySeconds: number;
  contrastRatio: number;
  minContrastDb: number;
  mean: number;
  peak: number;
  armed: boolean;
  lastHitAt: number;
  lastStrength: number;
}

function smoothingAlpha(deltaSeconds: number, timeConstantSeconds: number): number {
  return 1 - Math.exp(-deltaSeconds / timeConstantSeconds);
}

export class RhythmDetector {
  /** 0-1 loudness relative to the track's own recent ceiling; 0 when nothing is playing. */
  presence = 0;

  private readonly bins: BinRange[] = [];
  private readonly voices: VoiceState[] = [];
  private readonly levels: Float64Array;
  private readonly references: Float64Array;
  private readonly fluxes = new Float64Array(RHYTHM_VOICE_COUNT);
  private ceiling = SILENCE_DB;
  private lastTime = Number.NEGATIVE_INFINITY;

  constructor(sampleRate: number, fftSize = RHYTHM_FFT_SIZE) {
    const binHz = sampleRate / fftSize;
    const binCount = fftSize / 2;

    for (const definition of VOICES) {
      const subbandOffset = this.bins.length;

      for (const [lowHz, highHz] of definition.subbandsHz) {
        const start = Math.max(1, Math.round(lowHz / binHz));
        const end = Math.min(binCount, Math.max(start + 1, Math.round(highHz / binHz)));

        if (start < binCount) {
          this.bins.push({ start, end });
        }
      }

      this.voices.push({
        subbandOffset,
        subbandCount: this.bins.length - subbandOffset,
        attackSeconds: definition.attackSeconds,
        releaseDbPerSecond: definition.releaseDbPerSecond,
        refractorySeconds: definition.refractorySeconds,
        contrastRatio: definition.contrastRatio,
        minContrastDb: definition.minContrastDb,
        mean: 0,
        peak: 0,
        armed: true,
        lastHitAt: Number.NEGATIVE_INFINITY,
        lastStrength: 0
      });
    }

    this.levels = new Float64Array(this.bins.length);
    this.references = new Float64Array(this.bins.length).fill(SILENCE_DB);
  }

  reset(): void {
    this.references.fill(SILENCE_DB);
    this.ceiling = SILENCE_DB;
    this.lastTime = Number.NEGATIVE_INFINITY;
    this.presence = 0;

    for (const voice of this.voices) {
      voice.mean = 0;
      voice.peak = 0;
      voice.armed = true;
      voice.lastHitAt = Number.NEGATIVE_INFINITY;
      voice.lastStrength = 0;
    }
  }

  /**
   * Analyses one spectrum from `getFloatFrequencyData`. `time` must come from the audio clock and
   * frames that repeat the previous clock value are ignored, because the audio thread renders in
   * bursts that can be longer than a display frame.
   */
  process(spectrumDb: Float32Array, time: number, sensitivity: number, hits: RhythmHit[]): void {
    const deltaSeconds = time - this.lastTime;

    if (deltaSeconds <= 0) {
      return;
    }

    const resumed = deltaSeconds > MAX_FRAME_GAP_SECONDS && this.lastTime !== Number.NEGATIVE_INFINITY;
    const isFirstFrame = this.lastTime === Number.NEGATIVE_INFINITY;
    this.lastTime = time;

    const loudest = this.measureLevels(spectrumDb);

    if (resumed) {
      // The analyser was not being read, so a jump from the old reference says nothing about the music.
      this.references.set(this.levels);
      return;
    }

    const frameSeconds = isFirstFrame ? 1 / 60 : deltaSeconds;
    this.updateLoudness(loudest, frameSeconds);

    const floor = Math.max(SILENCE_DB, this.ceiling - NOISE_FLOOR_RANGE_DB);

    for (let voiceIndex = 0; voiceIndex < this.voices.length; voiceIndex += 1) {
      this.fluxes[voiceIndex] = this.measureFlux(this.voices[voiceIndex], floor, frameSeconds);
    }

    for (let voiceIndex = 0; voiceIndex < this.voices.length; voiceIndex += 1) {
      this.updateVoice(voiceIndex, time, frameSeconds, sensitivity, hits);
    }
  }

  private measureLevels(spectrumDb: Float32Array): number {
    let loudest = SILENCE_DB;

    for (let index = 0; index < this.bins.length; index += 1) {
      const { start, end } = this.bins[index];
      let power = 0;

      for (let bin = start; bin < end; bin += 1) {
        power += Math.pow(10, spectrumDb[bin] / 10);
      }

      const level = power > 0 ? 10 * Math.log10(power / (end - start)) : SILENCE_DB;
      this.levels[index] = level;
      loudest = Math.max(loudest, level);
    }

    return loudest;
  }

  private updateLoudness(loudest: number, frameSeconds: number): void {
    this.ceiling =
      loudest >= this.ceiling
        ? loudest
        : this.ceiling + (Math.max(loudest, SILENCE_DB) - this.ceiling) * smoothingAlpha(frameSeconds, CEILING_RELEASE_SECONDS);

    const target =
      loudest <= SILENCE_DB ? 0 : Math.min(1, Math.max(0, 1 - (this.ceiling - loudest) / PRESENCE_RANGE_DB));
    const timeConstant = target > this.presence ? PRESENCE_ATTACK_SECONDS : PRESENCE_RELEASE_SECONDS;
    this.presence += (target - this.presence) * smoothingAlpha(frameSeconds, timeConstant);
  }

  private measureFlux(voice: VoiceState, floor: number, frameSeconds: number): number {
    if (voice.subbandCount === 0) {
      return 0;
    }

    const attack = smoothingAlpha(frameSeconds, voice.attackSeconds);
    const release = voice.releaseDbPerSecond * frameSeconds;
    let total = 0;

    for (let index = voice.subbandOffset; index < voice.subbandOffset + voice.subbandCount; index += 1) {
      const level = Math.max(this.levels[index], floor);
      const reference = Math.max(this.references[index], floor);

      // The reference holds its peak and releases slowly. Partials beating against each other cut
      // deep notches, and in decibels the climb back out of a notch would otherwise look like a hit.
      total += Math.min(MAX_SUBBAND_FLUX_DB, Math.max(0, level - reference));
      this.references[index] =
        level > reference ? reference + (level - reference) * attack : Math.max(level, reference - release);
    }

    return total / voice.subbandCount;
  }

  private updateVoice(
    voiceIndex: number,
    time: number,
    frameSeconds: number,
    sensitivity: number,
    hits: RhythmHit[]
  ): void {
    const voice = this.voices[voiceIndex];
    const flux = this.fluxes[voiceIndex];
    const range = voice.peak - voice.mean;
    const contrast = Math.max(voice.minContrastDb, voice.contrastRatio * range) / sensitivity;
    const threshold = voice.mean + contrast;
    const strength = Math.min(1, Math.max(0, (flux - voice.mean) / Math.max(range, contrast)));

    if (voice.armed && flux > threshold && time - voice.lastHitAt >= voice.refractorySeconds) {
      const required = this.isCompeting(voiceIndex, time, sensitivity)
        ? voice.mean + (COMPETITION_RATIO * range) / sensitivity
        : threshold;

      if (flux > required) {
        voice.armed = false;
        voice.lastHitAt = time;
        voice.lastStrength = strength;
        hits.push({ voice: voiceIndex, strength, onset: true, time });
      }
    } else if (!voice.armed) {
      if (strength > voice.lastStrength) {
        voice.lastStrength = strength;
        hits.push({ voice: voiceIndex, strength, onset: false, time });
      }

      if (flux < voice.mean + contrast * REARM_RATIO) {
        voice.armed = true;
      }
    }

    voice.peak =
      flux > voice.peak
        ? voice.peak + (flux - voice.peak) * smoothingAlpha(frameSeconds, PEAK_ATTACK_SECONDS)
        : voice.peak + (voice.mean - voice.peak) * smoothingAlpha(frameSeconds, PEAK_RELEASE_SECONDS);
    // Hits are clipped out of the mean so dense hi-hats cannot raise the threshold above themselves.
    voice.mean += (Math.min(flux, threshold) - voice.mean) * smoothingAlpha(frameSeconds, MEAN_SECONDS);
  }

  /** True when the other drum voice just hit or is crossing its own threshold in this same frame. */
  private isCompeting(voiceIndex: number, time: number, sensitivity: number): boolean {
    if (voiceIndex !== KICK_VOICE && voiceIndex !== SNARE_VOICE) {
      return false;
    }

    const otherIndex = voiceIndex === KICK_VOICE ? SNARE_VOICE : KICK_VOICE;
    const other = this.voices[otherIndex];
    const otherContrast = Math.max(other.minContrastDb, other.contrastRatio * (other.peak - other.mean)) / sensitivity;

    return time - other.lastHitAt < COMPETITION_SECONDS || this.fluxes[otherIndex] > other.mean + otherContrast;
  }
}
