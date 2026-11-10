import { isAccessGranted } from './access-status';
import { buildCheckpointCommand, type CoreQueueCommand } from './queue-commands';
import { executeOwnerCommand } from './owner-command-dispatch';
import type { CoreOwnerClient, CoreProfileOutcome } from './owner-client';

/**
 * Checkpoint scheduling boundary for play-count persistence.
 *
 * The shared session accrues play-count credit from consumed output frames,
 * but durable facts advance only when the owner issues `checkpoint` queue
 * commands (`ProfilePlayback.sync_playback`, mirrored by the crude
 * `engine-worker` 2 s throttle). This module pins the document/worker-side
 * schedule so transport progress reports stay bounded without owning policy:
 *
 * - checkpoints fire at most every 2 s (`CHECKPOINT_THROTTLE_MS`), only with
 *   granted access and no pending core operation;
 * - positions convert from output `position_frames` at the observed sample
 *   rate (never wall-clock);
 * - pause/stop/seek/subSong/Ended checkpoints bypass the throttle (event
 *   edges, not progress reports).
 *
 * Core owns continuity resets (seek/pause/repeat/subSong) and the 64-pending
 * retry budget; nothing here acknowledges plays, writes SQL, or starts
 * timers — except the posting steps below.
 *
 * The posting steps (`postProgressCheckpoint` for throttled reports,
 * `postCheckpointCommand` for event edges) build via the builders below
 * and post through `executeOwnerCommand` — the full schedule → post path
 * in one call so future transport wiring cannot bypass the throttle gate,
 * hand-route the channel (`checkpoint` is queue-channel per the router),
 * or post a gated-out (`null`) plan. Closed gates resolve to `null`
 * without touching the client; invalid frames/rates throw before
 * anything posts.
 */

export const CHECKPOINT_THROTTLE_MS = 2_000;
export const CHECKPOINT_MAX_POSITION_SECONDS = 1_000_000_000;

export interface CheckpointProgress {
  access: string;
  pendingOperation: boolean;
  positionFrames: number;
  sampleRate: number;
  subsong: number | null;
  lastSentAt: number;
  now: number;
}

/**
 * Build the throttled progress checkpoint and post it when the gate is
 * open, returning the owner outcome — or `null` when the gate stays
 * closed without touching the client.
 */
export async function postProgressCheckpoint(
  client: CoreOwnerClient,
  progress: CheckpointProgress
): Promise<CoreProfileOutcome | null> {
  const command = buildProgressCheckpoint(progress);
  if (!command) return null;
  return (await executeOwnerCommand(client, command)) as CoreProfileOutcome;
}

/**
 * Build one event-edge checkpoint (pause/stop/seek/subSong/Ended) and post
 * it through the owner client, returning the owner outcome. Event edges
 * bypass the throttle by design; validation throws before anything posts.
 */
export async function postCheckpointCommand(
  client: CoreOwnerClient,
  positionSeconds: number,
  subsong: number | null
): Promise<CoreProfileOutcome> {
  const command = buildCheckpointCommand(positionSeconds, subsong);
  return (await executeOwnerCommand(client, command)) as CoreProfileOutcome;
}

/** Convert consumed output frames to checkpoint seconds (finite, non-negative). */
export function checkpointPositionSeconds(positionFrames: number, sampleRate: number): number {
  if (!Number.isFinite(positionFrames) || positionFrames < 0) {
    throw new Error(`Invalid checkpoint position frames: ${String(positionFrames)}`);
  }
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new Error(`Invalid checkpoint sample rate: ${String(sampleRate)}`);
  }
  const seconds = positionFrames / sampleRate;
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > CHECKPOINT_MAX_POSITION_SECONDS) {
    throw new Error(`Invalid checkpoint position seconds: ${String(seconds)}`);
  }
  return seconds;
}

/**
 * True when a progress checkpoint may be issued: granted access, no pending
 * core operation, and strictly more than 2 s since the last send (mirrors
 * the crude `performance.now() - checkpointAt > 2000` gate).
 */
export function shouldSendCheckpoint(progress: Omit<CheckpointProgress, 'positionFrames' | 'sampleRate' | 'subsong'>): boolean {
  if (!isAccessGranted(progress.access)) return false;
  if (progress.pendingOperation) return false;
  return progress.now - progress.lastSentAt > CHECKPOINT_THROTTLE_MS;
}

/**
 * Build the throttled progress checkpoint, or return `null` when the gate
 * stays closed. Event-edge checkpoints (pause/stop/seek/subSong/Ended)
 * should call `buildCheckpointCommand` directly instead.
 */
export function buildProgressCheckpoint(progress: CheckpointProgress): CoreQueueCommand | null {
  if (!shouldSendCheckpoint(progress)) return null;
  return buildCheckpointCommand(
    checkpointPositionSeconds(progress.positionFrames, progress.sampleRate),
    progress.subsong
  );
}
