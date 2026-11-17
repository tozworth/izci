import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { createCoreCatalogFacade } from './catalog-facade';
import type { CoreCatalogPage } from './catalog-snapshot';

function page(revision: number): CoreCatalogPage {
  return {
    revision,
    total: 1,
    rows: [
      {
        id: 7,
        kind: 'audio',
        in_library: true,
        source: { key: 'a', kind: 'browser_handle', locator: 'fs:a', display_path: '/music/one.mp3' },
        metadata: { title: 'One', artist: 'Artist', album: 'Album', duration_seconds: 200 },
        facts: { favorite: true, rating: 9, play_count: 4, last_played_ms: 123 }
      }
    ]
  };
}

describe('core catalog facade', () => {
  it('starts empty and applies the first page', () => {
    const facade = createCoreCatalogFacade();
    expect(get(facade.view)).toBeNull();
    expect(get(facade.revision)).toBeNull();

    facade.pushObservation(page(4));

    expect(get(facade.revision)).toBe(4);
    expect(get(facade.view)?.total).toBe(1);
    expect(get(facade.view)?.rows).toEqual([
      {
        mediaId: 7,
        title: 'One',
        artist: 'Artist',
        album: 'Album',
        genre: '',
        year: null,
        trackNumber: null,
        discNumber: null,
        kind: 'audio',
        inLibrary: true,
        favorite: true,
        rating: 4.5,
        playCount: 4,
        durationSeconds: 200,
        lastPlayedMs: 123,
        displayPath: '/music/one.mp3',
        sourceKey: 'a',
        sourceKind: 'browser_handle',
        locator: 'fs:a',
        sourceRevision: '',
        fileSize: 0,
        fileModifiedMs: 0,
        restorable: true
      }
    ]);
  });

  it('ignores duplicate and out-of-order revisions', () => {
    const facade = createCoreCatalogFacade();
    facade.pushObservation(page(4));
    const applied = get(facade.view);

    facade.pushObservation(page(4));
    expect(get(facade.view)).toBe(applied);

    facade.pushObservation(page(3));
    expect(get(facade.revision)).toBe(4);
    expect(get(facade.view)).toBe(applied);
  });

  it('applies newer revisions', () => {
    const facade = createCoreCatalogFacade();
    facade.pushObservation(page(4));
    facade.pushObservation(page(5));

    expect(get(facade.revision)).toBe(5);
    expect(get(facade.view)?.revision).toBe(5);
  });

  it('carries title fallback and cleared ratings through the facade', () => {
    const facade = createCoreCatalogFacade();
    const blank = page(6);
    blank.rows[0]!.metadata.title = '   ';
    blank.rows[0]!.facts.rating = 0;
    facade.pushObservation(blank);

    expect(get(facade.view)?.rows[0]?.title).toBe('/music/one.mp3');
    expect(get(facade.view)?.rows[0]?.rating).toBeUndefined();
  });
});
