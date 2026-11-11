import { validateSourceReference, type CoreSourceReference } from './source-reference';
import type { CatalogSnapshotRow } from './catalog-snapshot';

/**
 * Catalog source mapping for queue-building (A2 library/favorites
 * add-to-queue). Appends reuse the catalog entry's own source reference —
 * mirroring the crude PWA `Append to Queue` button (`sources: [row.source]`)
 * — so the queued occurrence resolves through the same capability/native
 * grant as the library entry instead of a synthetic ephemeral copy.
 * Pure: no stores, no posting, no audio.
 */

/** Map one catalog snapshot row to its queue-append source reference. */
export function catalogSourceForRow(row: CatalogSnapshotRow): CoreSourceReference {
  const source: CoreSourceReference = {
    key: row.sourceKey,
    kind: row.sourceKind,
    locator: row.locator,
    display_path: row.displayPath
  };
  validateSourceReference(source);
  return source;
}

/**
 * Join selected media ids to appendable sources in selection order.
 * Unknown ids and images never enter the queue (mirroring the legacy
 * add-to-queue image filter); returns `null` when nothing appendable
 * remains so callers fall through to the legacy path.
 */
export function catalogAppendSources(
  rows: CatalogSnapshotRow[] | null | undefined,
  mediaIds: number[]
): CoreSourceReference[] | null {
  if (!Array.isArray(rows)) return null;
  const byMedia = new Map(rows.map((row) => [row.mediaId, row]));
  const sources: CoreSourceReference[] = [];
  for (const media of mediaIds) {
    const row = byMedia.get(media);
    if (!row || row.kind === 'image') continue;
    sources.push(catalogSourceForRow(row));
  }
  return sources.length > 0 ? sources : null;
}
