import { isAccessGranted } from './access-status';
import { buildCheckpointCommand, type CoreQueueCommand } from './queue-commands';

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
 * timers.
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
