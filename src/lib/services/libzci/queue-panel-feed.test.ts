import { describe, expect, it } from 'vitest';
import { parseCoreOccurrenceIds, toQueuePanelItems } from './queue-panel-feed';
import type { CatalogSnapshotRow } from './catalog-snapshot';
import type { QueueSnapshotRow } from './queue-snapshot';

function row(overrides: Partial<QueueSnapshotRow> = {}): QueueSnapshotRow {
  return {
    occurrenceId: 2,
    title: 'lyrics.mp3',
    displayPath: 'lyrics.mp3',
    restorable: false,
    source: null,
    subsong: null,
    isCurrent: false,
    ...overrides
  };
}

describe('queue panel feed', () => {
  it('maps core rows to display items with stable occurrence ids', () => {
    const [item] = toQueuePanelItems([row()]);
    expect(item).toMatchObject({
      id: 'libzci-occurrence-2',
      name: 'lyrics.mp3',
      extension: 'mp3',
      kind: 'stream',
      path: 'lyrics.mp3'
    });
  });

  it('infers module, video and unknown kinds centrally', () => {
    const items = toQueuePanelItems([
      row({ occurrenceId: 1, title: 'tone.mod', displayPath: 'Mod/tone.mod' }),
      row({ occurrenceId: 2, title: 'clip.mkv', displayPath: 'clip.mkv' }),
      row({ occurrenceId: 3, title: 'mystery', displayPath: 'mystery' })
    ]);
    expect(items.map((item) => [item.id, item.extension, item.kind])).toEqual([
      ['libzci-occurrence-1', 'mod', 'module'],
      ['libzci-occurrence-2', 'mkv', 'video'],
      ['libzci-occurrence-3', '', 'stream']
    ]);
  });

  it('carries valid subsongs and marks unknown sizes as zero', () => {
    const [withSubsong, withoutSubsong] = toQueuePanelItems([
      row({ occurrenceId: 1, subsong: 2 }),
      row({ occurrenceId: 2, subsong: -1 })
    ]);
    expect(withSubsong!.subsong).toBe(2);
    expect(withoutSubsong!.subsong).toBeUndefined();
    for (const item of [withSubsong!, withoutSubsong!]) {
      expect(item.size).toBe(0);
      expect(item.lastModified).toBe(0);
    }
  });

  it('maps empty and absent queues to no items', () => {
    expect(toQueuePanelItems([])).toEqual([]);
    expect(toQueuePanelItems(null)).toEqual([]);
    expect(toQueuePanelItems(undefined)).toEqual([]);
  });

  it('joins queue durations from the live catalog by source key', () => {
    const queueRowWithSource = (occurrenceId: number, sourceKey: string): QueueSnapshotRow => ({
      occurrenceId,
      title: `track-${occurrenceId}.mp3`,
      displayPath: `track-${occurrenceId}.mp3`,
      restorable: false,
      source: { key: sourceKey, kind: 'browser_handle', locator: `fs:${sourceKey}`, display_path: `track-${occurrenceId}.mp3` },
      subsong: null,
      isCurrent: false
    });
    const catalogRowWithDuration = (mediaId: number, sourceKey: string, durationSeconds: number | null): CatalogSnapshotRow => ({
      mediaId,
      title: `track-${mediaId}.mp3`,
      artist: 'Artist',
      album: 'Album',
      kind: 'audio',
      inLibrary: true,
      favorite: false,
      rating: undefined,
      playCount: 0,
      durationSeconds,
      displayPath: `track-${mediaId}.mp3`,
      sourceKey,
      sourceKind: 'browser_handle',
      locator: `fs:${sourceKey}`,
      restorable: true
    });
    const items = toQueuePanelItems(
      [queueRowWithSource(10, 'key-1'), queueRowWithSource(11, 'key-2'), queueRowWithSource(12, 'key-missing')],
      [catalogRowWithDuration(1, 'key-1', 200), catalogRowWithDuration(2, 'key-2', null)]
    );
    expect(items[0]!.metadata?.duration).toBe(200);
    expect(items[1]!.metadata?.duration).toBeUndefined();
    expect(items[2]!.metadata?.duration).toBeUndefined();
    expect(toQueuePanelItems([row()], null)[0]!.metadata?.duration).toBeUndefined();
  });

  it('joins artist, album, rating, play count and last played from the live catalog', () => {
    const queueRowWithSource = (occurrenceId: number, sourceKey: string): QueueSnapshotRow => ({
      occurrenceId,
      title: `track-${occurrenceId}.mp3`,
      displayPath: `track-${occurrenceId}.mp3`,
      restorable: false,
      source: { key: sourceKey, kind: 'browser_handle', locator: `fs:${sourceKey}`, display_path: `track-${occurrenceId}.mp3` },
      subsong: null,
      isCurrent: false
    });
    const catalogRowWithFacts = (
      mediaId: number,
      sourceKey: string,
      facts: Partial<CatalogSnapshotRow>
    ): CatalogSnapshotRow => ({
      mediaId,
      title: `track-${mediaId}.mp3`,
      artist: 'Artist',
      album: 'Album',
      kind: 'audio',
      inLibrary: true,
      favorite: false,
      rating: undefined,
      playCount: 0,
      durationSeconds: null,
      displayPath: `track-${mediaId}.mp3`,
      sourceKey,
      sourceKind: 'browser_handle',
      locator: `fs:${sourceKey}`,
      restorable: true,
      ...facts
    });
    const items = toQueuePanelItems(
      [queueRowWithSource(10, 'key-1'), queueRowWithSource(11, 'key-missing')],
      [
        catalogRowWithFacts(1, 'key-1', {
          artist: 'Mapped Artist',
          album: 'Mapped Album',
          rating: 4.5,
          playCount: 7,
          lastPlayedMs: 1_700_000_000_000
        })
      ]
    );
    expect(items[0]).toMatchObject({
      metadata: {
        artist: 'Mapped Artist',
        album: 'Mapped Album',
        playCount: 7,
        lastPlayed: 1_700_000_000_000
      },
      rating: 4.5
    });
    expect(items[1]!.metadata).toBeUndefined();
    expect(items[1]!.rating).toBeUndefined();
  });

  it('leaves invalid catalog facts off queue rows', () => {
    const queueRow: QueueSnapshotRow = {
      occurrenceId: 10,
      title: 'track-10.mp3',
      displayPath: 'track-10.mp3',
      restorable: false,
      source: { key: 'key-1', kind: 'browser_handle', locator: 'fs:key-1', display_path: 'track-10.mp3' },
      subsong: null,
      isCurrent: false
    };
    const catalogRow: CatalogSnapshotRow = {
      mediaId: 1,
      title: 'track-1.mp3',
      artist: '',
      album: '',
      kind: 'audio',
      inLibrary: true,
      favorite: false,
      rating: undefined,
      playCount: 0,
      durationSeconds: -3,
      lastPlayedMs: null,
      displayPath: 'track-1.mp3',
      sourceKey: 'key-1',
      sourceKind: 'browser_handle',
      locator: 'fs:key-1',
      restorable: true
    };
    const [item] = toQueuePanelItems([queueRow], [catalogRow]);
    expect(item!.metadata?.duration).toBeUndefined();
    expect(item!.metadata?.playCount).toBeUndefined();
    expect(item!.metadata?.lastPlayed).toBeUndefined();
    expect(item!.rating).toBeUndefined();
  });

  it('parses fully core-driven selections for action routing', () => {
    expect(parseCoreOccurrenceIds(['libzci-occurrence-2', 'libzci-occurrence-7'])).toEqual([2, 7]);
    expect(parseCoreOccurrenceIds([])).toBeNull();
    expect(parseCoreOccurrenceIds(null)).toBeNull();
    expect(parseCoreOccurrenceIds(undefined)).toBeNull();
    expect(parseCoreOccurrenceIds(['libzci-occurrence-2', 'legacy-9'])).toBeNull();
    expect(parseCoreOccurrenceIds(['legacy-9'])).toBeNull();
    expect(parseCoreOccurrenceIds(['libzci-occurrence-0'])).toBeNull();
  });

  it('joins genre, year, track, size and bitrate from the live catalog', () => {
    const queueRow: QueueSnapshotRow = {
      occurrenceId: 10,
      title: 'track-10.mp3',
      displayPath: 'track-10.mp3',
      restorable: false,
      source: { key: 'key-1', kind: 'browser_handle', locator: 'fs:key-1', display_path: 'track-10.mp3' },
      subsong: null,
      isCurrent: false
    };
    const catalogRow: CatalogSnapshotRow = {
      mediaId: 1,
      title: 'track-1.mp3',
      artist: 'Artist',
      album: 'Album',
      genre: 'Rock',
      year: 1999,
      trackNumber: 3,
      discNumber: 1,
      kind: 'audio',
      inLibrary: true,
      favorite: false,
      rating: undefined,
      playCount: 0,
      durationSeconds: 180,
      lastPlayedMs: null,
      displayPath: 'track-1.mp3',
      sourceKey: 'key-1',
      sourceKind: 'browser_handle',
      locator: 'fs:key-1',
      sourceRevision: '4800000:1720000000000',
      fileSize: 4800000,
      fileModifiedMs: 1720000000000,
      restorable: true
    };
    const [item] = toQueuePanelItems([queueRow], [catalogRow]);
    expect(item!.size).toBe(4800000);
    expect(item!.lastModified).toBe(1720000000000);
    expect(item!.metadata).toMatchObject({
      genre: 'Rock',
      year: '1999',
      trackNumber: '3',
      discNumber: '1',
      duration: 180,
      bitrate: 213
    });
  });
});
