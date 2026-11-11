import { getFlaggedProfileStore } from './flagged-binding';
import { postCheckpointCommand } from './checkpoint-schedule';
import { postNavigationCommand } from './queue-navigation-map';
import {
  postOrderEditCommand,
  postRandomizeMoves,
  postReplaceAll,
  type RandomSource
} from './queue-order-edit-map';
import { postSourceAppendBatches } from './append-batch';
import { postUpNextBatch, postUpNextCommand } from './queue-upnext-map';
import { postUserFactCommand } from './user-facts-map';
import type { CoreCatalogOutcome, CoreOwnerClient, CoreProfileOutcome } from './owner-client';
import type { CoreSourceReference } from './queue-commands';

/**
 * Flag-gated queue + user-facts actions for the Svelte adoption.
 *
 * `flagged-scan.ts` covers folder/scan experiment actions, but the live
 * queue was read-only from every Svelte realm: navigation (start/next/
 * previous), order edits (remove/shuffle), and per-media facts (favorite/
 * rate) had pinned intent→command→outcome paths with no live caller. This
 * module owns the experiment actions that close that loop without opening
 * channels, workers, or storage:
 *
 * - `playFlaggedOccurrence` / `nextFlaggedTrack` /
 *   `previousFlaggedTrack(positionSeconds)` plan through
 *   `queue-navigation-map.ts` (manual `next` never takes the Ended path;
 *   `previous` carries the timeline position so core applies its own
 *   restart-vs-step policy);
 * - `removeFlaggedOccurrence` / `moveFlaggedOccurrence(occurrence, index)` /
 *   `shuffleFlaggedQueue(order, random?)` / `clearFlaggedQueue(order)` plan
 *   through `queue-order-edit-map.ts` (single remove, single move to a
 *   zero-based index, the Fisher-Yates shuffle composer, and the remove-all
 *   replacement over caller-supplied live occurrence orders);
 * - `reportFlaggedPosition(positionSeconds, subsong?)` posts an event-edge
 *   checkpoint through `checkpoint-schedule.ts` so the core load carries the
 *   reported position across reloads;
 * - `favoriteFlaggedMedia` / `rateFlaggedMedia` post through
 *   `user-facts-map.ts` (half-star steps, `undefined` clears);
 * - `queueFlaggedNext` / `queueFlaggedNextBatch` / `clearFlaggedQueue`
 *   post through `queue-upnext-map.ts` (one `up_next` per occurrence in add
 *   order, `clear_up_next` for the whole list; the snapshot `up_next` array
 *   stays the single rendered order).
  * - `appendFlaggedSources(sources)` posts catalog sources as new occurrences
  *   through `append-batch.ts` (library/favorites add-to-queue);
 *
 * All post through `executeOwnerCommand`, so validation throws before
 * anything reaches the channel. Results stay caller-local; snapshots update
 * the shared observation for all subscribers.
 */

function requireStore(): NonNullable<ReturnType<typeof getFlaggedProfileStore>> {
  const store = getFlaggedProfileStore();
  if (!store) throw new Error('Profile binding is off: open with ?libzci-profile=1');
  return store;
}

/** Start one queue occurrence (tap/double-click). */
export async function playFlaggedOccurrence(occurrence: number): Promise<CoreProfileOutcome> {
  const store = requireStore();
  return postNavigationCommand(store.client as CoreOwnerClient, { action: 'start', occurrence });
}

/** Step to the next queue item (manual path, never the Ended advance). */
export async function nextFlaggedTrack(): Promise<CoreProfileOutcome> {
  const store = requireStore();
  return postNavigationCommand(store.client as CoreOwnerClient, { action: 'next' });
}

/** Step to the previous item (or restart it per core policy at this position). */
export async function previousFlaggedTrack(positionSeconds = 0): Promise<CoreProfileOutcome> {
  const store = requireStore();
  return postNavigationCommand(store.client as CoreOwnerClient, { action: 'previous', positionSeconds });
}

/** Report the current timeline position (event edge: seek/pause/stop). */
export async function reportFlaggedPosition(
  positionSeconds: number,
  subsong: number | null = null
): Promise<CoreProfileOutcome> {
  const store = requireStore();
  return postCheckpointCommand(store.client as CoreOwnerClient, positionSeconds, subsong);
}

/** Replace the live queue with nothing (clear). */
export async function clearFlaggedQueueAll(order: number[]): Promise<CoreProfileOutcome[]> {
  const store = requireStore();
  return postReplaceAll(store.client as CoreOwnerClient, order, []);
}

/** Delete one queue occurrence. */
export async function removeFlaggedOccurrence(occurrence: number): Promise<CoreProfileOutcome> {
  const store = requireStore();
  return postOrderEditCommand(store.client as CoreOwnerClient, { action: 'remove', occurrence });
}

/** Move one queue occurrence to a zero-based queue index. */
export async function moveFlaggedOccurrence(
  occurrence: number,
  index: number
): Promise<CoreProfileOutcome> {
  const store = requireStore();
  return postOrderEditCommand(store.client as CoreOwnerClient, { action: 'move', occurrence, index });
}

/** Shuffle the queue in place over the caller-supplied live occurrence order. */
export async function shuffleFlaggedQueue(
  order: number[],
  random?: RandomSource
): Promise<CoreProfileOutcome[]> {
  const store = requireStore();
  return postRandomizeMoves(store.client as CoreOwnerClient, order, random);
}

/** Queue one occurrence to play next. */
export async function queueFlaggedNext(occurrence: number): Promise<CoreProfileOutcome> {
  const store = requireStore();
  return postUpNextCommand(store.client as CoreOwnerClient, { action: 'queueNext', occurrence });
}

/** Queue several occurrences to play next, in order. */
export async function queueFlaggedNextBatch(occurrences: number[]): Promise<CoreProfileOutcome[]> {
  const store = requireStore();
  return postUpNextBatch(store.client as CoreOwnerClient, occurrences);
}

/** Append catalog sources as new queue occurrences (library/favorites add-to-queue). */
export async function appendFlaggedSources(sources: CoreSourceReference[]): Promise<CoreProfileOutcome[]> {
  const store = requireStore();
  return postSourceAppendBatches(store.client as CoreOwnerClient, [...sources]);
}

/** Drop the whole queued play-next list. */
export async function clearFlaggedQueue(): Promise<CoreProfileOutcome> {
  const store = requireStore();
  return postUpNextCommand(store.client as CoreOwnerClient, { action: 'clearQueued' });
}

/** Set or clear one media's favorite flag. */
export async function favoriteFlaggedMedia(
  media: number,
  favorite: boolean,
  subsong: number | null = null
): Promise<CoreCatalogOutcome> {
  const store = requireStore();
  return postUserFactCommand(store.client as CoreOwnerClient, { action: 'favorite', media, subsong, favorite });
}

/** Rate one media in half-star steps (`undefined` clears). */
export async function rateFlaggedMedia(
  media: number,
  rating: number | undefined,
  subsong: number | null = null
): Promise<CoreCatalogOutcome> {
  const store = requireStore();
  return postUserFactCommand(store.client as CoreOwnerClient, { action: 'rate', media, subsong, rating });
}
