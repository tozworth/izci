import { describe, expect, it } from 'vitest';
import { catalogAppendSources, catalogSourceForRow, mediaIdsForOccurrences, playingFactsForOccurrence, resolveCoreMediaIdForTrackId } from './catalog-source';
import type { CatalogSnapshotRow } from './catalog-snapshot';
import type { QueueSnapshotRow } from './queue-snapshot';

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

function queueRow(occurrenceId: number, sourceKey: string | null): QueueSnapshotRow {
  return {
    occurrenceId,
    title: `track-${occurrenceId}.mp3`,
    displayPath: `track-${occurrenceId}.mp3`,
    restorable: false,
    source: sourceKey === null
      ? null
      : { key: sourceKey, kind: 'browser_handle', locator: `fs:${sourceKey}`, display_path: `track-${occurrenceId}.mp3` },
    subsong: null,
    isCurrent: false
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

  it('joins queue occurrences to media ids in selection order', () => {
    const queueRows = [queueRow(10, 'key-1'), queueRow(11, 'key-2'), queueRow(12, 'key-3')];
    const catalogRows = [row({ mediaId: 1, sourceKey: 'key-1' }), row({ mediaId: 2, sourceKey: 'key-2' }), row({ mediaId: 3, sourceKey: 'key-3' })];
    expect(mediaIdsForOccurrences(queueRows, catalogRows, [11, 10])).toEqual([2, 1]);
  });

  it('returns null when an occurrence has no catalog media', () => {
    const queueRows = [queueRow(10, 'key-1'), queueRow(11, null)];
    const catalogRows = [row({ mediaId: 1, sourceKey: 'key-1' })];
    expect(mediaIdsForOccurrences(queueRows, catalogRows, [10, 11])).toBeNull();
    expect(mediaIdsForOccurrences(queueRows, catalogRows, [])).toBeNull();
    expect(mediaIdsForOccurrences(null, catalogRows, [10])).toBeNull();
    expect(mediaIdsForOccurrences(queueRows, null, [10])).toBeNull();
  });

  it('resolves playing favorite/rating facts through the occurrence source key', () => {
    const queueRows = [queueRow(10, 'key-1')];
    const catalogRows = [row({ mediaId: 1, sourceKey: 'key-1', favorite: true, rating: 4.5 })];
    expect(playingFactsForOccurrence(queueRows, catalogRows, 10)).toEqual({
      favorite: true,
      rating: 4.5,
      media: 1
    });
  });

  it('returns null playing facts when the occurrence has no catalog row', () => {
    const queueRows = [queueRow(10, 'key-1'), queueRow(11, null)];
    const catalogRows = [row({ mediaId: 1, sourceKey: 'key-1', favorite: true, rating: 4.5 })];
    expect(playingFactsForOccurrence(queueRows, catalogRows, 11)).toBeNull();
    expect(playingFactsForOccurrence(queueRows, catalogRows, 99)).toBeNull();
    expect(playingFactsForOccurrence(queueRows, null, 10)).toBeNull();
    expect(playingFactsForOccurrence(null, catalogRows, 10)).toBeNull();
  });

  it('resolves any panel track id to its catalog media', () => {
    const queueRows = [queueRow(10, 'key-1')];
    const catalogRows = [row({ mediaId: 1, sourceKey: 'key-1' })];
    expect(resolveCoreMediaIdForTrackId('libzci-media-1', null, null)).toBe(1);
    expect(resolveCoreMediaIdForTrackId('libzci-occurrence-10', queueRows, catalogRows)).toBe(1);
    expect(resolveCoreMediaIdForTrackId('libzci-occurrence-11', queueRows, catalogRows)).toBeNull();
    expect(resolveCoreMediaIdForTrackId('libzci-occurrence-10', null, catalogRows)).toBeNull();
    expect(resolveCoreMediaIdForTrackId('legacy-9', queueRows, catalogRows)).toBeNull();
  });
});
