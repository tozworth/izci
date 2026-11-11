import type { ModulePlaybackSettings } from '$lib/types';

/**
 * Pure module engine command planner for the A2 Svelte adoption.
 *
 * The shared module providers (libopenmpt + Hively, native and m1) accept the
 * same `interpolation` / `loops` controls on both engines, with OpenMPT
 * additionally owning `ramping`/`speed`/`pitch` (Hively has no tempo, pitch or
 * ramping control — those stay explicit shell warnings, not silent drops).
 * This module pins the Svelte-side command selection without owning
 * capability checks, worker requests, or one-time warning state:
 *
 * - finite `repeatCount` maps to the same finite loop count on both engines;
 *   infinite (`< 0`) maps to 16 loops (OpenMPT 12 h unbounded cap parity) and
 *   reports `mappedInfiniteRepeat` so the caller can warn once;
 * - non-finite repeat counts collapse to single-play; loop counts clamp to
 *   `0..16` like the providers enforce;
 * - `rampingStrength` arrives resolved (the caller owns
 *   `getOpenMptRampingStrength`); Hively never receives ramping/speed/pitch.
 *
 * Nothing here posts commands, touches workers, or starts audio. The module
 * player owns request sequencing, rejection tolerance, and warning latches.
 */

export interface ModuleControlCommand {
  readonly kind: string;
  readonly value: number;
}

export interface ModuleCommandPlan {
  readonly commands: ModuleControlCommand[];
  /** True when an infinite repeat was mapped to 16 finite loops. */
  readonly mappedInfiniteRepeat: boolean;
}

export const MODULE_MAX_LOOPS = 16;

function finiteLoops(repeatCount: number): { loops: number; mappedInfiniteRepeat: boolean } {
  let loops = Math.trunc(repeatCount);
  if (!Number.isFinite(loops)) loops = 0;
  if (loops < 0) return { loops: MODULE_MAX_LOOPS, mappedInfiniteRepeat: true };
  return { loops: Math.min(Math.max(loops, 0), MODULE_MAX_LOOPS), mappedInfiniteRepeat: false };
}

/**
 * Plan the engine commands for one settings application. Command order
 * mirrors the historical application order (interpolation first, then the
 * engine branch); providers apply them idempotently.
 */
export function planModuleCommands(
  settings: ModulePlaybackSettings,
  isHively: boolean,
  rampingStrength: number
): ModuleCommandPlan {
  const commands: ModuleControlCommand[] = [];
  if (Number.isFinite(settings.interpolationFilter)) {
    commands.push({ kind: 'interpolation', value: settings.interpolationFilter });
  }
  if (isHively) {
    const { loops, mappedInfiniteRepeat } = finiteLoops(settings.repeatCount);
    commands.push({ kind: 'loops', value: loops });
    return { commands, mappedInfiniteRepeat };
  }
  commands.push({ kind: 'ramping', value: rampingStrength });
  if (Number.isFinite(settings.tempoFactor)) commands.push({ kind: 'speed', value: settings.tempoFactor });
  if (Number.isFinite(settings.pitchFactor)) commands.push({ kind: 'pitch', value: settings.pitchFactor });
  const { loops, mappedInfiniteRepeat } = finiteLoops(settings.repeatCount);
  commands.push({ kind: 'loops', value: loops });
  return { commands, mappedInfiniteRepeat };
}
