import {
  buildClearUpNextCommand,
  buildUpNextCommand,
  type CoreQueueCommand
} from './queue-commands';
import { executeOwnerCommand } from './owner-command-dispatch';
import type { CoreOwnerClient, CoreProfileOutcome } from './owner-client';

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
 * Pure planning: no stores, no posting, no audio. Validation reuses the command
 * builders. Not wired into production yet.
  *
  * The posting steps (`postUpNextCommand` for one intent, `postUpNextBatch`
  * for a multi-add) plan via the dispatchers above and post sequentially
  * through `executeOwnerCommand` — the full queueing intent → command →
  * outcome path in one call so future library UI cannot bypass validation,
  * hand-route the channel (all are queue-channel per the router), or
  * invent batch semantics. Validation throws before anything posts; a
  * failing batch entry rejects after earlier entries landed.
 */

export type QueueUpNextIntent =
  | { readonly action: 'queueNext'; readonly occurrence: number }
  | { readonly action: 'clearQueued' };

/**
 * Plan one queueing intent and post it through the owner client, returning
 * the owner outcome. Planning validation throws before anything posts.
 */
export async function postUpNextCommand(
  client: CoreOwnerClient,
  intent: QueueUpNextIntent
): Promise<CoreProfileOutcome> {
  return (await executeOwnerCommand(client, planUpNextCommand(intent))) as CoreProfileOutcome;
}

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

/**
 * Plan a multi-add batch and post every command in order through the owner
 * client, collecting the owner outcomes. A failing entry rejects after
 * earlier entries landed.
 */
export async function postUpNextBatch(
  client: CoreOwnerClient,
  occurrences: number[]
): Promise<CoreProfileOutcome[]> {
  const commands = planUpNextBatch(occurrences);
  const outcomes: CoreProfileOutcome[] = [];
  for (const command of commands) {
    outcomes.push((await executeOwnerCommand(client, command)) as CoreProfileOutcome);
  }
  return outcomes;
}

/** Map a non-empty occurrence list to one `up_next` command per entry, in order. */
export function planUpNextBatch(occurrences: number[]): CoreQueueCommand[] {
  if (!Array.isArray(occurrences) || occurrences.length === 0) {
    throw new Error('Invalid up-next batch: expected a non-empty occurrences array');
  }
  return occurrences.map((occurrence) => buildUpNextCommand(occurrence));
}
