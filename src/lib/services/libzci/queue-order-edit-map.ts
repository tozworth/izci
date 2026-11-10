import {
  buildMoveCommand,
  buildRemoveCommand,
  type CoreQueueCommand
} from './queue-commands';
import { executeOwnerCommand } from './owner-command-dispatch';
import type { CoreOwnerClient, CoreProfileOutcome } from './owner-client';
import { splitAppendBatches } from './append-batch';
import type { TrackItem } from '$lib/types';

/**
 * Queue order-edit intent map for the A2 Svelte adoption.
 *
 * Legacy queue UI mutates order through string-id operations (remove,
 * drag-reorder via `moveBy`, randomize, replace-all) while core owns order
 * as occurrence ids with `remove(id)` and `move(id, index)`. Randomize
 * composes from `move` with no core changes: Fisher-Yates over the live
 * occurrence order (mirroring the legacy loop, randomness injected) plus
 * one `move(id, index)` per displaced item, in target order. Replace-all
 * composes from `remove` (one per live occurrence, in order) plus `append`
 * batches (remove-all first for a clean handoff, mirroring the legacy
 * clear-then-set; selection/navigation reset stays caller-side like the
 * legacy shell).
 *
 * This module pins the two direct intents so their validation cannot
 * drift, plus the shuffle and replacement composers:
 *
 * - `remove` (delete one occurrence) → `remove(id)`;
 * - `move` (drag one occurrence to a zero-based queue index) →
 *   `move(id, index)` with the core `0..9_999` index bound;
 * - `planRandomizeMoves` (occurrence ids in live order) → one `move`
 *   per displaced item (empty and single-item inputs plan to no moves);
 * - `planReplaceAllCommands` (live occurrence ids plus new tracks) →
 *   `remove` per occurrence then `append` batches (empty tracks clear).
 *
 * Pure planning: no stores, no posting, no audio. Validation reuses the command
 * builders. Not wired into production yet.
 *
 * The posting steps (`postOrderEditCommand` for single intents,
 * `postRandomizeMoves` for shuffles, `postReplaceAll` for replacements)
 * plan via the dispatchers below and post through `executeOwnerCommand` —
 * the full intent → command → outcome path in one call so future queue UI
 * cannot bypass validation or hand-route the channel. The occurrence-`id`
 * `remove` shape routes to the queue channel per the router (never the
 * catalog media-batch `remove`); validation throws before anything posts.
 */

export type QueueOrderEditIntent =
  | { readonly action: 'remove'; readonly occurrence: number }
  | { readonly action: 'move'; readonly occurrence: number; readonly index: number };

/** Randomness source for shuffles, returning `[0, 1)` per draw (`Math.random` by default). */
export type RandomSource = () => number;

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

/**
 * Plan a queue shuffle as core `move` commands. Fisher-Yates runs over a
 * copy of the live occurrence order (same loop direction and bounds as the
 * legacy `randomize`), then one absolute `move(id, index)` is emitted per
 * displaced item in target order: after step `i` positions `0..i` hold
 * their targets, so later moves never disturb them. Empty and single-item
 * inputs plan to no moves (a vacuous shuffle, mirroring the legacy
 * no-op); duplicate or invalid ids and out-of-range draws throw before
 * anything posts.
 */
export function planRandomizeMoves(
  occurrences: number[],
  random: RandomSource = Math.random
): CoreQueueCommand[] {
  if (!Array.isArray(occurrences)) {
    throw new Error('Invalid randomize occurrences: expected an array');
  }
  const seen = new Set<number>();
  for (const occurrence of occurrences) {
    if (!Number.isSafeInteger(occurrence) || occurrence <= 0) {
      throw new Error(`Invalid randomize occurrence: ${String(occurrence)}`);
    }
    if (seen.has(occurrence)) {
      throw new Error(`Invalid randomize occurrences: duplicate id ${String(occurrence)}`);
    }
    seen.add(occurrence);
  }
  const order = [...occurrences];
  for (let index = order.length - 1; index > 0; index -= 1) {
    const drawn = random();
    if (!(drawn >= 0 && drawn < 1)) {
      throw new Error(`Invalid randomize draw: ${String(drawn)}`);
    }
    const swapIndex = Math.floor(drawn * (index + 1));
    const upper = order[index]!;
    order[index] = order[swapIndex]!;
    order[swapIndex] = upper;
  }
  const current = [...occurrences];
  const commands: CoreQueueCommand[] = [];
  for (let target = 0; target < order.length; target += 1) {
    const id = order[target]!;
    const at = current.indexOf(id);
    if (at !== target) {
      commands.push(buildMoveCommand(id, target));
      current.splice(at, 1);
      current.splice(target, 0, id);
    }
  }
  return commands;
}

/**
 * Plan a queue shuffle and post every move in order through the owner
 * client, collecting the owner outcomes. Posting stays sequential (target
 * order preserved, worker load bounded — mirroring `postUpNextBatch`); a
 * failing move rejects after earlier moves landed. No-op shuffles resolve
 * without touching the client.
 */
export async function postRandomizeMoves(
  client: CoreOwnerClient,
  occurrences: number[],
  random?: RandomSource
): Promise<CoreProfileOutcome[]> {
  const commands = planRandomizeMoves(occurrences, random);
  const outcomes: CoreProfileOutcome[] = [];
  for (const command of commands) {
    outcomes.push((await executeOwnerCommand(client, command)) as CoreProfileOutcome);
  }
  return outcomes;
}

/**
 * Plan a queue replacement as core commands: one `remove(id)` per live
 * occurrence in order, then `append` batches for the new tracks (reusing
 * the append splitter budgets and validation). Removes go first for a
 * clean handoff, mirroring the legacy clear-then-set; an empty track
 * list plans to removes only (the legacy `replaceAll([])` clear path),
 * and empty occurrences plus empty tracks plan to no commands.
 * Selection/navigation reset stays caller-side like the legacy shell.
 * Duplicate or invalid occurrence ids and invalid tracks throw before
 * anything posts.
 */
export function planReplaceAllCommands(
  currentOccurrences: number[],
  newTracks: TrackItem[],
  keyPrefix?: string | ((batch: number) => string)
): CoreQueueCommand[] {
  if (!Array.isArray(currentOccurrences)) {
    throw new Error('Invalid replace-all occurrences: expected an array');
  }
  if (!Array.isArray(newTracks)) {
    throw new Error('Invalid replace-all tracks: expected an array');
  }
  const seen = new Set<number>();
  const commands: CoreQueueCommand[] = [];
  for (const occurrence of currentOccurrences) {
    if (!Number.isSafeInteger(occurrence) || occurrence <= 0) {
      throw new Error(`Invalid replace-all occurrence: ${String(occurrence)}`);
    }
    if (seen.has(occurrence)) {
      throw new Error(`Invalid replace-all occurrences: duplicate id ${String(occurrence)}`);
    }
    seen.add(occurrence);
    commands.push(buildRemoveCommand(occurrence));
  }
  if (newTracks.length > 0) {
    commands.push(...splitAppendBatches(newTracks, keyPrefix));
  }
  return commands;
}

/**
 * Plan a queue replacement and post every command in order through the
 * owner client, collecting the owner outcomes. Posting stays sequential
 * (remove-all then appends, worker load bounded); a failing command
 * rejects after earlier commands landed. Empty replacements resolve
 * without touching the client.
 */
export async function postReplaceAll(
  client: CoreOwnerClient,
  currentOccurrences: number[],
  newTracks: TrackItem[],
  keyPrefix?: string | ((batch: number) => string)
): Promise<CoreProfileOutcome[]> {
  const commands = planReplaceAllCommands(currentOccurrences, newTracks, keyPrefix);
  const outcomes: CoreProfileOutcome[] = [];
  for (const command of commands) {
    outcomes.push((await executeOwnerCommand(client, command)) as CoreProfileOutcome);
  }
  return outcomes;
}
