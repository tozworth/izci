import { inferExtension, inferKind } from '$lib/utils/files';
import { CORE_DRIVEN_TRACK_ID_PREFIX, parseCoreDrivenTrackId } from './queue-track-adapter';
import type { QueueSnapshotRow } from './queue-snapshot';
import type { TrackItem, TrackKind } from '$lib/types';

/**
 * Main-window queue panel feed for the A2 shell cutover (part 1: read).
 *
 * Maps joined core queue rows to skeletal display `TrackItem`s so the
 * existing panel renders the live core queue under the flag without learning
 * core shapes: stable `libzci-occurrence-<id>` ids (shared with the
 * transport adapter, so the current marker and activation agree), titles,
 * centrally inferred extension/kind (unknown extensions fall back to
 * `stream`, where the engine rejects loudly through the failure policy
 * instead of stalling), and the canonical display path. Sizes/durations are
 * unknown document-side (core rows carry none), so panel totals read zero
 * until the facade owns richer catalog facts; selection, search, DnD and
 * context actions stay legacy-bound until the actions slice follows.
 *
 * Pure: no stores, no posting, no audio.
 */

export function toQueuePanelItems(rows: QueueSnapshotRow[] | null | undefined): TrackItem[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => {
    const extension = inferExtension(row.displayPath);
    const kind: TrackKind = inferKind(extension) ?? 'stream';
    const item: TrackItem = {
      id: `${CORE_DRIVEN_TRACK_ID_PREFIX}${row.occurrenceId}`,
      name: row.title,
      extension,
      kind,
      size: 0,
      lastModified: 0,
      path: row.displayPath
    };
    if (typeof row.subsong === 'number' && Number.isSafeInteger(row.subsong) && row.subsong >= 0) {
      item.subsong = row.subsong;
    }
    return item;
  });
}

/**
 * Parse panel-selected ids back to queue occurrences for action routing.
 * Returns the occurrences in selection order, or `null` unless every id is
 * core-driven and at least one is present (mixed/legacy/empty selections
 * stay on the legacy path).
 */
export function parseCoreOccurrenceIds(ids: string[] | null | undefined): number[] | null {
  if (!Array.isArray(ids) || ids.length === 0) return null;
  const occurrences: number[] = [];
  for (const id of ids) {
    const occurrence = parseCoreDrivenTrackId(id);
    if (occurrence === null) return null;
    occurrences.push(occurrence);
  }
  return occurrences;
}
