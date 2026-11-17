import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import {
  parseSourceRevision,
  isCatalogSnapshotStale,
  toCatalogSnapshotView,
  toSvelteRating,
  validateCatalogPage,
  type CoreCatalogPage
} from './catalog-snapshot';
import { createCoreCatalogFacade } from './catalog-facade';

const page: CoreCatalogPage = {
  revision: 11,
  total: 2,
  rows: [
    {
      id: 1,
      kind: 'audio',
      in_library: true,
      source_revision: '4800000:1720000000000',
      source: { key: 'a', kind: 'browser_handle', locator: 'fs:a', display_path: '/music/one.mp3' },
      metadata: { title: 'One', artist: 'Artist', album: 'Album', genre: 'Rock', year: 1999, track: 3, disc: 1, duration_seconds: 180 },
      facts: { favorite: true, rating: 9, play_count: 3, last_played_ms: 123 }
    },
    {
      id: 2,
      kind: 'audio',
      in_library: false,
      source: { key: 'b', kind: 'ephemeral', locator: 'blob:b', display_path: 'plain.ogg' },
      metadata: { title: '', artist: '', album: '', duration_seconds: null },
      facts: { favorite: false, rating: 0, play_count: 0, last_played_ms: null }
    }
  ]
};

describe('core catalog snapshot probe', () => {
  it('maps ratings and restorable flags', () => {
    expect(toSvelteRating(0)).toBeUndefined();
    expect(toSvelteRating(9)).toBe(4.5);
    expect(toSvelteRating(10)).toBe(5);

    const view = toCatalogSnapshotView(page);
    expect(view.revision).toBe(11);
    expect(view.total).toBe(2);
    expect(view.rows).toEqual([
      {
        mediaId: 1,
        title: 'One',
        artist: 'Artist',
        album: 'Album',
        genre: 'Rock',
        year: 1999,
        trackNumber: 3,
        discNumber: 1,
        kind: 'audio',
        inLibrary: true,
        favorite: true,
        rating: 4.5,
        playCount: 3,
        durationSeconds: 180,
        lastPlayedMs: 123,
        displayPath: '/music/one.mp3',
        sourceKey: 'a',
        sourceKind: 'browser_handle',
        locator: 'fs:a',
        sourceRevision: '4800000:1720000000000',
        fileSize: 4800000,
        fileModifiedMs: 1720000000000,
        restorable: true
      },
      {
        mediaId: 2,
        title: 'plain.ogg',
        artist: '',
        album: '',
        genre: '',
        year: null,
        trackNumber: null,
        discNumber: null,
        kind: 'audio',
        inLibrary: false,
        favorite: false,
        rating: undefined,
        playCount: 0,
        durationSeconds: null,
        lastPlayedMs: null,
        displayPath: 'plain.ogg',
        sourceKey: 'b',
        sourceKind: 'ephemeral',
        locator: 'blob:b',
        sourceRevision: '',
        fileSize: 0,
        fileModifiedMs: 0,
        restorable: false
      }
    ]);
  });

  it('guards re-renders on the core revision', () => {
    expect(isCatalogSnapshotStale(null, page)).toBe(true);
    expect(isCatalogSnapshotStale(11, page)).toBe(false);
    expect(isCatalogSnapshotStale(10, { ...page, revision: 12 })).toBe(true);
  });

  it('ignores duplicate and out-of-order revisions', () => {    const facade = createCoreCatalogFacade();
    expect(get(facade.view)).toBeNull();
    facade.pushObservation(page);
    const applied = get(facade.view);
    expect(get(facade.revision)).toBe(11);

    facade.pushObservation(page);
    expect(get(facade.view)).toBe(applied);

    facade.pushObservation({ ...page, revision: 9 });
    expect(get(facade.revision)).toBe(11);

    facade.pushObservation({ ...page, revision: 12, total: 3 });
    expect(get(facade.revision)).toBe(12);
    expect(get(facade.view)?.total).toBe(3);
  });

  it('validates catalog pages before facade feeding', () => {
    expect(() => validateCatalogPage(page)).not.toThrow();
    expect(() => validateCatalogPage({ ...page, revision: -1 })).toThrow('revision');
    expect(() => validateCatalogPage({ ...page, rows: 'x' as never })).toThrow('rows');
    expect(() => validateCatalogPage({ ...page, rows: [{ ...page.rows[0], id: 0 }] })).toThrow('row id');
    expect(() =>
      validateCatalogPage({ ...page, rows: [{ ...page.rows[0], kind: 'tape' as never }] })
    ).toThrow('row kind');
    expect(() =>
      validateCatalogPage({ ...page, rows: [{ ...page.rows[0], facts: { ...page.rows[0]!.facts, rating: 11 } }] })
    ).toThrow('rating');
    expect(() =>
      validateCatalogPage({ ...page, rows: [{ ...page.rows[0], metadata: { ...page.rows[0]!.metadata, year: -1 } }] })
    ).toThrow('year');
    expect(() =>
      validateCatalogPage({ ...page, rows: [{ ...page.rows[0], source_revision: 'a\0b' }] })
    ).toThrow('source_revision');
  });

  it('parses file versions from source revisions', () => {
    expect(parseSourceRevision('4800000:1720000000000')).toEqual({ fileSize: 4800000, fileModifiedMs: 1720000000000 });
    expect(parseSourceRevision('')).toEqual({ fileSize: 0, fileModifiedMs: 0 });
    expect(parseSourceRevision(undefined)).toEqual({ fileSize: 0, fileModifiedMs: 0 });
    expect(parseSourceRevision('nope')).toEqual({ fileSize: 0, fileModifiedMs: 0 });
    // Native nanosecond mtimes exceed safe-integer range: size still parses, mtime reads 0.
    expect(parseSourceRevision('4800000:1720000000000000000')).toEqual({ fileSize: 4800000, fileModifiedMs: 0 });
  });
});
