import type { CoreSnapshot } from './protocol';
import type { CoreQueueCommand } from './queue-commands';
import type { CoreSourceRegistry, QueueLoadLike } from './source-registry';
import { planRestoredPlayback, type RestorePlan } from './restore-flow';
import { planTransportProgress } from './transport-sync';
import { mapPlaybackObservation, type PlaybackObservation } from './playback-observation';

/**
 * Document-side tick composer for the A2 Svelte adoption.
 *
 * The future document loop owns one engine snapshot (transport) and one
 * profile load (queue) per tick, plus the live `File` registry and the owner
 * access string. Three pure seams already pin each side:
 *
 * - `mapPlaybackObservation` (transport + position + validated
 *   normalization/play-counts + gain key);
 * - `planRestoredPlayback` (load + registry + access → play/wait/re-add);
 * - `planTransportProgress` (snapshot + access + throttle → checkpoint).
 *
 * This module pins their single call-site agreement without owning policy:
 * the same snapshot/access/timing feeds all three, so `granted` + resolved
 * file + open throttle yields `play` + checkpoint together, while
 * `checking`/missing sources yield `wait` + `null` checkpoint. Malformed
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
}

export interface DocumentTickResult extends PlaybackObservation {
  readonly restore: RestorePlan;
  readonly checkpoint: CoreQueueCommand | null;
}

/**
 * Plan one document tick: playback observation, restore plan, and progress
 * checkpoint from the same snapshot/load/access/timing.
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
  return {
    playback: observation.playback,
    position: observation.position,
    observation: observation.observation,
    gainKey: observation.gainKey,
    pendingPlayCounts: observation.pendingPlayCounts,
    skippedPlayCounts: observation.skippedPlayCounts,
    restore,
    checkpoint: progress.checkpoint
  };
}
