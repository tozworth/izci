import type { CoreSnapshot } from './protocol';
import type { CoreQueueCommand } from './queue-commands';
import { buildCheckpointCommand, buildNextCommand } from './queue-commands';
import {
  buildProgressCheckpoint,
  checkpointPositionSeconds
} from './checkpoint-schedule';
import {
  extractEngineObservation,
  engineGainScheduleKey,
  type CoreEngineObservation
} from './engine-observation';
import { hasPendingPlayCounts, hasSkippedPlayCounts } from './play-counts';

/**
 * Document-side transport sync composer for the A2 Svelte adoption.
 *
 * The crude `engine-worker.ts` drives three things off every engine snapshot:
 * throttled progress checkpoints (`performance.now() - checkpointAt > 2000`,
 * granted access, no pending operation), event-edge checkpoints
 * (`pause`/`stop`/`seek`/`subsong`/`Ended`), and the
 * `${generation}/${normalization_revision}` gain-schedule gate. Play-count
 * credit itself syncs via profile `sync_playback(engine)` in the same worker;
 * the document can only surface pending/skipped counts and issue checkpoints.
 *
 * This module composes the existing pure seams without owning policy:
 *
 * - `planTransportProgress` extracts the validated observation, builds the
 *   throttled progress checkpoint (or `null` when the gate stays closed or
 *   the position is unconvertible), and returns the gain key plus
 *   pending/skipped flags for display;
 * - `buildTransportEventCheckpoint` mirrors the crude event-edge mapping
 *   (`seek` uses the target seconds, `subsong` uses the target subsong,
 *   everything else uses the current timeline).
 *
 * Nothing here posts commands, touches storage, or starts audio. Attachment
 * (`attach`/`context`), profile `syncPlayback`, and materialization remain
 * open A2 work.
 */

export interface TransportProgressInput {
  readonly snapshot: CoreSnapshot;
  readonly access: string;
  readonly lastSentAt: number;
  readonly now: number;
}

export interface TransportProgressResult {
  readonly observation: CoreEngineObservation;
  readonly checkpoint: CoreQueueCommand | null;
  readonly gainKey: string;
  readonly pendingPlayCounts: boolean;
  readonly skippedPlayCounts: boolean;
}

export type TransportEventKind = 'pause' | 'stop' | 'seek' | 'subsong' | 'ended';

/** Current subsong for checkpoints: module selection wins, then top-level. */
export function transportSubsong(snapshot: CoreSnapshot): number | null {
  const moduleSubsong = snapshot.module?.selected_subsong;
  if (typeof moduleSubsong === 'number' && Number.isSafeInteger(moduleSubsong) && moduleSubsong >= 0) {
    return moduleSubsong;
  }
  const top = snapshot.subsong;
  if (typeof top === 'number' && Number.isSafeInteger(top) && top >= 0) return top;
  return null;
}

/** Current timeline seconds for checkpoints (`position_frames / rate`). */
export function transportPositionSeconds(snapshot: CoreSnapshot): number {
  const rate = snapshot.sample_rate ?? 1;
  return checkpointPositionSeconds(snapshot.position_frames, rate);
}

/**
 * Plan one progress tick: validated observation, throttled checkpoint (or
 * `null`), gain key, and pending/skipped flags. Unconvertible positions
 * yield a `null` checkpoint rather than throwing the progress loop.
 */
export function planTransportProgress(input: TransportProgressInput): TransportProgressResult {
  const observation = extractEngineObservation(input.snapshot);
  const gainKey = engineGainScheduleKey(input.snapshot.generation, observation.normalizationRevision);
  const pendingPlayCounts = observation.playCounts ? hasPendingPlayCounts(observation.playCounts) : false;
  const skippedPlayCounts = observation.playCounts ? hasSkippedPlayCounts(observation.playCounts) : false;

  let checkpoint: CoreQueueCommand | null = null;
  try {
    checkpoint = buildProgressCheckpoint({
      access: input.access,
      pendingOperation: input.snapshot.pending_operation,
      positionFrames: input.snapshot.position_frames,
      sampleRate: input.snapshot.sample_rate ?? 1,
      subsong: transportSubsong(input.snapshot),
      lastSentAt: input.lastSentAt,
      now: input.now
    });
  } catch {
    checkpoint = null;
  }
  return { observation, checkpoint, gainKey, pendingPlayCounts, skippedPlayCounts };
}

/**
 * Build an event-edge checkpoint, mirroring the crude command handler.
 * `seek` carries the target seconds as `value`; `subsong` carries the target
 * subsong as `value`; all other kinds use the current timeline/subsong.
 */
export function buildTransportEventCheckpoint(
  snapshot: CoreSnapshot,
  kind: TransportEventKind,
  value = 0
): CoreQueueCommand {
  const subsong = transportSubsong(snapshot);
  if (kind === 'seek') {
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`Invalid seek checkpoint seconds: ${String(value)}`);
    }
    return buildCheckpointCommand(value, subsong);
  }
  if (kind === 'subsong') {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`Invalid subsong checkpoint: ${String(value)}`);
    }
    return buildCheckpointCommand(transportPositionSeconds(snapshot), value);
  }
  return buildCheckpointCommand(transportPositionSeconds(snapshot), subsong);
}

export interface EndedAdvanceResult {
  /** Final position checkpoint (`null` when not ended or already advanced). */
  readonly checkpoint: CoreQueueCommand | null;
  /** Queue advance (`next(ended:true)`, `null` unless advancing). */
  readonly next: CoreQueueCommand | null;
  /** Generation to record as handled when advancing, else `null`. */
  readonly markGeneration: number | null;
}

/**
 * Plan the Ended queue advancement, mirroring the crude output `finished`
 * path (checkpoint + `next(ended:true)` once per generation).
 *
 * The `endedGeneration` guard lives caller-side: pass the last handled
 * generation (or `null` before the first). Non-`Ended` snapshots and
 * already-handled generations yield all `null`. Unconvertible positions
 * throw, like other event edges.
 */
export function planEndedAdvance(
  snapshot: CoreSnapshot,
  lastEndedGeneration: number | null
): EndedAdvanceResult {
  if (lastEndedGeneration !== null) {
    if (!Number.isSafeInteger(lastEndedGeneration) || lastEndedGeneration < 0) {
      throw new Error(`Invalid last ended generation: ${String(lastEndedGeneration)}`);
    }
  }
  if (snapshot.state !== 'Ended') return { checkpoint: null, next: null, markGeneration: null };
  if (lastEndedGeneration !== null && snapshot.generation === lastEndedGeneration) {
    return { checkpoint: null, next: null, markGeneration: null };
  }
  return {
    checkpoint: buildTransportEventCheckpoint(snapshot, 'ended'),
    next: buildNextCommand(true),
    markGeneration: snapshot.generation
  };
}
