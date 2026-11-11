import { inferExtension } from '$lib/utils/files';
import type { CatalogSnapshotRow } from './catalog-snapshot';
import type { TrackItem, TrackKind } from '$lib/types';

/**
 * Main-window library panel feed for the A2 shell cutover (part 1: read).
 *
 * Maps core catalog rows to skeletal display `TrackItem`s so the existing
 * panel renders the live core library under the flag without learning core
 * shapes: stable `libzci-media-<id>` ids, titles, centrally inferred
 * extensions with the authoritative core kind (`audio` renders as `stream`),
 * canonical display paths (so folder/format columns and search keep working),
 * artist/album metadata and half-star ratings. Sizes, durations, play counts
 * and last-played read zero/empty until the facade owns richer facts;
 * selection, grouping, search, DnD and context actions stay legacy-bound
 * until the actions slice follows.
 *
 * Only `inLibrary` rows become items (the catalog can also carry
 * non-library entries such as plain File inputs). Pure: no stores, no
 * posting, no audio.
 */

export const LIBRARY_DRIVEN_TRACK_ID_PREFIX = 'libzci-media-';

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
    const item: TrackItem = {
      id: `${LIBRARY_DRIVEN_TRACK_ID_PREFIX}${row.mediaId}`,
      name: row.title,
      extension,
      kind: mapCoreCatalogKind(row.kind),
      size: 0,
      lastModified: 0,
      path: row.displayPath,
      metadata: {
        title: row.title,
        artist: row.artist,
        album: row.album
      }
    };
    if (row.rating !== undefined) item.rating = row.rating;
    items.push(item);
  }
  return items;
}
