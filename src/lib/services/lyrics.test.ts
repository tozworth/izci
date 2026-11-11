import { afterEach, describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';
import {
  buildTheaterLyricRows,
  findActiveLyricIndex,
  findActiveTimelineIndex,
  hasRenderableLyrics,
  getTrackLyricsLoadKey,
  loadTrackLyrics,
  registerRemoteTrackLyrics,
  clearRemoteTrackLyrics,
  parseLrcLyrics,
  stripLrcTimestamps
} from './lyrics';
import {
  closeFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from './libzci/flagged-binding';
import type { CoreLyricsDocument } from './libzci/lyrics-document';

const lyricsChannels = vi.hoisted(() => ({
  queryLyrics: vi.fn()
}));

vi.mock('./libzci/flagged-details', () => ({
  queryFlaggedLyrics: lyricsChannels.queryLyrics
}));

describe('lyrics helpers', () => {
  it('makes late multiplayer lyrics visible without a local file', async () => {
    const track = { id: 'remote-song', name: 'Remote song.opus', extension: 'opus', kind: 'stream' as const, size: 123, lastModified: 1 };
    const before = getTrackLyricsLoadKey(track);
    registerRemoteTrackLyrics(track, '[00:01.00]First line\n[00:02.00]Second line');
    expect(getTrackLyricsLoadKey(track)).not.toBe(before);
    expect((await loadTrackLyrics(track))?.lines).toHaveLength(2);
    clearRemoteTrackLyrics();
    expect(await loadTrackLyrics(track)).toBeNull();
  });
  it('parses LRC timestamps and sorts repeated timestamp lines', () => {
    const lines = parseLrcLyrics('[00:05.25] Five\n[00:01.5][00:03.050] Shared\n[00:07] Seven');

    expect(lines).toEqual([
      { time: 1.5, text: 'Shared' },
      { time: 3.05, text: 'Shared' },
      { time: 5.25, text: 'Five' },
      { time: 7, text: 'Seven' }
    ]);
  });

  it('finds the active line at and after its timestamp', () => {
    const lines = parseLrcLyrics('[00:01.00] One\n[00:02.00] Two\n[00:04.00] Four');

    expect(findActiveLyricIndex(lines, 0.5)).toBe(-1);
    expect(findActiveLyricIndex(lines, 1)).toBe(0);
    expect(findActiveLyricIndex(lines, 3.5)).toBe(1);
    expect(findActiveLyricIndex(lines, 4.5)).toBe(2);
  });

  it('strips timestamps for plain text rendering', () => {
    expect(stripLrcTimestamps('[00:01.00] One\n[00:02.50] Two')).toBe('One\nTwo');
  });

  it('ignores empty timestamp rows', () => {
    expect(parseLrcLyrics('[00:01.00]\n[00:02.00] Two')).toEqual([{ time: 2, text: 'Two' }]);
  });

  it('treats a single untimestamped line as no renderable lyrics', () => {
    expect(hasRenderableLyrics('[Instrumental]')).toBe(false);
    expect(hasRenderableLyrics('One line only')).toBe(false);
    expect(hasRenderableLyrics('First line\nSecond line')).toBe(true);
    expect(hasRenderableLyrics('[00:12.00] Timed line')).toBe(true);
  });

  it('does not add theater downtime rows for short gaps with the default threshold', () => {
    const rows = buildTheaterLyricRows(
      parseLrcLyrics(
        "[00:00.00] I just wonder what we've gotten ourselves into\n[00:05.76] In a trail of fire, I know we will be free again"
      ),
      60
    );

    expect(rows.map((row) => row.type)).toEqual(['lyric', 'lyric', 'downtime']);
  });

  it('adds theater downtime rows for long gaps and track starts', () => {
    const rows = buildTheaterLyricRows(
      parseLrcLyrics('[00:08.00] First\n[00:20.00] Second'),
      30,
      true,
      5
    );

    expect(rows.map((row) => row.type)).toEqual([
      'downtime',
      'lyric',
      'downtime',
      'lyric',
      'downtime'
    ]);
    expect(findActiveTimelineIndex(rows, 0)).toBe(0);
    expect(findActiveTimelineIndex(rows, 8)).toBe(1);
    expect(findActiveTimelineIndex(rows, 13.1)).toBe(2);
    expect(findActiveTimelineIndex(rows, 20)).toBe(3);
    expect(findActiveTimelineIndex(rows, 25.1)).toBe(4);
  });
});

afterEach(() => {
  vi.clearAllMocks();
  closeFlaggedBinding('test teardown');
});

describe('core lyrics through the owner queries', () => {
  const coreTrack = (id: string) => ({
    id,
    name: `${id}.mp3`,
    extension: 'mp3',
    kind: 'stream',
    size: 0,
    lastModified: 0,
    path: `${id}.mp3`,
    metadata: {}
  }) as never;

  const lyricsDocument = (raw: string, lines: Array<[number, string]>): CoreLyricsDocument => ({
    raw,
    plain: raw,
    lines: lines.map(([time_ms, text]) => ({ time_ms, text })),
    offset_ms: 0
  });

  function observe(queueMedia: Array<{ occurrence: number; key: string }>, catalogMedia: Array<{ media: number; key: string }>): void {
    setFlaggedBinding({
      store: {
        observation: writable({
          queue: {
            revision: 1,
            catalogRevision: 1,
            rows: queueMedia.map(({ occurrence, key }) => ({
              occurrenceId: occurrence,
              title: key,
              displayPath: key,
              restorable: true,
              source: { key, kind: 'browser_handle', locator: key, display_path: key },
              subsong: null,
              isCurrent: false
            })),
            currentId: null,
            upNext: [],
            positionSeconds: 0,
            settings: null
          },
          catalog: {
            revision: 1,
            total: catalogMedia.length,
            rows: catalogMedia.map(({ media, key }) => ({ mediaId: media, sourceKey: key }))
          },
          access: 'granted',
          scan: { state: 'idle', root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
        })
      }
    } as unknown as FlaggedBinding);
  }

  function flagOnEmpty(): void {
    observe([], []);
  }

  it('loads lyrics for library media rows and caches by track', async () => {
    flagOnEmpty();
    lyricsChannels.queryLyrics.mockResolvedValueOnce(
      lyricsDocument('[00:01.00] One\n[00:02.00] Two', [
        [2000, 'Two'],
        [1000, 'One']
      ])
    );

    const first = await loadTrackLyrics(coreTrack('libzci-media-7'));
    expect(lyricsChannels.queryLyrics).toHaveBeenCalledWith(7);
    expect(first).toMatchObject({
      raw: '[00:01.00] One\n[00:02.00] Two',
      lines: [
        { time: 1, text: 'One' },
        { time: 2, text: 'Two' }
      ],
      source: 'embedded-metadata'
    });

    await loadTrackLyrics(coreTrack('libzci-media-7'));
    expect(lyricsChannels.queryLyrics).toHaveBeenCalledTimes(1);
  });

  it('joins queue occurrences to catalog media through source keys', async () => {
    observe([{ occurrence: 3, key: 'cap/1' }], [{ media: 9, key: 'cap/1' }]);
    lyricsChannels.queryLyrics.mockResolvedValueOnce(lyricsDocument('[00:04.00] Four', [[4000, 'Four']]));

    const loaded = await loadTrackLyrics(coreTrack('libzci-occurrence-3'));

    expect(lyricsChannels.queryLyrics).toHaveBeenCalledWith(9);
    expect(loaded?.lines).toEqual([{ time: 4, text: 'Four' }]);
  });

  it('falls back to the file path for unmapped occurrences', async () => {
    observe([], []);
    const loaded = await loadTrackLyrics(coreTrack('libzci-occurrence-12'));

    expect(lyricsChannels.queryLyrics).not.toHaveBeenCalled();
    expect(loaded).toBeNull();
  });

  it('returns null for empty core documents', async () => {
    flagOnEmpty();
    lyricsChannels.queryLyrics.mockResolvedValueOnce(null);

    expect(await loadTrackLyrics(coreTrack('libzci-media-8'))).toBeNull();
  });

  it('returns null for unrenderable core lyrics', async () => {
    flagOnEmpty();
    lyricsChannels.queryLyrics.mockResolvedValueOnce(lyricsDocument('One line only', []));

    expect(await loadTrackLyrics(coreTrack('libzci-media-9'))).toBeNull();
  });

  it('skips core queries while the flag is off', async () => {
    const loaded = await loadTrackLyrics(coreTrack('libzci-media-10'));

    expect(lyricsChannels.queryLyrics).not.toHaveBeenCalled();
    expect(loaded).toBeNull();
  });
});
