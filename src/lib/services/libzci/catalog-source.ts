import { validateSourceReference, type CoreSourceReference } from './source-reference';
import type { CatalogSnapshotRow } from './catalog-snapshot';
import type { QueueSnapshotRow } from './queue-snapshot';
import { parseCoreMediaId } from './library-panel-feed';
import { parseCoreDrivenTrackId } from './queue-track-adapter';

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

/**
 * Join selected queue occurrences to catalog media ids in selection order.
 * Queue appends reuse the catalog entry's source verbatim, so a queued
 * occurrence resolves through the same source key as its catalog entry;
 * this joins occurrence -> source key -> media for per-media queue actions
 * (favorite/rate) without touching legacy collections.
 * Returns `null` unless every occurrence maps to a catalog media
 * (unknown sources, missing catalog rows, or empty selections fall through).
 */
export function mediaIdsForOccurrences(
  queueRows: QueueSnapshotRow[] | null | undefined,
  catalogRows: CatalogSnapshotRow[] | null | undefined,
  occurrences: number[]
): number[] | null {
  if (!Array.isArray(queueRows) || !Array.isArray(catalogRows) || occurrences.length === 0) return null;
  const sourceKeyByOccurrence = new Map<number, string>();
  for (const row of queueRows) {
    const key = row.source?.key;
    if (typeof key === 'string' && key.length > 0) sourceKeyByOccurrence.set(row.occurrenceId, key);
  }
  const mediaBySourceKey = new Map(catalogRows.map((row) => [row.sourceKey, row.mediaId]));
  const mediaIds: number[] = [];
  for (const occurrence of occurrences) {
    const sourceKey = sourceKeyByOccurrence.get(occurrence);
    const media = sourceKey !== undefined ? mediaBySourceKey.get(sourceKey) : undefined;
    if (media === undefined) return null;
    mediaIds.push(media);
  }
  return mediaIds.length > 0 ? mediaIds : null;
}

/**
 * Resolve any panel track id to its catalog media id (`null` for legacy ids
 * and unmapped occurrences). Library rows carry the id directly; queue rows
 * join occurrence -> source key -> media. Single choke point for core content
 * reads (lyrics, artwork, thumbnails) so future callers cannot drift on join
 * order. Pure: no stores, no posting.
 */
export function resolveCoreMediaIdForTrackId(
  id: unknown,
  queueRows: QueueSnapshotRow[] | null | undefined,
  catalogRows: CatalogSnapshotRow[] | null | undefined
): number | null {
  const direct = parseCoreMediaId(id);

  if (direct !== null) {
    return direct;
  }

  const occurrence = parseCoreDrivenTrackId(id);

  if (occurrence === null) {
    return null;
  }

  return mediaIdsForOccurrences(queueRows, catalogRows, [occurrence])?.[0] ?? null;
}

/**
 * Favorite/rating facts for one queue occurrence, joined through its catalog
 * media (occurrence -> source key -> media). Powers now-playing presentation
 * and per-track actions for core-driven playing tracks without touching
 * legacy collections. Returns `null` unless the occurrence maps to exactly
 * one catalog row (unknown sources, missing rows, or empty inputs fall
 * through to the legacy path).
 */
export interface PlayingCoreFacts {
  favorite: boolean;
  rating: number | undefined;
  /** Joined catalog media id for panel-id mapping (`libzci-media-<media>`). */
  media: number;
}

export function playingFactsForOccurrence(
  queueRows: QueueSnapshotRow[] | null | undefined,
  catalogRows: CatalogSnapshotRow[] | null | undefined,
  occurrence: number
): PlayingCoreFacts | null {
  if (!Array.isArray(catalogRows)) return null;
  const mediaIds = mediaIdsForOccurrences(queueRows, catalogRows, [occurrence]);
  const media = mediaIds?.[0];
  if (media === undefined) return null;
  const row = catalogRows.find((candidate) => candidate.mediaId === media);
  if (!row) return null;
  return { favorite: row.favorite === true, rating: row.rating, media };
}
