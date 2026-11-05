import { describe, expect, it } from 'vitest';
import type { VisualizerPalette } from '$lib/services/artwork-palette';
import { HAT_VOICE, KICK_VOICE, RHYTHM_VOICE_COUNT, SNARE_VOICE } from '$lib/services/rhythm-detector';
import type { RhythmFrame } from '$lib/services/rhythm-tracker';
import { DEFAULT_VISUALIZER_SETTINGS } from '$lib/stores/visualizer-settings';
import { TriangleVisualizerRenderer } from './triangles';

const PALETTE: VisualizerPalette = {
  high: 'high',
  mid: 'mid',
  low: 'low',
  glow: 'glow',
  bars: 'bars',
  blocks: 'blocks'
};
const METRICS = { width: 800, height: 400, displayScale: 1 };
const SETTINGS = { ...DEFAULT_VISUALIZER_SETTINGS, style: 'triangles' as const, triangleCount: 90 };
const FRAME_MS = 1000 / 60;

interface DrawnTriangle {
  topY: number;
  size: number;
  centerX: number;
}

class FakeCanvasContext {
  globalAlpha = 1;
  fillStyle: unknown = '';
  strokeStyle: unknown = '';
  shadowColor = '';
  shadowBlur = 0;
  lineJoin = '';
  lineWidth = 0;
  triangles: DrawnTriangle[] = [];
  flashFills = 0;
  backgroundFlashes = 0;
  alphas: number[] = [];
  private path: Array<[number, number]> = [];

  beginPath(): void {
    this.path = [];
  }
  moveTo(x: number, y: number): void {
    this.path.push([x, y]);
  }
  lineTo(x: number, y: number): void {
    this.path.push([x, y]);
  }
  closePath(): void {
    const [[centerX, topY], , [, baseY]] = this.path;
    this.triangles.push({ topY, centerX, size: ((baseY - topY) * 2) / 3 });
  }
  fill(): void {
    this.alphas.push(this.globalAlpha);
    if (this.fillStyle === PALETTE.high) this.flashFills += 1;
  }
  stroke(): void {
    this.alphas.push(this.globalAlpha);
  }
  createLinearGradient() {
    return { addColorStop() {} };
  }
  fillRect(): void {
    this.alphas.push(this.globalAlpha);
    this.backgroundFlashes += 1;
  }
  clearFrame(): void {
    this.triangles = [];
    this.flashFills = 0;
    this.backgroundFlashes = 0;
    this.alphas = [];
  }
}

function createFrame(overrides: { envelopes?: number[]; onsets?: number[]; presence?: number } = {}): RhythmFrame {
  return {
    envelopes: Float64Array.from(overrides.envelopes ?? new Array(RHYTHM_VOICE_COUNT).fill(0)),
    onsets: Float64Array.from(overrides.onsets ?? new Array(RHYTHM_VOICE_COUNT).fill(0)),
    presence: overrides.presence ?? 0
  };
}

function voiceFrame(voice: number, level: number): RhythmFrame {
  const envelopes = [0, 0, 0];
  const onsets = [0, 0, 0];
  envelopes[voice] = level;
  onsets[voice] = level;
  return createFrame({ envelopes, onsets, presence: 0.8 });
}

interface ParticleProbe {
  y: number;
  size: number;
  voice: number;
}

/** A scene whose triangles have all been moved into view; they normally rise in from below. */
function createScene(settings = SETTINGS) {
  const context = new FakeCanvasContext();
  const renderer = new TriangleVisualizerRenderer();
  let timestamp = 1000;

  const step = (frame: RhythmFrame) => {
    context.clearFrame();
    timestamp += FRAME_MS;
    renderer.render(context as unknown as CanvasRenderingContext2D, frame, settings, PALETTE, timestamp, METRICS);
    return context;
  };

  step(createFrame());
  const { particles } = renderer as unknown as { particles: ParticleProbe[] };

  for (const particle of particles) {
    particle.y = METRICS.height * 0.6;
  }

  return { context, step, particles };
}

/** Mean upward travel of the triangles over one frame at a given rhythm state. */
function measureTravel(frame: RhythmFrame, settings = SETTINGS): number {
  const { step, particles } = createScene(settings);
  const before = particles.map((particle) => particle.y);
  step(frame);

  return particles.reduce((total, particle, index) => total + before[index] - particle.y, 0) / particles.length;
}

describe('TriangleVisualizerRenderer', () => {
  it('drifts slowly without music and draws no reaction', () => {
    const { step } = createScene();
    const context = step(createFrame());

    expect(context.triangles).toHaveLength(SETTINGS.triangleCount);
    expect(context.flashFills).toBe(0);
    expect(context.backgroundFlashes).toBe(0);
    expect(context.alphas.every(Number.isFinite)).toBe(true);
    expect(context.alphas.length).toBeGreaterThan(0);
  });

  it('surges upward on hits, the kick most of all', () => {
    const idle = measureTravel(createFrame({ presence: 0.8 }));
    const kick = measureTravel(voiceFrame(KICK_VOICE, 1));
    const hat = measureTravel(voiceFrame(HAT_VOICE, 1));

    expect(idle).toBeGreaterThan(0);
    expect(kick).toBeGreaterThan(idle * 2);
    expect(kick).toBeGreaterThan(hat);
    expect(hat).toBeGreaterThan(idle);
  });

  it('splits triangles between voices, with the kick owning the biggest ones', () => {
    const { particles } = createScene({ ...SETTINGS, triangleCount: 160 });
    const byVoice = [KICK_VOICE, SNARE_VOICE, HAT_VOICE].map((voice) => particles.filter((particle) => particle.voice === voice));
    const meanSize = (group: ParticleProbe[]) => group.reduce((total, particle) => total + particle.size, 0) / group.length;

    for (const group of byVoice) {
      expect(group.length).toBeGreaterThan(160 * 0.15);
      expect(group.length).toBeLessThan(160 * 0.55);
    }

    expect(meanSize(byVoice[KICK_VOICE])).toBeGreaterThan(meanSize(byVoice[SNARE_VOICE]));
    expect(meanSize(byVoice[SNARE_VOICE])).toBeGreaterThan(meanSize(byVoice[HAT_VOICE]));
  });

  it.each([KICK_VOICE, SNARE_VOICE, HAT_VOICE])('grows only the triangles of voice %i', (voice) => {
    const { step, particles } = createScene();
    const envelopes = [0, 0, 0];
    envelopes[voice] = 1;
    const drawn = step(createFrame({ envelopes })).triangles;

    expect(drawn).toHaveLength(particles.length);

    particles.forEach((particle, index) => {
      if (particle.voice === voice) {
        expect(drawn[index].size).toBeGreaterThan(particle.size);
      } else {
        expect(drawn[index].size).toBeCloseTo(particle.size, 5);
      }
    });
  });

  it('flashes only on onsets and lets the flash fade', () => {
    const { step } = createScene();

    expect(step(createFrame({ envelopes: [0, 1, 0] })).flashFills).toBe(0);

    const flashed = step(voiceFrame(SNARE_VOICE, 1)).flashFills;
    expect(flashed).toBeGreaterThan(0);

    let remaining = flashed;
    for (let frame = 0; frame < 60; frame += 1) {
      remaining = step(createFrame()).flashFills;
    }
    expect(remaining).toBe(0);
  });

  it('honors per-voice responses and the background flash setting', () => {
    const muted = { ...SETTINGS, triangleKickResponse: 0, triangleBackgroundFlash: 0 };
    const mutedContext = createScene(muted).step(voiceFrame(KICK_VOICE, 1));

    expect(mutedContext.flashFills).toBe(0);
    expect(mutedContext.backgroundFlashes).toBe(0);
    expect(createScene().step(voiceFrame(KICK_VOICE, 1)).backgroundFlashes).toBe(1);
    expect(measureTravel(voiceFrame(KICK_VOICE, 1), muted)).toBeLessThan(measureTravel(voiceFrame(KICK_VOICE, 1)));
  });

  it('does not let hits change speed when reactive speed is zero', () => {
    const still = { ...SETTINGS, triangleReactiveSpeed: 0, triangleCount: 160 };
    const idle = measureTravel(createFrame(), still);
    const hit = measureTravel(voiceFrame(KICK_VOICE, 1), still);

    // Particles have random base speeds, so compare against the expected idle pace rather than exactly.
    expect(hit / idle).toBeGreaterThan(0.7);
    expect(hit / idle).toBeLessThan(1.4);
  });
});
