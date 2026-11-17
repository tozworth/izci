import { describe, expect, it } from 'vitest';
import { parseCoreMediaIds, toFavoritesPanelItems, toLibraryPanelItems } from './library-panel-feed';
import type { CatalogSnapshotRow } from './catalog-snapshot';

function row(overrides: Partial<CatalogSnapshotRow> = {}): CatalogSnapshotRow {
  return {
    mediaId: 7,
    title: 'One',
    artist: 'Artist',
    album: 'Album',
    kind: 'audio',
    inLibrary: true,
    favorite: false,
    rating: 4.5,
    playCount: 3,
    durationSeconds: 180,
    displayPath: '/music/one.mp3',
    sourceKey: 'key-7',
    sourceKind: 'browser_handle',
    locator: 'fs:key-7',
    restorable: true,
    ...overrides
  };
}

describe('library panel feed', () => {
  it('maps in-library rows to display items with stable media ids', () => {
    const [item] = toLibraryPanelItems([row()]);
    expect(item).toMatchObject({
      id: 'libzci-media-7',
      name: 'One',
      extension: 'mp3',
      kind: 'stream',
      path: '/music/one.mp3',
      rating: 4.5
    });
    expect(item!.size).toBe(0);
    expect(item!.lastModified).toBe(0);
    expect(item!.metadata).toMatchObject({ title: 'One', artist: 'Artist', album: 'Album', duration: 180, playCount: 3 });
  });

  it('maps last-played and leaves it empty when core reports none', () => {
    const [played] = toLibraryPanelItems([row({ lastPlayedMs: 1720000000000 })]);
    expect(played!.metadata?.lastPlayed).toBe(1720000000000);
    const [never] = toLibraryPanelItems([row({ lastPlayedMs: null })]);
    expect(never!.metadata?.lastPlayed).toBeUndefined();
  });

  it('leaves duration and play count empty when core reports none', () => {
    const [item] = toLibraryPanelItems([row({ durationSeconds: null, playCount: 0 })]);
    expect(item!.metadata?.duration).toBeUndefined();
    expect(item!.metadata?.playCount).toBeUndefined();
  });

  it('filters out non-library rows', () => {
    expect(toLibraryPanelItems([row({ mediaId: 1 }), row({ mediaId: 2, inLibrary: false })]).map((item) => item.id)).toEqual([
      'libzci-media-1'
    ]);
  });

  it('maps core kinds and infers extensions centrally', () => {
    const items = toLibraryPanelItems([
      row({ mediaId: 1, title: 'tone.mod', displayPath: 'Mod/tone.mod', kind: 'module', rating: undefined }),
      row({ mediaId: 2, title: 'clip.mkv', displayPath: 'clip.mkv', kind: 'video', rating: undefined }),
      row({ mediaId: 3, title: 'cover.jpg', displayPath: 'cover.jpg', kind: 'image', rating: undefined }),
      row({ mediaId: 4, title: 'mystery', displayPath: 'mystery', kind: 'audio', rating: undefined })
    ]);
    expect(items.map((item) => [item.id, item.extension, item.kind])).toEqual([
      ['libzci-media-1', 'mod', 'module'],
      ['libzci-media-2', 'mkv', 'video'],
      ['libzci-media-3', 'jpg', 'image'],
      ['libzci-media-4', '', 'stream']
    ]);
    for (const item of items) expect(item.rating).toBeUndefined();
  });

  it('maps empty and absent catalogs to no items', () => {
    expect(toLibraryPanelItems([])).toEqual([]);
    expect(toLibraryPanelItems(null)).toEqual([]);
    expect(toLibraryPanelItems(undefined)).toEqual([]);
  });

  it('parses fully library-driven selections for action routing', () => {
    expect(parseCoreMediaIds(['libzci-media-2', 'libzci-media-7'])).toEqual([2, 7]);
    expect(parseCoreMediaIds([])).toBeNull();
    expect(parseCoreMediaIds(null)).toBeNull();
    expect(parseCoreMediaIds(undefined)).toBeNull();
    expect(parseCoreMediaIds(['libzci-media-2', 'legacy-9'])).toBeNull();
    expect(parseCoreMediaIds(['legacy-9'])).toBeNull();
    expect(parseCoreMediaIds(['libzci-media-0'])).toBeNull();
  });

  it('maps only favorited in-library rows for the favorites view', () => {
    expect(toFavoritesPanelItems([
      row({ mediaId: 1, title: 'Fav', favorite: true }),
      row({ mediaId: 2, title: 'Plain', favorite: false }),
      row({ mediaId: 3, title: 'Non-lib fav', favorite: true, inLibrary: false })
    ]).map((item) => [item.id, item.name])).toEqual([['libzci-media-1', 'Fav']]);
    expect(toFavoritesPanelItems([])).toEqual([]);
    expect(toFavoritesPanelItems(null)).toEqual([]);
    expect(toFavoritesPanelItems(undefined)).toEqual([]);
  });

  it('surfaces genre, year, track, size and estimated bitrate from core facts', () => {
    const [item] = toLibraryPanelItems([
      row({
        genre: 'Rock',
        year: 1999,
        trackNumber: 3,
        discNumber: 1,
        fileSize: 4800000,
        fileModifiedMs: 1720000000000,
        sourceRevision: '4800000:1720000000000'
      })
    ]);
    expect(item!.size).toBe(4800000);
    expect(item!.lastModified).toBe(1720000000000);
    expect(item!.metadata).toMatchObject({
      genre: 'Rock',
      year: '1999',
      trackNumber: '3',
      discNumber: '1',
      bitrate: 213
    });
  });
});
