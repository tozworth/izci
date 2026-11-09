import {
  buildMoveCommand,
  buildRemoveCommand,
  type CoreQueueCommand
} from './queue-commands';
import { executeOwnerCommand } from './owner-command-dispatch';
import type { CoreOwnerClient, CoreProfileOutcome } from './owner-client';

/**
 * Queue order-edit intent map for the A2 Svelte adoption.
 *
 * Legacy queue UI mutates order through string-id operations (remove,
 * drag-reorder via `moveBy`, randomize, replace-all) while core owns order
 * as occurrence ids with `remove(id)` and `move(id, index)`. Randomize and
 * replace-all have no core equivalents (a future slice must decide whether
 * they compose from `remove`/`move`/`append` or need core support); this
 * module pins the two direct intents so their validation cannot drift:
 *
 * - `remove` (delete one occurrence) → `remove(id)`;
 * - `move` (drag one occurrence to a zero-based queue index) →
 *   `move(id, index)` with the core `0..9_999` index bound.
 *
 * Pure planning: no stores, no posting, no audio. Validation reuses the command
 * builders. Not wired into production yet.
  *
  * The posting step (`postOrderEditCommand`) plans via the dispatcher below
  * and posts the single command through `executeOwnerCommand` — the full
  * intent → command → outcome path in one call so future queue UI cannot
  * bypass validation or hand-route the channel. The occurrence-`id`
  * `remove` shape routes to the queue channel per the router (never the
  * catalog media-batch `remove`); validation throws before anything posts.
 */

export type QueueOrderEditIntent =
  | { readonly action: 'remove'; readonly occurrence: number }
  | { readonly action: 'move'; readonly occurrence: number; readonly index: number };

/**
 * Plan one order-edit intent and post it through the owner client, returning
 * the owner outcome. Planning validation throws before anything posts.
 */
export async function postOrderEditCommand(
  client: CoreOwnerClient,
  intent: QueueOrderEditIntent
): Promise<CoreProfileOutcome> {
  return (await executeOwnerCommand(client, planOrderEditCommand(intent))) as CoreProfileOutcome;
}

/** Map one order-edit intent to its core queue command. */
export function planOrderEditCommand(intent: QueueOrderEditIntent): CoreQueueCommand {
  switch (intent.action) {
    case 'remove':
      return buildRemoveCommand(intent.occurrence);
    case 'move':
      return buildMoveCommand(intent.occurrence, intent.index);
    default:
      throw new Error(`Invalid order-edit intent: ${String((intent as { action?: unknown }).action)}`);
  }
}
