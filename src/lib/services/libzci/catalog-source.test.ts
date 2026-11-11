import { describe, expect, it } from 'vitest';
import { catalogAppendSources, catalogSourceForRow } from './catalog-source';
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
    rating: undefined,
    playCount: 0,
    durationSeconds: 180,
    displayPath: '/music/one.mp3',
    sourceKey: 'key-7',
    sourceKind: 'browser_handle',
    locator: 'fs:key-7',
    restorable: true,
    ...overrides
  };
}

describe('catalog source mapping', () => {
  it('maps a row to its own source reference', () => {
    expect(catalogSourceForRow(row())).toEqual({
      key: 'key-7',
      kind: 'browser_handle',
      locator: 'fs:key-7',
      display_path: '/music/one.mp3'
    });
  });

  it('maps native and ephemeral sources verbatim', () => {
    expect(
      catalogSourceForRow(row({ sourceKind: 'native_path', locator: 'native:///m/two.flac' })).kind
    ).toBe('native_path');
    expect(catalogSourceForRow(row({ sourceKind: 'ephemeral' })).kind).toBe('ephemeral');
  });

  it('rejects malformed sources instead of appending them', () => {
    expect(() => catalogSourceForRow(row({ sourceKey: '' }))).toThrow();
  });

  it('joins selections to sources in order, skipping images and unknowns', () => {
    const rows = [
      row({ mediaId: 1, sourceKey: 'key-1', locator: 'fs:key-1' }),
      row({ mediaId: 2, kind: 'image', displayPath: 'cover.jpg', sourceKey: 'key-2', locator: 'fs:key-2' }),
      row({ mediaId: 3, sourceKey: 'key-3', locator: 'fs:key-3' })
    ];
    const sources = catalogAppendSources(rows, [3, 2, 9, 1]);
    expect(sources!.map((source) => source.key)).toEqual(['key-3', 'key-1']);
  });

  it('returns null when nothing appendable remains', () => {
    expect(catalogAppendSources([row({ mediaId: 1, kind: 'image' })], [1])).toBeNull();
    expect(catalogAppendSources([row({ mediaId: 1 })], [9])).toBeNull();
    expect(catalogAppendSources(null, [1])).toBeNull();
    expect(catalogAppendSources(undefined, [1])).toBeNull();
  });
});
