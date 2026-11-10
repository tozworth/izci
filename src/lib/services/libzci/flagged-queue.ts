import { getFlaggedProfileStore } from './flagged-binding';
import { postNavigationCommand } from './queue-navigation-map';
import {
  postOrderEditCommand,
  postRandomizeMoves,
  type RandomSource
} from './queue-order-edit-map';
import { postUserFactCommand } from './user-facts-map';
import type { CoreCatalogOutcome, CoreOwnerClient, CoreProfileOutcome } from './owner-client';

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
 * - `removeFlaggedOccurrence` / `shuffleFlaggedQueue(order, random?)` plan
 *   through `queue-order-edit-map.ts` (single remove plus the Fisher-Yates
 *   shuffle composer over the caller-supplied live occurrence order);
 * - `favoriteFlaggedMedia` / `rateFlaggedMedia` post through
 *   `user-facts-map.ts` (half-star steps, `undefined` clears).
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

/** Delete one queue occurrence. */
export async function removeFlaggedOccurrence(occurrence: number): Promise<CoreProfileOutcome> {
  const store = requireStore();
  return postOrderEditCommand(store.client as CoreOwnerClient, { action: 'remove', occurrence });
}

/** Shuffle the queue in place over the caller-supplied live occurrence order. */
export async function shuffleFlaggedQueue(
  order: number[],
  random?: RandomSource
): Promise<CoreProfileOutcome[]> {
  const store = requireStore();
  return postRandomizeMoves(store.client as CoreOwnerClient, order, random);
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
