import type { CoreSnapshot } from './protocol';
import type { CoreQueueCommand } from './queue-commands';
import type { CoreSourceRegistry, QueueLoadLike } from './source-registry';
import { planRestoredPlayback, type RestorePlan } from './restore-flow';
import { planEndedAdvance, planTransportProgress, type EndedAdvanceResult } from './transport-sync';
import { mapPlaybackObservation, type PlaybackObservation } from './playback-observation';

/**
 * Document-side tick composer for the A2 Svelte adoption.
 *
 * The future document loop owns one engine snapshot (transport) and one
 * profile load (queue) per tick, plus the live `File` registry, the owner
 * access string, and the last handled `Ended` generation. Four pure seams
 * already pin each side:
 *
 * - `mapPlaybackObservation` (transport + position + validated
 *   normalization/play-counts + gain key);
 * - `planRestoredPlayback` (load + registry + access → play/wait/re-add);
 * - `planTransportProgress` (snapshot + access + throttle → checkpoint);
 * - `planEndedAdvance` (snapshot + handled generation → final checkpoint +
 *   `next(ended:true)` once per generation).
 *
 * This module pins their single call-site agreement without owning policy:
 * the same snapshot/access/timing feeds all four, so `granted` + resolved
 * file + open throttle yields `play` + checkpoint together, while
 * `checking`/missing sources yield `wait` + `null` checkpoint; `Ended`
 * snapshots additionally yield the once-per-generation advance. Malformed
 * present observations throw before facades; unconvertible progress
 * positions yield `null` checkpoints (see `transport-sync`).
 *
 * Nothing here posts commands, resolves handles beyond the registry, or
 * starts audio. Owner attachment, profile `syncPlayback`, and
 * materialization remain open A2 work.
 */

export interface DocumentTickInput {
  readonly snapshot: CoreSnapshot;
  readonly load: QueueLoadLike | null;
  readonly registry: CoreSourceRegistry;
  readonly access: string;
  readonly lastSentAt: number;
  readonly now: number;
  readonly kind?: 'stream' | 'module';
  readonly lastEndedGeneration?: number | null;
}

export interface DocumentTickResult extends PlaybackObservation {
  readonly restore: RestorePlan;
  readonly checkpoint: CoreQueueCommand | null;
  readonly endedAdvance: EndedAdvanceResult;
}

/**
 * Plan one document tick: playback observation, restore plan, progress
 * checkpoint, and Ended advancement from the same snapshot/load/access/timing.
 */
export function planDocumentTick(input: DocumentTickInput): DocumentTickResult {
  const observation = mapPlaybackObservation(input.snapshot, input.kind ?? 'stream');
  const restore = planRestoredPlayback(input.load, input.registry, input.access);
  const progress = planTransportProgress({
    snapshot: input.snapshot,
    access: input.access,
    lastSentAt: input.lastSentAt,
    now: input.now
  });
  const endedAdvance = planEndedAdvance(input.snapshot, input.lastEndedGeneration ?? null);
  return {
    playback: observation.playback,
    position: observation.position,
    observation: observation.observation,
    gainKey: observation.gainKey,
    pendingPlayCounts: observation.pendingPlayCounts,
    skippedPlayCounts: observation.skippedPlayCounts,
    restore,
    checkpoint: progress.checkpoint,
    endedAdvance
  };
}
