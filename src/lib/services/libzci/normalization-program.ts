/**
 * Core normalization program bridge for the A2 Svelte transport.
 *
 * The shared Rust session owns ReplayGain/R128 policy (`normalization`,
 * `normalization_revision`, `normalization_program`); the crude PWA programs
 * it into the shared audio worklet with a `gain-schedule` message plus the
 * effective linear fallback (`replayGain`). The production Svelte transport
 * previously left that path unwired (fixed `replayGain: 1`, no schedule) and
 * applied a shell-side bus gain instead, so core policy never reached the
 * ear and any future core fix would have doubled.
 *
 * This module pins the Svelte-side message shapes without owning policy:
 *
 * - `parseGainSchedule` validates a `WebEngine.gain_schedule()` payload
 *   (`{revision, points: [{source_frame, linear}]}`) with the same bounds
 *   the worklet enforces (1..1024 strictly increasing frames, finite
 *   `0..1000` linear gains);
 * - `buildWorkletGainSchedule` wraps a validated schedule for one engine
 *   generation (`{type: 'gain-schedule', generation, revision, points}`);
 * - `effectiveReplayGain` reads the snapshot fallback (`normalization.linear`
 *   or unity when absent/invalid);
 * - `buildStreamReplayGainSettings` builds the worker `replay_gain` payload
 *   the stream player sends at load and on later volume-console edits.
 *
 * Nothing here posts messages, touches workers, or starts audio. The
 * playback worker owns `gainProgramKey` caching (`${generation}/${revision}`,
 * mirroring the crude engine worker); the worklet owns begin/point/commit
 * application; the stream player owns settings forwarding.
 */

import type { CoreSnapshot } from './protocol';

export interface CoreGainPoint {
  readonly source_frame: number;
  readonly linear: number;
}

export interface CoreGainSchedule {
  readonly revision: number;
  readonly points: CoreGainPoint[];
}

export interface WorkletGainScheduleMessage {
  readonly type: 'gain-schedule';
  readonly generation: number;
  readonly revision: number;
  readonly points: CoreGainPoint[];
}

export const GAIN_SCHEDULE_MAX_POINTS = 1024;
export const GAIN_LINEAR_MAX = 1000;

function isSafeRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isValidLinear(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= GAIN_LINEAR_MAX;
}

/**
 * Validate a `WebEngine.gain_schedule()` JSON payload. Throws on any
 * malformed schedule so callers never program a partial gain map.
 */
export function parseGainSchedule(json: string): CoreGainSchedule {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Invalid gain schedule: not JSON');
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('Invalid gain schedule: expected an object');
  }
  const { revision, points } = parsed as { revision?: unknown; points?: unknown };
  if (!isSafeRevision(revision)) {
    throw new Error(`Invalid gain schedule revision: ${String(revision)}`);
  }
  if (!Array.isArray(points) || points.length < 1 || points.length > GAIN_SCHEDULE_MAX_POINTS) {
    throw new Error(`Invalid gain schedule points: expected 1..${GAIN_SCHEDULE_MAX_POINTS} entries`);
  }
  const validated: CoreGainPoint[] = [];
  let lastFrame = -1;
  for (const point of points) {
    if (typeof point !== 'object' || point === null) {
      throw new Error('Invalid gain schedule point: expected an object');
    }
    const { source_frame: frame, linear } = point as { source_frame?: unknown; linear?: unknown };
    if (typeof frame !== 'number' || !Number.isSafeInteger(frame) || frame < 0) {
      throw new Error(`Invalid gain schedule frame: ${String(frame)}`);
    }
    if (frame <= lastFrame) {
      throw new Error(`Invalid gain schedule frames: ${String(frame)} does not advance`);
    }
    if (!isValidLinear(linear)) {
      throw new Error(`Invalid gain schedule linear: ${String(linear)}`);
    }
    lastFrame = frame;
    validated.push({ source_frame: frame, linear: linear as number });
  }
  return { revision, points: validated };
}

/**
 * Wrap a validated schedule payload for one engine generation. Returns the
 * worklet message; throws when the generation or schedule is malformed.
 */
export function buildWorkletGainSchedule(generation: number, scheduleJson: string): WorkletGainScheduleMessage {
  if (!Number.isSafeInteger(generation) || generation < 0) {
    throw new Error(`Invalid gain schedule generation: ${String(generation)}`);
  }
  const schedule = parseGainSchedule(scheduleJson);
  return {
    type: 'gain-schedule',
    generation,
    revision: schedule.revision,
    points: schedule.points
  };
}

/**
 * Effective linear fallback for `renderer_replay_gain`: the snapshot's
 * validated `normalization.linear`, or unity when absent. Out-of-range
 * values fall back to unity rather than throwing the audio path.
 */
export function effectiveReplayGain(snapshot: CoreSnapshot): number {
  const linear = snapshot.normalization?.linear;
  if (typeof linear !== 'number' || !Number.isFinite(linear) || linear < 0 || linear > GAIN_LINEAR_MAX) {
    return 1;
  }
  return linear;
}

export type StreamReplayGainMode = 'off' | 'track' | 'album';

export interface StreamReplayGainSettings {
  readonly mode: StreamReplayGainMode;
  readonly fallback: boolean;
  readonly preamp_db: number;
  readonly missing_gain_db: number;
  readonly r128_target_lufs: number;
  readonly prevent_clipping: boolean;
  readonly [key: string]: unknown;
}

/**
 * Build the worker `replay_gain` payload the stream player sends at load and
 * on later ReplayGain console edits. Mirrors the previously inline payload so
 * load-time and edit-time settings cannot drift. The preamp clamps to the
 * `-12..12` dB console domain (matching the playback-settings store) so a
 * stray value can never throw the transport path; only the mode is strict.
 */
export function buildStreamReplayGainSettings(
  mode: StreamReplayGainMode,
  preampDb: number
): StreamReplayGainSettings {
  if (mode !== 'off' && mode !== 'track' && mode !== 'album') {
    throw new Error(`Invalid ReplayGain mode: ${String(mode)}`);
  }
  const preamp = typeof preampDb === 'number' && Number.isFinite(preampDb)
    ? Math.min(Math.max(preampDb, -12), 12)
    : 0;
  return {
    mode,
    fallback: true,
    preamp_db: preamp,
    missing_gain_db: 0,
    r128_target_lufs: -18,
    prevent_clipping: true
  };
}
