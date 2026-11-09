import {
  buildMoveCommand,
  buildRemoveCommand,
  type CoreQueueCommand
} from './queue-commands';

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
 * Pure: no stores, no posting, no audio. Validation reuses the command
 * builders. Not wired into production yet.
 */

export type QueueOrderEditIntent =
  | { readonly action: 'remove'; readonly occurrence: number }
  | { readonly action: 'move'; readonly occurrence: number; readonly index: number };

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
