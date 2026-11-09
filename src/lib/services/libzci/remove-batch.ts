import {
  buildRemoveMediaCommand,
  CATALOG_MAX_REMOVE_BATCH,
  type CoreCatalogCommand
} from './catalog-commands';

/**
 * Remove batch splitter for bulk library deletes.
 *
 * Core accepts `1..256` media ids per catalog `remove` command; larger
 * multi-select deletes would fail worker-side after passing document
 * validation — the same drift class fixed for `add` (eighty-seventh slice),
 * ingest (hundred-ninth) and queue `append` (hundred-fourteenth). This module
 * pins the pure splitter so bulk deletes fail fast into right-sized
 * validated commands before workers or SQL:
 *
 * - greedy fill in selection order (stable retries keep stable batching);
 * - every emitted batch revalidates through `buildRemoveMediaCommand`.
 *
 * Nothing here queries, opens workers, or writes SQL.
 */

/** Split media ids into validated catalog `remove` commands (count-capped, in order). */
export function splitRemoveMediaBatches(mediaIds: number[]): CoreCatalogCommand[] {
  if (!Array.isArray(mediaIds) || mediaIds.length === 0) {
    throw new Error(`Invalid remove batch: expected 1..${CATALOG_MAX_REMOVE_BATCH} media ids`);
  }
  const batches: CoreCatalogCommand[] = [];
  for (let offset = 0; offset < mediaIds.length; offset += CATALOG_MAX_REMOVE_BATCH) {
    batches.push(buildRemoveMediaCommand(mediaIds.slice(offset, offset + CATALOG_MAX_REMOVE_BATCH)));
  }
  return batches;
}
