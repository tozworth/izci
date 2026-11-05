import type { VisualizerPalette } from '$lib/services/artwork-palette';
import { HAT_VOICE, KICK_VOICE, RHYTHM_VOICE_COUNT, SNARE_VOICE } from '$lib/services/rhythm-detector';
import type { RhythmFrame } from '$lib/services/rhythm-tracker';
import type { VisualizerSettings } from '$lib/types';

const TRIANGLE_SIDE_X = Math.sqrt(3) / 2;
const TRIANGLE_EDGE_FADE_SIZE_FACTOR = 1.4;
const TRIANGLE_SIZE_DAMPENING_START_PX = 160;
const TRIANGLE_SIZE_DAMPENING_EXPONENT = 0.56;
const TRIANGLE_SIZE_REFERENCE_MAX_PX = 340;
const MAX_TRIANGLE_SHADOW_BLUR_PX = 18;
const MIN_DEPTH = 0.72;
const MAX_DEPTH = 1.62;

/**
 * Big triangles belong to the kick, mid-sized ones to the snare and small ones to the hi-hat. These
 * cut the size rolls into roughly equal thirds whatever the configured size range is.
 */
const KICK_MIN_SIZE_ROLL = 0.58;
const SNARE_MIN_SIZE_ROLL = 0.42;
/** Share of a voice's triangles that flash on each of its onsets. */
const ONSET_FLASH_SHARE = [1, 0.55, 0.3];
const FLASH_DECAY_SECONDS = [0.16, 0.12, 0.07];
/** How much a voice's envelope grows its own triangles. */
const POP_AMOUNT = [0.22, 0.1, 0.06];
const SNARE_SNAP_AMOUNT = 0.12;

const IDLE_SPEED = 0.12;
const PRESENCE_SPEED = 0.5;
/** Every triangle surges upward on a hit, the drums more than the cymbals. */
const SURGE_SPEED = [1.6, 0.55, 0.12];
const OWN_VOICE_SPEED = 0.9;

const FLASH_FILL_ALPHA = 0.7;
const FLASH_STROKE_MIN = 0.25;
const FLASH_GLOW_MIN = 0.35;
const BACKGROUND_FLASH_ALPHA = 0.5;
const MAX_BACKGROUND_FLASH_ALPHA = 0.3;

interface TriangleParticle {
  x: number;
  y: number;
  size: number;
  baseSpeed: number;
  depth: number;
  alpha: number;
  voice: number;
  flash: number;
  snapDirection: number;
}

interface TriangleVisualizerMetrics {
  width: number;
  height: number;
  displayScale: number;
}

export class TriangleVisualizerRenderer {
  private particles: TriangleParticle[] = [];
  private particlesNeedSort = false;
  private lastTimestamp = 0;
  private generationSignature = '';
  private backgroundFlashGradient: CanvasGradient | null = null;
  private backgroundFlashSignature = '';
  private referenceHeight = 0;
  private motionReferenceHeight = 0;
  private observedSelector: string | null = null;
  private referenceElement: Element | null = null;
  private referenceObserver: ResizeObserver | null = null;
  private metrics: TriangleVisualizerMetrics = {
    width: 1,
    height: 1,
    displayScale: 1
  };
  private readonly voiceResponses = new Float64Array(RHYTHM_VOICE_COUNT);
  private readonly voiceLevels = new Float64Array(RHYTHM_VOICE_COUNT);
  private readonly flashDecay = new Float64Array(RHYTHM_VOICE_COUNT);

  resetParticles(): void {
    this.particles = [];
    this.particlesNeedSort = true;
  }

  resetFrameTiming(): void {
    this.lastTimestamp = 0;
  }

  syncSizeReference(selector: string | null, metrics: TriangleVisualizerMetrics): void {
    this.metrics = metrics;

    if (
      this.observedSelector === selector &&
      (!selector || this.referenceElement)
    ) {
      return;
    }

    this.referenceObserver?.disconnect();
    this.referenceObserver = null;
    this.observedSelector = selector;
    this.referenceElement = selector ? document.querySelector(selector) : null;

    if (this.referenceElement && typeof ResizeObserver !== 'undefined') {
      this.referenceObserver = new ResizeObserver(() => this.updateReferenceHeight());
      this.referenceObserver.observe(this.referenceElement);
    }

    this.updateReferenceHeight();
  }

  disconnect(): void {
    this.referenceObserver?.disconnect();
    this.referenceObserver = null;
    this.referenceElement = null;
  }

  render(
    context: CanvasRenderingContext2D,
    rhythm: RhythmFrame,
    settings: VisualizerSettings,
    palette: VisualizerPalette,
    timestamp: number,
    metrics: TriangleVisualizerMetrics
  ): void {
    this.metrics = metrics;
    const deltaSeconds = this.getFrameDelta(timestamp);
    const visualTop = metrics.height * (1 - settings.height);
    this.referenceHeight = this.getReferenceHeight();
    this.motionReferenceHeight = this.getMotionReferenceHeight();
    const generationSignature = this.getGenerationSignature(settings);

    if (generationSignature !== this.generationSignature) {
      this.generationSignature = generationSignature;
      this.resetParticles();
    }

    this.ensureParticles(settings);
    this.sortParticlesIfNeeded();
    this.updateVoices(rhythm, settings, deltaSeconds);
    this.triggerFlashes(rhythm);

    const borderWidth = settings.triangleBorderWidth * metrics.displayScale;

    if (borderWidth > 0) {
      context.lineJoin = 'round';
      context.lineWidth = borderWidth;
    }

    const surge =
      this.voiceLevels[KICK_VOICE] * SURGE_SPEED[KICK_VOICE] +
      this.voiceLevels[SNARE_VOICE] * SURGE_SPEED[SNARE_VOICE] +
      this.voiceLevels[HAT_VOICE] * SURGE_SPEED[HAT_VOICE];

    for (const particle of this.particles) {
      const ownLevel = this.voiceLevels[particle.voice];
      const speedMultiplier =
        IDLE_SPEED +
        (rhythm.presence * PRESENCE_SPEED + surge + ownLevel * OWN_VOICE_SPEED) * settings.triangleReactiveSpeed;

      particle.flash *= this.flashDecay[particle.voice];
      particle.y -= particle.baseSpeed * speedMultiplier * deltaSeconds;

      if (
        particle.y + particle.size * 0.5 <
        visualTop - particle.size * TRIANGLE_EDGE_FADE_SIZE_FACTOR
      ) {
        Object.assign(particle, this.createParticle(settings));
        this.particlesNeedSort = true;
        continue;
      }

      this.drawParticle(
        context,
        particle,
        palette,
        settings.transparency,
        rhythm.presence,
        borderWidth,
        this.getVisibilityAlpha(particle, visualTop)
      );
    }

    this.drawBackgroundFlash(
      context,
      settings.height,
      palette,
      settings.transparency,
      rhythm.envelopes[KICK_VOICE] * settings.triangleBackgroundFlash
    );
    this.sortParticlesIfNeeded();
  }

  private updateVoices(rhythm: RhythmFrame, settings: VisualizerSettings, deltaSeconds: number): void {
    this.voiceResponses[KICK_VOICE] = settings.triangleKickResponse;
    this.voiceResponses[SNARE_VOICE] = settings.triangleSnareResponse;
    this.voiceResponses[HAT_VOICE] = settings.triangleHatResponse;

    for (let voice = 0; voice < RHYTHM_VOICE_COUNT; voice += 1) {
      this.voiceLevels[voice] = rhythm.envelopes[voice] * this.voiceResponses[voice];
      this.flashDecay[voice] = Math.exp(-deltaSeconds / FLASH_DECAY_SECONDS[voice]);
    }
  }

  private triggerFlashes(rhythm: RhythmFrame): void {
    if (rhythm.onsets[KICK_VOICE] <= 0 && rhythm.onsets[SNARE_VOICE] <= 0 && rhythm.onsets[HAT_VOICE] <= 0) {
      return;
    }

    for (const particle of this.particles) {
      const onset = rhythm.onsets[particle.voice];

      if (onset > 0 && Math.random() < ONSET_FLASH_SHARE[particle.voice]) {
        particle.flash = Math.max(particle.flash, Math.min(1, onset * this.voiceResponses[particle.voice]));
      }
    }
  }

  private updateReferenceHeight(): void {
    const { height, displayScale } = this.metrics;

    if (!this.observedSelector || !this.referenceElement) {
      this.referenceHeight = this.getDampenedReferenceHeight(height);
      return;
    }

    const referenceRect = this.referenceElement.getBoundingClientRect();
    const referenceHeight = referenceRect.height * displayScale;
    const nextHeight = this.getDampenedReferenceHeight(Math.max(1, Math.round(referenceHeight || height)));

    if (nextHeight !== this.referenceHeight) {
      this.referenceHeight = nextHeight;
      this.generationSignature = '';
      this.particlesNeedSort = true;
    }
  }

  private getReferenceHeight(): number {
    if (!this.observedSelector) {
      return this.metrics.height;
    }

    return this.referenceHeight || this.getDampenedReferenceHeight(this.metrics.height);
  }

  private getMotionReferenceHeight(): number {
    const viewportHeight = typeof window === 'undefined' ? 0 : window.innerHeight * this.metrics.displayScale;

    return Math.max(1, Math.round(Math.max(this.metrics.height, viewportHeight)));
  }

  private getDampenedReferenceHeight(referenceHeight: number): number {
    const scale = Math.max(1, this.metrics.displayScale);
    const referenceHeightPx = referenceHeight / scale;

    if (referenceHeightPx <= TRIANGLE_SIZE_DAMPENING_START_PX) {
      return referenceHeight;
    }

    const dampenedHeightPx =
      TRIANGLE_SIZE_DAMPENING_START_PX *
      Math.pow(referenceHeightPx / TRIANGLE_SIZE_DAMPENING_START_PX, TRIANGLE_SIZE_DAMPENING_EXPONENT);
    const cappedHeightPx = Math.min(dampenedHeightPx, TRIANGLE_SIZE_REFERENCE_MAX_PX);

    return Math.max(1, Math.round(cappedHeightPx * scale));
  }

  private getGenerationSignature(settings: VisualizerSettings): string {
    return [
      settings.height,
      settings.triangleMinSize,
      settings.triangleMaxSize,
      settings.triangleBaseSpeed,
      this.referenceHeight,
      this.motionReferenceHeight
    ].join(':');
  }

  private ensureParticles(settings: VisualizerSettings): void {
    const targetCount = Math.round(settings.triangleCount);

    while (this.particles.length < targetCount) {
      this.particles.push(this.createParticle(settings));
      this.particlesNeedSort = true;
    }

    if (this.particles.length > targetCount) {
      this.particles.length = targetCount;
      this.particlesNeedSort = true;
    }
  }

  private createParticle(settings: VisualizerSettings): TriangleParticle {
    const { width, height } = this.metrics;
    const heightRatio = settings.height;
    const visualTop = height * (1 - heightRatio);
    const visualHeight = Math.max(1, height - visualTop);
    const depthRoll = Math.random();
    const sizeRoll = Math.random();
    const depth = MIN_DEPTH + depthRoll * (MAX_DEPTH - MIN_DEPTH);
    const sizeReferenceHeight = Math.max(1, this.referenceHeight || height);
    const motionReferenceHeight = Math.max(sizeReferenceHeight, this.motionReferenceHeight * heightRatio);
    const minSize = Math.max(8, sizeReferenceHeight * settings.triangleMinSize);
    const maxSize = Math.max(minSize + 4, sizeReferenceHeight * settings.triangleMaxSize);
    const size = (minSize + sizeRoll * (maxSize - minSize)) * depth;
    const xMargin = Math.min(width * 0.12, size * 0.28);

    return {
      x: width <= xMargin * 2 ? width / 2 : randomRange(xMargin, width - xMargin),
      y: randomRange(height + size * 1.15, height + visualHeight * 1.15 + size * 2),
      size,
      baseSpeed:
        randomRange(motionReferenceHeight * 0.08, motionReferenceHeight * 0.3) *
        depth *
        settings.triangleBaseSpeed,
      depth,
      alpha: randomRange(0.48, 0.9),
      voice: pickVoice((depthRoll + sizeRoll) / 2),
      flash: 0,
      snapDirection: Math.random() < 0.5 ? -1 : 1
    };
  }

  private getVisibilityAlpha(particle: TriangleParticle, visualTop: number): number {
    const { height } = this.metrics;
    const size = particle.size;
    const top = particle.y - size;
    const bottom = particle.y + size * 0.5;
    const fadeDistance = Math.max(1, size * TRIANGLE_EDGE_FADE_SIZE_FACTOR);
    const bottomFade = clamp01((height - top) / fadeDistance);
    const topFade = clamp01((bottom - visualTop) / fadeDistance);

    return Math.min(bottomFade, topFade);
  }

  private sortParticlesIfNeeded(): void {
    if (!this.particlesNeedSort) {
      return;
    }

    this.particles.sort((left, right) => left.depth - right.depth);
    this.particlesNeedSort = false;
  }

  private getFrameDelta(timestamp: number): number {
    const deltaSeconds = this.lastTimestamp
      ? Math.min(0.08, Math.max(0.001, (timestamp - this.lastTimestamp) / 1000))
      : 1 / 60;

    this.lastTimestamp = timestamp;
    return deltaSeconds;
  }

  private drawParticle(
    context: CanvasRenderingContext2D,
    particle: TriangleParticle,
    palette: VisualizerPalette,
    baseAlpha: number,
    presence: number,
    borderWidth: number,
    visibilityAlpha: number
  ): void {
    if (visibilityAlpha <= 0) {
      return;
    }

    const level = this.voiceLevels[particle.voice];
    const flash = particle.flash;
    const size = particle.size * (1 + level * POP_AMOUNT[particle.voice]);
    const x =
      particle.voice === SNARE_VOICE
        ? particle.x + particle.snapDirection * level * particle.size * SNARE_SNAP_AMOUNT
        : particle.x;
    const y = particle.y;

    context.beginPath();
    context.moveTo(x, y - size);
    context.lineTo(x + size * TRIANGLE_SIDE_X, y + size * 0.5);
    context.lineTo(x - size * TRIANGLE_SIDE_X, y + size * 0.5);
    context.closePath();
    context.globalAlpha = Math.min(0.94, baseAlpha * visibilityAlpha * particle.alpha * (0.7 + presence * 0.4));
    context.fillStyle = particle.depth > 1.08 ? palette.mid : palette.low;
    context.fill();

    if (flash > 0.02) {
      context.globalAlpha = Math.min(0.94, baseAlpha * visibilityAlpha * flash * FLASH_FILL_ALPHA);
      context.fillStyle = palette.high;
      context.fill();
    }

    if (borderWidth > 0) {
      const glowing = flash > FLASH_GLOW_MIN && visibilityAlpha > 0.18;

      context.globalAlpha = Math.min(1, baseAlpha * visibilityAlpha * (0.7 + presence * 0.3 + flash * 0.7));
      context.strokeStyle = flash > FLASH_STROKE_MIN ? palette.high : palette.mid;
      context.shadowColor = glowing ? palette.glow : 'transparent';
      context.shadowBlur = glowing
        ? Math.min(size * 0.18, MAX_TRIANGLE_SHADOW_BLUR_PX * this.metrics.displayScale)
        : 0;
      context.stroke();
      context.shadowBlur = 0;
    }
  }

  private drawBackgroundFlash(
    context: CanvasRenderingContext2D,
    heightRatio: number,
    palette: VisualizerPalette,
    baseAlpha: number,
    level: number
  ): void {
    if (level <= 0.02) {
      return;
    }

    const { width, height } = this.metrics;
    const visualTop = height * (1 - heightRatio);
    const signature = `${width}:${height}:${visualTop}:${palette.high}:${palette.mid}:${palette.low}`;

    if (!this.backgroundFlashGradient || this.backgroundFlashSignature !== signature) {
      this.backgroundFlashGradient = context.createLinearGradient(0, visualTop, 0, height);
      this.backgroundFlashGradient.addColorStop(0, palette.high);
      this.backgroundFlashGradient.addColorStop(0.52, palette.mid);
      this.backgroundFlashGradient.addColorStop(1, palette.low);
      this.backgroundFlashSignature = signature;
    }

    context.globalAlpha = Math.min(MAX_BACKGROUND_FLASH_ALPHA, baseAlpha * level * BACKGROUND_FLASH_ALPHA);
    context.fillStyle = this.backgroundFlashGradient;
    context.fillRect(0, visualTop, width, height - visualTop);
  }
}

function pickVoice(sizeRoll: number): number {
  if (sizeRoll >= KICK_MIN_SIZE_ROLL) {
    return KICK_VOICE;
  }

  return sizeRoll >= SNARE_MIN_SIZE_ROLL ? SNARE_VOICE : HAT_VOICE;
}

function clamp01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}
