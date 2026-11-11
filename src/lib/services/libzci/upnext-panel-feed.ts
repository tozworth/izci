import { toQueuePanelItems } from './queue-panel-feed';
import { parseCoreDrivenTrackId } from './queue-track-adapter';
import type { CatalogSnapshotRow } from './catalog-snapshot';
import type { QueueSnapshotRow } from './queue-snapshot';
import type { TrackItem } from '$lib/types';

/**
 * Core Up Next panel feed for the A2 shell cutover (part 1: read).
 *
 * The main-window Up Next panel renders legacy `up-next` store entries
 * resolved against the legacy queue. Behind the flag the legacy queue stays
 * empty while core owns both the queue and the queued `up_next` order, so the
 * panel reads empty even though core has queued content. This module maps the
 * live core `up_next` occurrence list to display `TrackItem`s in queued order
 * by reusing the queue panel mapping (stable `libzci-occurrence-<id>` ids, so
 * activation and the current marker agree) and dropping ids with no live queue
 * row (pruned, mirroring the legacy `upNext.prune` behavior).
 *
 * Pure: no stores, no posting, no audio.
 */

export function toUpNextPanelItems(
  upNext: number[] | null | undefined,
  queueRows: QueueSnapshotRow[] | null | undefined,
  catalogRows: CatalogSnapshotRow[] | null | undefined = null
): TrackItem[] {
  if (!Array.isArray(upNext) || upNext.length === 0) return [];
  if (!Array.isArray(queueRows) || queueRows.length === 0) return [];
  const itemsByOccurrence = new Map<number, TrackItem>();
  for (const item of toQueuePanelItems(queueRows, catalogRows ?? null)) {
    const occurrence = parseCoreDrivenTrackId(item.id);
    if (occurrence !== null && !itemsByOccurrence.has(occurrence)) {
      itemsByOccurrence.set(occurrence, item);
    }
  }
  const items: TrackItem[] = [];
  for (const occurrence of upNext) {
    const item = itemsByOccurrence.get(occurrence);
    if (item) items.push(item);
  }
  return items;
}
