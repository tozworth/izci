import { inferExtension } from '$lib/utils/files';
import type { CatalogSnapshotRow } from './catalog-snapshot';
import type { TrackItem, TrackKind } from '$lib/types';

/**
 * Main-window library panel feed for the A2 shell cutover (part 1: read).
 *
 * Maps core catalog rows to display `TrackItem`s so the existing panel
 * renders the live core library under the flag without learning core
 * shapes: stable `libzci-media-<id>` ids, titles, centrally inferred
 * extensions with the authoritative core kind (`audio` renders as `stream`),
 * canonical display paths (so folder/format columns and search keep working),
 * artist/album/genre/year/track/disc metadata, half-star ratings, durations,
 * play counts, last-played, file sizes parsed from the core source revision,
 * and estimated bitrates when size and duration are both known; selection,
 * grouping, search, DnD and context actions stay legacy-bound until the
 * actions slice follows.
 *
 * Only `inLibrary` rows become items (the catalog can also carry
 * non-library entries such as plain File inputs). Pure: no stores, no
 * posting, no audio.
 */

export const LIBRARY_DRIVEN_TRACK_ID_PREFIX = 'libzci-media-';

/**
 * Parse one library panel id back to its catalog media id (`null` for
 * foreign ids). Media ids are positive safe integers without leading zeros;
 * the core validates them again on post, so this stays a syntactic gate for
 * routing display actions.
 */
export function parseCoreMediaId(id: unknown): number | null {
  if (typeof id !== 'string' || !id.startsWith(LIBRARY_DRIVEN_TRACK_ID_PREFIX)) return null;
  const raw = id.slice(LIBRARY_DRIVEN_TRACK_ID_PREFIX.length);
  if (!/^[1-9][0-9]*$/.test(raw)) return null;
  const media = Number(raw);
  return Number.isSafeInteger(media) ? media : null;
}

function mapCoreCatalogKind(kind: CatalogSnapshotRow['kind']): TrackKind {
  switch (kind) {
    case 'module':
      return 'module';
    case 'video':
      return 'video';
    case 'image':
      return 'image';
    case 'audio':
    default:
      return 'stream';
  }
}

export function toLibraryPanelItems(rows: CatalogSnapshotRow[] | null | undefined): TrackItem[] {
  if (!Array.isArray(rows)) return [];
  const items: TrackItem[] = [];
  for (const row of rows) {
    if (!row.inLibrary) continue;
    const extension = inferExtension(row.displayPath);
    const duration = typeof row.durationSeconds === 'number' && Number.isFinite(row.durationSeconds) && row.durationSeconds > 0
      ? row.durationSeconds
      : undefined;
    const size = typeof row.fileSize === 'number' && Number.isSafeInteger(row.fileSize) && row.fileSize > 0
      ? row.fileSize
      : 0;
    const lastModified = typeof row.fileModifiedMs === 'number' && Number.isSafeInteger(row.fileModifiedMs) && row.fileModifiedMs > 0
      ? row.fileModifiedMs
      : 0;
    const item: TrackItem = {
      id: `${LIBRARY_DRIVEN_TRACK_ID_PREFIX}${row.mediaId}`,
      name: row.title,
      extension,
      kind: mapCoreCatalogKind(row.kind),
      size,
      lastModified,
      path: row.displayPath,
      metadata: {
        title: row.title,
        artist: row.artist,
        album: row.album,
        genre: row.genre || undefined,
        year: typeof row.year === 'number' && Number.isSafeInteger(row.year) ? String(row.year) : undefined,
        trackNumber: typeof row.trackNumber === 'number' && Number.isSafeInteger(row.trackNumber) ? String(row.trackNumber) : undefined,
        discNumber: typeof row.discNumber === 'number' && Number.isSafeInteger(row.discNumber) ? String(row.discNumber) : undefined,
        duration,
        bitrate: duration !== undefined && size > 0 ? Math.round((size * 8) / duration / 1000) : undefined,
        playCount: row.playCount > 0 ? row.playCount : undefined,
        lastPlayed: typeof row.lastPlayedMs === 'number' && Number.isFinite(row.lastPlayedMs) && row.lastPlayedMs > 0
          ? row.lastPlayedMs
          : undefined
      }
    };
    if (row.rating !== undefined) item.rating = row.rating;
    items.push(item);
  }
  return items;
}

/**
 * Map favorited core catalog rows to skeletal display `TrackItem`s.
 *
 * Same mapping as `toLibraryPanelItems`, restricted to `inLibrary` rows the
 * user flagged as favorite. Powers the favorites view behind the flag; the
 * favorites actions slice follows later. Pure: no stores, no posting.
 */
export function toFavoritesPanelItems(rows: CatalogSnapshotRow[] | null | undefined): TrackItem[] {
  if (!Array.isArray(rows)) return [];
  return toLibraryPanelItems(rows.filter((row) => row.favorite));
}

/**
 * Parse panel-selected ids back to catalog media ids for action routing.
 * Returns the media ids in selection order, or `null` unless every id is
 * library-driven and at least one is present (mixed/legacy/empty selections
 * stay on the legacy path).
 */
export function parseCoreMediaIds(ids: string[] | null | undefined): number[] | null {
  if (!Array.isArray(ids) || ids.length === 0) return null;
  const mediaIds: number[] = [];
  for (const id of ids) {
    const media = parseCoreMediaId(id);
    if (media === null) return null;
    mediaIds.push(media);
  }
  return mediaIds;
}
