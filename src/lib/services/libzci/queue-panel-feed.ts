import { inferExtension, inferKind } from '$lib/utils/files';
import { CORE_DRIVEN_TRACK_ID_PREFIX, parseCoreDrivenTrackId } from './queue-track-adapter';
import type { CatalogSnapshotRow } from './catalog-snapshot';
import type { QueueSnapshotRow } from './queue-snapshot';
import type { TrackItem, TrackKind } from '$lib/types';

/**
 * Main-window queue panel feed for the A2 shell cutover (part 1: read).
 *
 * Maps joined core queue rows to display `TrackItem`s so the
 * existing panel renders the live core queue under the flag without learning
 * core shapes: stable `libzci-occurrence-<id>` ids (shared with the
 * transport adapter, so the current marker and activation agree), titles,
 * centrally inferred extension/kind (unknown extensions fall back to
 * `stream`, where the engine rejects loudly through the failure policy
 * instead of stalling), the canonical display path, and durations plus
 * artist/album/genre/year/track/disc/rating/play-count/last-played/size/
 * bitrate facts joined from the live catalog by source key (absent without
 * a catalog snapshot, so panel totals and fact columns read zero until the
 * catalog lands). Selection, search, DnD and context actions stay
 * legacy-bound until the actions slice follows.
 *
 * Pure: no stores, no posting, no audio.
 */

export function toQueuePanelItems(
  rows: QueueSnapshotRow[] | null | undefined,
  catalogRows: CatalogSnapshotRow[] | null | undefined = null
): TrackItem[] {
  if (!Array.isArray(rows)) return [];
  const factsBySourceKey = Array.isArray(catalogRows)
    ? new Map(catalogRows.map((row) => [row.sourceKey, row] as const))
    : null;
  return rows.map((row) => {
    const extension = inferExtension(row.displayPath);
    const kind: TrackKind = inferKind(extension) ?? 'stream';
    const facts = factsBySourceKey?.get(row.source?.key ?? '');
    const fileSize = typeof facts?.fileSize === 'number' && Number.isSafeInteger(facts.fileSize) && facts.fileSize > 0
      ? facts.fileSize
      : 0;
    const fileModifiedMs = typeof facts?.fileModifiedMs === 'number' && Number.isSafeInteger(facts.fileModifiedMs) && facts.fileModifiedMs > 0
      ? facts.fileModifiedMs
      : 0;
    const item: TrackItem = {
      id: `${CORE_DRIVEN_TRACK_ID_PREFIX}${row.occurrenceId}`,
      name: row.title,
      extension,
      kind,
      size: fileSize,
      lastModified: fileModifiedMs,
      path: row.displayPath
    };

    if (facts) {
      const duration = facts.durationSeconds;
      const metadata: NonNullable<TrackItem['metadata']> = {};

      if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
        metadata.duration = duration;
        if (fileSize > 0) metadata.bitrate = Math.round((fileSize * 8) / duration / 1000);
      }

      metadata.artist = facts.artist;
      metadata.album = facts.album;
      if (facts.genre) metadata.genre = facts.genre;
      if (typeof facts.year === 'number' && Number.isSafeInteger(facts.year)) metadata.year = String(facts.year);
      if (typeof facts.trackNumber === 'number' && Number.isSafeInteger(facts.trackNumber)) {
        metadata.trackNumber = String(facts.trackNumber);
      }
      if (typeof facts.discNumber === 'number' && Number.isSafeInteger(facts.discNumber)) {
        metadata.discNumber = String(facts.discNumber);
      }

      if (facts.playCount > 0) {
        metadata.playCount = facts.playCount;
      }

      if (
        typeof facts.lastPlayedMs === 'number' &&
        Number.isFinite(facts.lastPlayedMs) &&
        facts.lastPlayedMs > 0
      ) {
        metadata.lastPlayed = facts.lastPlayedMs;
      }

      item.metadata = metadata;

      if (facts.rating !== undefined) {
        item.rating = facts.rating;
      }
    }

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
