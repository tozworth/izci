/**
 * Read-only probe of the core catalog page contract for the future Svelte
 * catalog facade. Pins the JSON shape published by core
 * (`WebProfile.catalog_query`, as consumed by the crude `catalogView`) and
 * maps it to a render-ready view. Mutations, scans, and persistence stay open
 * A2 work; nothing here writes.
 */

import type { CoreSourceKind } from './source-reference';

export type CoreCatalogKind = 'audio' | 'module' | 'video' | 'image';

export interface CoreCatalogFacts {
  favorite: boolean;
  /** Half-star steps 0..10; 0 clears the rating. */
  rating: number;
  play_count: number;
  last_played_ms: number | null;
}

export interface CoreCatalogRow {
  id: number;
  kind: CoreCatalogKind;
  in_library: boolean;
  /** Opaque size/mtime or provider revision (`${size}:${mtime}` for probed files). */
  source_revision?: string;
  source: {
    key: string;
    kind: 'native_path' | 'browser_handle' | 'ephemeral';
    locator: string;
    display_path: string;
  };
  metadata: {
    title: string;
    artist: string;
    album: string;
    genre?: string;
    year?: number | null;
    track?: number | null;
    disc?: number | null;
    duration_seconds: number | null;
  };
  facts: CoreCatalogFacts;
}

export interface CoreCatalogPage {
  revision: number;
  total: number;
  rows: CoreCatalogRow[];
}

export interface CatalogSnapshotRow {
  mediaId: number;
  title: string;
  artist: string;
  album: string;
  genre?: string;
  /** Calendar year (`null` when the core probe reported none). */
  year?: number | null;
  /** Track number within the release (`null` when unknown). */
  trackNumber?: number | null;
  /** Disc number (`null` when unknown). */
  discNumber?: number | null;
  kind: CoreCatalogKind;
  inLibrary: boolean;
  favorite: boolean;
  /** Svelte half-star rating 0.5..5; undefined when core rating is 0 (cleared). */
  rating: number | undefined;
  playCount: number;
  /** Track duration in seconds (`null` when the core probe reported none). */
  durationSeconds: number | null;
  /** Last-played wall time in ms (`null` when never played). Optional until callers adopt it. */
  lastPlayedMs?: number | null;
  /** Canonical core display path (source display path, falling back to the title fallback). */
  displayPath: string;
  /** False for plain File inputs and unknown sources: not restorable. */
  restorable: boolean;
  /** Opaque core source revision (`${size}:${mtime}` for probed files). */
  sourceRevision?: string;
  /** File size in bytes parsed from `source_revision` (0 when absent/unparseable). */
  fileSize?: number;
  /** Modification ms epoch parsed from `source_revision` (0 when absent/unparseable). */
  fileModifiedMs?: number;
  /** Opaque core source key for queue appends (references the catalog entry). */
  sourceKey: string;
  /** Source kind for queue appends (`browser_handle` restores via capabilities). */
  sourceKind: CoreSourceKind;
  /** Read locator for queue appends (capability key, native URI, or reference key). */
  locator: string;
}

export interface CatalogSnapshotView {
  revision: number;
  total: number;
  rows: CatalogSnapshotRow[];
}

/** Validate a core catalog page before feeding it to the facade. */
export function validateCatalogPage(page: CoreCatalogPage): void {
  if (typeof page !== 'object' || page === null) throw new Error('Invalid catalog page: expected an object');
  if (!Number.isSafeInteger(page.revision) || page.revision < 0) {
    throw new Error(`Invalid catalog page revision: ${String(page.revision)}`);
  }
  if (!Number.isSafeInteger(page.total) || page.total < 0) {
    throw new Error(`Invalid catalog page total: ${String(page.total)}`);
  }
  if (!Array.isArray(page.rows)) throw new Error('Invalid catalog page rows: expected an array');
  for (const row of page.rows) validateCatalogRow(row);
}

function validateCatalogRow(row: CoreCatalogRow): void {
  if (typeof row !== 'object' || row === null) throw new Error('Invalid catalog row: expected an object');
  if (!Number.isSafeInteger(row.id) || row.id <= 0) {
    throw new Error(`Invalid catalog row id: ${String(row.id)}`);
  }
  if (row.kind !== 'audio' && row.kind !== 'module' && row.kind !== 'video' && row.kind !== 'image') {
    throw new Error(`Invalid catalog row kind: ${String(row.kind)}`);
  }
  if (typeof row.in_library !== 'boolean') throw new Error('Invalid catalog row in_library: expected boolean');
  const source = row.source;
  if (typeof source !== 'object' || source === null) throw new Error('Invalid catalog row source: expected an object');
  for (const field of ['key', 'locator', 'display_path'] as const) {
    if (typeof source[field] !== 'string' || source[field].length === 0 || source[field].includes('\0')) {
      throw new Error(`Invalid catalog row source ${field}: expected non-empty text without NUL`);
    }
  }
  if (source.kind !== 'native_path' && source.kind !== 'browser_handle' && source.kind !== 'ephemeral') {
    throw new Error(`Invalid catalog row source kind: ${String(source.kind)}`);
  }
  if (row.source_revision !== undefined) {
    if (typeof row.source_revision !== 'string' || row.source_revision.includes('\0')) {
      throw new Error('Invalid catalog row source_revision: expected text without NUL');
    }
  }
  const metadata = row.metadata;
  if (typeof metadata !== 'object' || metadata === null) throw new Error('Invalid catalog row metadata: expected an object');
  for (const field of ['title', 'artist', 'album'] as const) {
    if (typeof metadata[field] !== 'string' || metadata[field].includes('\0')) {
      throw new Error(`Invalid catalog row metadata ${field}: expected text without NUL`);
    }
  }
  if (metadata.genre !== undefined && (typeof metadata.genre !== 'string' || metadata.genre.includes('\0'))) {
    throw new Error('Invalid catalog row metadata genre: expected text without NUL');
  }
  for (const field of ['year', 'track', 'disc'] as const) {
    const value = metadata[field];
    if (value !== undefined && value !== null && (!Number.isSafeInteger(value) || value < 0)) {
      throw new Error(`Invalid catalog row metadata ${field}: ${String(value)}`);
    }
  }
  if (
    metadata.duration_seconds !== null &&
    (typeof metadata.duration_seconds !== 'number' || !Number.isFinite(metadata.duration_seconds) || metadata.duration_seconds < 0)
  ) {
    throw new Error(`Invalid catalog row duration: ${String(metadata.duration_seconds)}`);
  }
  const facts = row.facts;
  if (typeof facts !== 'object' || facts === null) throw new Error('Invalid catalog row facts: expected an object');
  if (typeof facts.favorite !== 'boolean') throw new Error('Invalid catalog row favorite: expected boolean');
  if (!Number.isSafeInteger(facts.rating) || facts.rating < 0 || facts.rating > 10) {
    throw new Error(`Invalid catalog row rating: ${String(facts.rating)}`);
  }
  if (!Number.isSafeInteger(facts.play_count) || facts.play_count < 0) {
    throw new Error(`Invalid catalog row play_count: ${String(facts.play_count)}`);
  }
  if (facts.last_played_ms !== null && (!Number.isSafeInteger(facts.last_played_ms) || facts.last_played_ms < 0)) {
    throw new Error(`Invalid catalog row last_played_ms: ${String(facts.last_played_ms)}`);
  }
}

/**
 * True when the view must re-render: first observation or a newer core
 * revision. Mirrors the queue revision guard so both shells skip stale work.
 */
export function isCatalogSnapshotStale(
  lastRenderedRevision: number | null,
  page: CoreCatalogPage
): boolean {
  return lastRenderedRevision === null || page.revision !== lastRenderedRevision;
}

/** Map a core rating (0..10 half-star steps) to the Svelte rating domain. */
export function toSvelteRating(coreRating: number): number | undefined {
  if (!Number.isSafeInteger(coreRating) || coreRating <= 0) return undefined;
  const clamped = Math.min(coreRating, 10);
  return clamped / 2;
}

export interface FileVersion {
  /** File size in bytes (0 when the revision carries none). */
  fileSize: number;
  /**
   * Modification time in ms epoch (0 when the revision carries none or the
   * value exceeds safe-integer range, e.g. native nanosecond revisions —
   * still deterministic per revision string, matched by the size tier).
   */
  fileModifiedMs: number;
}

/**
 * Parse the file version from an opaque core `source_revision`
 * (`${size}:${mtime}`). Browser revisions carry ms-epoch mtimes (matching
 * `File.lastModified`, so versioned file keys line up exactly); native
 * revisions carry nanosecond mtimes that cannot survive a JS number, so
 * only the size half is kept and the size tier covers the domain split.
 */
export function parseSourceRevision(sourceRevision: string | undefined): FileVersion {
  if (typeof sourceRevision !== 'string') return { fileSize: 0, fileModifiedMs: 0 };
  const [sizeRaw, mtimeRaw] = sourceRevision.split(':');
  const size = Number(sizeRaw);
  const mtime = Number(mtimeRaw);
  return {
    fileSize: Number.isSafeInteger(size) && size > 0 ? size : 0,
    fileModifiedMs: Number.isSafeInteger(mtime) && mtime > 0 ? mtime : 0
  };
}

/** Join catalog rows into render rows without touching any Svelte store. */
export function toCatalogSnapshotView(page: CoreCatalogPage): CatalogSnapshotView {
  const rows = page.rows.map((row) => {
    const title = row.metadata.title.trim() || row.source.display_path || `media #${row.id}`;
    const sourceRevision = typeof row.source_revision === 'string' ? row.source_revision : '';
    const version = parseSourceRevision(sourceRevision);
    return {
      mediaId: row.id,
      title,
      artist: row.metadata.artist,
      album: row.metadata.album,
      genre: typeof row.metadata.genre === 'string' ? row.metadata.genre : '',
      year: row.metadata.year ?? null,
      trackNumber: row.metadata.track ?? null,
      discNumber: row.metadata.disc ?? null,
      kind: row.kind,
      inLibrary: row.in_library,
      favorite: row.facts.favorite,
      rating: toSvelteRating(row.facts.rating),
      playCount: Math.max(0, Math.trunc(row.facts.play_count)),
      durationSeconds: row.metadata.duration_seconds,
      lastPlayedMs: row.facts.last_played_ms,
      displayPath: row.source.display_path || title,
      sourceKey: row.source.key,
      sourceKind: row.source.kind,
      locator: row.source.locator,
      sourceRevision,
      fileSize: version.fileSize,
      fileModifiedMs: version.fileModifiedMs,
      restorable: row.source.kind === 'browser_handle'
    } satisfies CatalogSnapshotRow;
  });
  return { revision: page.revision, total: page.total, rows };
}
