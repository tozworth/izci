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
  const metadata = row.metadata;
  if (typeof metadata !== 'object' || metadata === null) throw new Error('Invalid catalog row metadata: expected an object');
  for (const field of ['title', 'artist', 'album'] as const) {
    if (typeof metadata[field] !== 'string' || metadata[field].includes('\0')) {
      throw new Error(`Invalid catalog row metadata ${field}: expected text without NUL`);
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

/** Join catalog rows into render rows without touching any Svelte store. */
export function toCatalogSnapshotView(page: CoreCatalogPage): CatalogSnapshotView {
  const rows = page.rows.map((row) => {
    const title = row.metadata.title.trim() || row.source.display_path || `media #${row.id}`;
    return {
      mediaId: row.id,
      title,
      artist: row.metadata.artist,
      album: row.metadata.album,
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
      restorable: row.source.kind === 'browser_handle'
    } satisfies CatalogSnapshotRow;
  });
  return { revision: page.revision, total: page.total, rows };
}
