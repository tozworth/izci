import {
  buildClearUpNextCommand,
  buildUpNextCommand,
  type CoreQueueCommand
} from './queue-commands';

/**
 * Up-next queueing intent map for the A2 Svelte adoption.
 *
 * The legacy `up-next` store is a client-side ordered string-id list (front/
 * end adds, remove, clear). Core owns the queued list instead: one `up_next`
 * command per occurrence plus `clear_up_next`, with the snapshot `up_next`
 * array as the single rendered order. There is no batch queue command, so
 * multi-adds post one command per occurrence in add order. This module pins
 * that agreement so future wiring cannot invent batch semantics or reorder:
 *
 * - `queueNext` (queue one occurrence next) → `up_next(id)`;
 * - `clearQueued` (drop the whole queued list) → `clear_up_next`;
 * - `planUpNextBatch` maps a non-empty occurrence list to one `up_next`
 *   command per entry, in order (callers filter empties first).
 *
 * Pure: no stores, no posting, no audio. Validation reuses the command
 * builders. Not wired into production yet.
 */

export type QueueUpNextIntent =
  | { readonly action: 'queueNext'; readonly occurrence: number }
  | { readonly action: 'clearQueued' };

/** Map one queueing intent to its core queue command. */
export function planUpNextCommand(intent: QueueUpNextIntent): CoreQueueCommand {
  switch (intent.action) {
    case 'queueNext':
      return buildUpNextCommand(intent.occurrence);
    case 'clearQueued':
      return buildClearUpNextCommand();
    default:
      throw new Error(`Invalid up-next intent: ${String((intent as { action?: unknown }).action)}`);
  }
}

/** Map a non-empty occurrence list to one `up_next` command per entry, in order. */
export function planUpNextBatch(occurrences: number[]): CoreQueueCommand[] {
  if (!Array.isArray(occurrences) || occurrences.length === 0) {
    throw new Error('Invalid up-next batch: expected a non-empty occurrences array');
  }
  return occurrences.map((occurrence) => buildUpNextCommand(occurrence));
}
