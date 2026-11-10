import { getFlaggedProfileStore } from './flagged-binding';
import { postRemoveMediaBatches } from './remove-batch';
import type { CoreCatalogOutcome, CoreOwnerClient } from './owner-client';

/**
 * Flag-gated catalog remove action for the Svelte adoption.
 *
 * Favorites/ratings/bookmarks already post through `flagged-queue.ts` and
 * `flagged-details.ts`, but nothing removes a catalog entry: ingested
 * fixtures and scan leftovers could only be deleted from the crude PWA.
 * This module owns the experiment action that closes that gap without
 * opening channels, workers, or storage:
 *
 * - `removeFlaggedMedia` posts one catalog `remove` batch per 256 ids
 *   through `remove-batch.ts` (selection order preserved, worker load
 *   bounded). Callers reset the catalog section to `idle` afterwards so it
 *   re-queries (mirroring the add/favorite/rate refresh).
 *
 * Validation throws before anything posts; results stay caller-local while
 * snapshots update the shared observation for all subscribers.
 */

function requireStore(): NonNullable<ReturnType<typeof getFlaggedProfileStore>> {
  const store = getFlaggedProfileStore();
  if (!store) throw new Error('Profile binding is off: open with ?libzci-profile=1');
  return store;
}

/** Remove catalog entries by media id (one `remove` per 256-id batch). */
export async function removeFlaggedMedia(mediaIds: number[]): Promise<CoreCatalogOutcome[]> {
  const store = requireStore();
  return postRemoveMediaBatches(store.client as CoreOwnerClient, [...mediaIds]);
}
