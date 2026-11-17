import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { CoreOwnerClient, type OwnerOutgoingMessage } from './owner-client';
import { createCoreCatalogFacade } from './catalog-facade';
import { toFavoritesPanelItems, toLibraryPanelItems } from './library-panel-feed';
import type { CoreCatalogPage } from './catalog-snapshot';

/**
 * Read-path composition for large libraries (A2 shell cutover).
 *
 * The paged refresh (`queryCatalogAll`), the facade revision guard, and the
 * panel feeds are each unit-tested, but no test proved they compose: a
 * 1205-track library must cross three 500-row pages with the revision pinned
 * and land as 1205 render-ready panel items carrying the round-1 richness
 * (genre/year/size/mtime). Pure: the owner transport is stubbed, the worker
 * answers from generated rows.
 */

function catalogRow(id: number): CoreCatalogPage['rows'][number] {
  return {
    id,
    kind: 'audio',
    in_library: true,
    source_revision: `${1000000 + id * 1000}:1720000000000`,
    source: { key: `k-${id}`, kind: 'browser_handle', locator: `fs:k-${id}`, display_path: `/music/${id}.mp3` },
    metadata: {
      title: `Track ${id}`,
      artist: 'Artist',
      album: 'Album',
      genre: id % 2 === 0 ? 'Rock' : 'Jazz',
      year: 1999,
      track: (id % 12) + 1,
      disc: 1,
      duration_seconds: 180
    },
    facts: { favorite: id % 10 === 0, rating: 8, play_count: 2, last_played_ms: null }
  };
}

describe('catalog refresh flow for large libraries', () => {
  it('pages the whole collection into one facade push feeding both panels', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const catalogFacade = createCoreCatalogFacade();
    const client = new CoreOwnerClient({ post: (message) => posted.push(message), catalogFacade });
    const total = 1205;
    const pending = client.queryCatalogAll(
      { collection: 'library', search: '', sort: 'title', descending: false, offset: 0, limit: 500 },
      21,
      'flow'
    );
    // Answer each page from generated rows until the client stops asking.
    for (let offset = 0; ; offset += 500) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      const message = posted[offset / 500] as unknown as { request: string; query: { offset: number; revision: number } } | undefined;
      if (!message) break;
      expect(message.query).toMatchObject({ offset, revision: 21 });
      const ids: number[] = [];
      for (let id = offset + 1; id <= Math.min(offset + 500, total); id += 1) ids.push(id);
      client.handleMessage({
        type: 'result',
        request: message.request,
        value: { revision: 21, total, rows: ids.map(catalogRow) }
      });
      if (ids.length < 500) break;
    }
    const merged = await pending;
    expect(posted).toHaveLength(3);
    expect(merged.rows).toHaveLength(total);

    // One facade push carries the merged collection for every subscriber.
    expect(get(catalogFacade.revision)).toBe(21);
    const view = get(catalogFacade.view);
    expect(view?.rows).toHaveLength(total);
    expect(view?.total).toBe(total);

    // Both library and favorites panels render from the same snapshot rows.
    const items = toLibraryPanelItems(view?.rows ?? null);
    expect(items).toHaveLength(total);
    expect(items[0]).toMatchObject({ id: 'libzci-media-1', name: 'Track 1' });
    expect(items[0]?.size).toBe(1001000);
    expect(items[0]?.lastModified).toBe(1720000000000);
    expect(items[0]?.metadata).toMatchObject({ genre: 'Jazz', year: '1999', trackNumber: '2', bitrate: 44 });
    expect(items[1]?.metadata).toMatchObject({ genre: 'Rock' });
    const favorites = toFavoritesPanelItems(view?.rows ?? null);
    expect(favorites.map((item) => item.id)).toEqual(
      Array.from({ length: Math.floor(total / 10) }, (_, index) => `libzci-media-${(index + 1) * 10}`)
    );
  });
});
