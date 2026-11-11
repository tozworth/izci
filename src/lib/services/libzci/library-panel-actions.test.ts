import { afterEach, describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';
import { tryCoreLibraryActivate, tryCoreLibraryContextAction } from './library-panel-actions';
import {
  closeFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from './flagged-binding';
import type { CoreProfileObservation } from './profile-observation';
import type { CoreProfileOutcome } from './owner-client';
import type { CatalogSnapshotRow } from './catalog-snapshot';
import type { QueueSnapshotRow } from './queue-snapshot';

const channels = vi.hoisted(() => ({
  favorite: vi.fn(async (_media: number, _favorite: boolean) => ({})),
  rate: vi.fn(async (_media: number, _rating: number | undefined) => ({})),
  remove: vi.fn(async (_mediaIds: number[]) => []),
  append: vi.fn(async (_sources: unknown[]): Promise<CoreProfileOutcome[]> => []),
  next: vi.fn(async (_occurrences: number[]) => []),
  clear: vi.fn(async (_order: number[]) => []),
  shuffle: vi.fn(async (_occurrences: number[]) => []),
  play: vi.fn(async (_occurrence: number) => ({})),
  clipboard: vi.fn(async (_text: string) => undefined)
}));

vi.mock('./flagged-queue', () => ({
  appendFlaggedSources: channels.append,
  clearFlaggedQueueAll: channels.clear,
  queueFlaggedNextBatch: channels.next,
  favoriteFlaggedMedia: channels.favorite,
  rateFlaggedMedia: channels.rate,
  shuffleFlaggedQueue: channels.shuffle,
  playFlaggedOccurrence: channels.play
}));

vi.mock('./flagged-catalog-remove', () => ({
  removeFlaggedMedia: channels.remove
}));

function catalogRow(mediaId: number, favorite = false, kind: CatalogSnapshotRow['kind'] = 'audio'): CatalogSnapshotRow {
  return {
    mediaId,
    title: `track-${mediaId}.mp3`,
    artist: 'Artist',
    album: 'Album',
    kind,
    inLibrary: true,
    favorite,
    rating: undefined,
    playCount: 0,
    durationSeconds: null,
    displayPath: `track-${mediaId}.mp3`,
    sourceKey: `key-${mediaId}`,
    sourceKind: 'browser_handle',
    locator: `fs:key-${mediaId}`,
    restorable: true
  };
}

function observe(rows: CatalogSnapshotRow[] | null, queueOccurrences: number[] | null = null): void {
  const observation: CoreProfileObservation = {
    queue: queueOccurrences === null
      ? null
      : {
          revision: 7,
          catalogRevision: 3,
          rows: queueOccurrences.map(
            (occurrenceId): QueueSnapshotRow => ({
              occurrenceId,
              title: `track-${occurrenceId}.mp3`,
              displayPath: `track-${occurrenceId}.mp3`,
              restorable: false,
              source: null,
              subsong: null,
              isCurrent: false
            })
          ),
          currentId: null,
          upNext: [],
          positionSeconds: 0,
          settings: null
        },
    catalog: rows === null
      ? null
      : {
          revision: 11,
          total: rows.length,
          rows
        },
    access: 'granted',
    scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
  };
  setFlaggedBinding({ store: { observation: writable(observation) } } as unknown as FlaggedBinding);
}

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  closeFlaggedBinding('test teardown');
});

describe('core library panel actions', () => {
  it('favorites when not all selected are favorited', async () => {
    observe([catalogRow(1, true), catalogRow(2, false)]);
    expect(tryCoreLibraryContextAction('toggle-favorite', ['libzci-media-1', 'libzci-media-2'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.favorite.mock.calls.map((call) => call.slice(0, 2))).toEqual([[1, true], [2, true]]);
  });

  it('unfavorites when all selected are favorited', async () => {
    observe([catalogRow(1, true), catalogRow(2, true)]);
    expect(tryCoreLibraryContextAction('toggle-favorite', ['libzci-media-1', 'libzci-media-2'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.favorite.mock.calls.map((call) => call.slice(0, 2))).toEqual([[1, false], [2, false]]);
  });

  it('passes favorite through without a catalog snapshot', () => {
    observe(null);
    expect(tryCoreLibraryContextAction('toggle-favorite', ['libzci-media-1'])).toBe(false);
    expect(channels.favorite).not.toHaveBeenCalled();
  });

  it('routes remove as one selection-ordered batch', () => {
    observe([catalogRow(1), catalogRow(2)]);
    expect(tryCoreLibraryContextAction('remove', ['libzci-media-3', 'libzci-media-1'])).toBe(true);
    expect(channels.remove).toHaveBeenCalledTimes(1);
    expect(channels.remove).toHaveBeenCalledWith([3, 1]);
  });

  it('routes add-to-queue by appending catalog sources in order', async () => {
    observe([catalogRow(1), catalogRow(2), catalogRow(3, false, 'image')]);
    expect(tryCoreLibraryContextAction('add-to-queue', ['libzci-media-2', 'libzci-media-3', 'libzci-media-1'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.append).toHaveBeenCalledTimes(1);
    expect(channels.append.mock.calls[0]?.[0]).toEqual([
      { key: 'key-2', kind: 'browser_handle', locator: 'fs:key-2', display_path: 'track-2.mp3' },
      { key: 'key-1', kind: 'browser_handle', locator: 'fs:key-1', display_path: 'track-1.mp3' }
    ]);
  });

  it('passes add-to-queue through when nothing appendable remains', () => {
    observe([catalogRow(1, false, 'image')]);
    expect(tryCoreLibraryContextAction('add-to-queue', ['libzci-media-1'])).toBe(false);
    observe([catalogRow(1)]);
    expect(tryCoreLibraryContextAction('add-to-queue', ['libzci-media-9'])).toBe(false);
    observe(null);
    expect(tryCoreLibraryContextAction('add-to-queue', ['libzci-media-1'])).toBe(false);
    expect(channels.append).not.toHaveBeenCalled();
  });

  it('routes play-next by appending then queueing the new occurrences next', async () => {
    observe([catalogRow(1), catalogRow(2)]);
    channels.append.mockResolvedValueOnce([{ duplicate: false, appended: [7, 8], revision: 1, load: null, stop: false }]);
    expect(tryCoreLibraryContextAction('play-next', ['libzci-media-1', 'libzci-media-2'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.append).toHaveBeenCalledTimes(1);
    expect(channels.next).toHaveBeenCalledWith([7, 8]);
  });

  it('skips queue-next when the append yields no occurrences', async () => {
    observe([catalogRow(1)]);
    channels.append.mockResolvedValueOnce([{ duplicate: false, appended: [], revision: 1, load: null, stop: false }]);
    expect(tryCoreLibraryContextAction('play-next', ['libzci-media-1'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.append).toHaveBeenCalledTimes(1);
    expect(channels.next).not.toHaveBeenCalled();
  });

  it('passes play-next through when nothing appendable remains', () => {
    observe([catalogRow(1, false, 'image')]);
    expect(tryCoreLibraryContextAction('play-next', ['libzci-media-1'])).toBe(false);
    expect(channels.append).not.toHaveBeenCalled();
    expect(channels.next).not.toHaveBeenCalled();
  });

  it('warns and stays handled when a play-next append rejects', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    observe([catalogRow(1)]);
    channels.append.mockRejectedValueOnce(new Error('owner unreachable'));
    expect(tryCoreLibraryContextAction('play-next', ['libzci-media-1'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(warn).toHaveBeenCalled();
    expect(channels.next).not.toHaveBeenCalled();
  });

  it('routes replace-queue by clearing the live order then appending', async () => {
    observe([catalogRow(1), catalogRow(2)], [9, 3]);
    expect(tryCoreLibraryContextAction('replace-queue', ['libzci-media-2', 'libzci-media-1'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.clear).toHaveBeenCalledTimes(1);
    expect(channels.clear).toHaveBeenCalledWith([9, 3]);
    expect(channels.append).toHaveBeenCalledTimes(1);
    expect(channels.append.mock.calls[0]?.[0]).toEqual([
      { key: 'key-2', kind: 'browser_handle', locator: 'fs:key-2', display_path: 'track-2.mp3' },
      { key: 'key-1', kind: 'browser_handle', locator: 'fs:key-1', display_path: 'track-1.mp3' }
    ]);
    expect(channels.clear.mock.invocationCallOrder[0]).toBeLessThan(channels.append.mock.invocationCallOrder[0]);
  });

  it('passes replace-queue through without a queue snapshot or appendable media', () => {
    observe([catalogRow(1)]);
    expect(tryCoreLibraryContextAction('replace-queue', ['libzci-media-1'])).toBe(false);
    observe([catalogRow(1, false, 'image')], [9]);
    expect(tryCoreLibraryContextAction('replace-queue', ['libzci-media-1'])).toBe(false);
    expect(channels.clear).not.toHaveBeenCalled();
    expect(channels.append).not.toHaveBeenCalled();
  });

  it('warns and stays handled when a replace-queue clear rejects', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    observe([catalogRow(1)], [9]);
    channels.clear.mockRejectedValueOnce(new Error('owner unreachable'));
    expect(tryCoreLibraryContextAction('replace-queue', ['libzci-media-1'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(warn).toHaveBeenCalled();
    expect(channels.append).not.toHaveBeenCalled();
  });

  it('routes shuffle-play by clearing, appending, shuffling and starting a random new occurrence', async () => {
    observe([catalogRow(1), catalogRow(2)], [9, 3]);
    channels.append.mockResolvedValueOnce([{ duplicate: false, appended: [7, 8], revision: 1, load: null, stop: false }]);
    vi.spyOn(Math, 'random').mockReturnValue(0);
    expect(tryCoreLibraryContextAction('shuffle-play', ['libzci-media-1', 'libzci-media-2'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.clear).toHaveBeenCalledWith([9, 3]);
    expect(channels.append).toHaveBeenCalledTimes(1);
    expect(channels.shuffle).toHaveBeenCalledWith([7, 8]);
    expect(channels.play).toHaveBeenCalledWith(7);
    expect(channels.clear.mock.invocationCallOrder[0]).toBeLessThan(channels.append.mock.invocationCallOrder[0]);
    expect(channels.append.mock.invocationCallOrder[0]).toBeLessThan(channels.shuffle.mock.invocationCallOrder[0]);
    expect(channels.shuffle.mock.invocationCallOrder[0]).toBeLessThan(channels.play.mock.invocationCallOrder[0]);
  });

  it('passes shuffle-play through without a queue snapshot or appendable media', () => {
    observe([catalogRow(1)]);
    expect(tryCoreLibraryContextAction('shuffle-play', ['libzci-media-1'])).toBe(false);
    observe([catalogRow(1, false, 'image')], [9]);
    expect(tryCoreLibraryContextAction('shuffle-play', ['libzci-media-1'])).toBe(false);
    expect(channels.clear).not.toHaveBeenCalled();
    expect(channels.append).not.toHaveBeenCalled();
    expect(channels.shuffle).not.toHaveBeenCalled();
    expect(channels.play).not.toHaveBeenCalled();
  });

  it('routes rate values and clears per media in order', async () => {
    observe([catalogRow(1)]);
    expect(tryCoreLibraryContextAction('rate:4.5', ['libzci-media-1', 'libzci-media-2'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.rate.mock.calls.map((call) => call.slice(0, 2))).toEqual([[1, 4.5], [2, 4.5]]);
    vi.clearAllMocks();
    expect(tryCoreLibraryContextAction('rate:clear', ['libzci-media-1'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.rate).toHaveBeenCalledWith(1, undefined);
  });

  it('passes non-routed actions through to the legacy path', () => {
    observe([catalogRow(1)]);
    for (const actionId of ['track-details', 'track-lyrics', 'reset-play-count', 'rate', 'go-to-library']) {
      expect(tryCoreLibraryContextAction(actionId, ['libzci-media-1'])).toBe(false);
    }
    expect(channels.favorite).not.toHaveBeenCalled();
    expect(channels.rate).not.toHaveBeenCalled();
    expect(channels.remove).not.toHaveBeenCalled();
    expect(channels.append).not.toHaveBeenCalled();
    expect(channels.next).not.toHaveBeenCalled();
    expect(channels.clear).not.toHaveBeenCalled();
  });

  it('passes legacy, mixed and empty selections through', () => {
    observe([catalogRow(1)]);
    expect(tryCoreLibraryContextAction('remove', ['legacy-9'])).toBe(false);
    expect(tryCoreLibraryContextAction('remove', ['libzci-media-1', 'legacy-9'])).toBe(false);
    expect(tryCoreLibraryContextAction('remove', [])).toBe(false);
    expect(tryCoreLibraryContextAction('toggle-favorite', ['legacy-9'])).toBe(false);
    expect(channels.favorite).not.toHaveBeenCalled();
    expect(channels.remove).not.toHaveBeenCalled();
  });

  it('passes everything through without a live binding', () => {
    expect(tryCoreLibraryContextAction('remove', ['libzci-media-1'])).toBe(false);
    expect(tryCoreLibraryContextAction('toggle-favorite', ['libzci-media-1'])).toBe(false);
    expect(tryCoreLibraryContextAction('add-to-queue', ['libzci-media-1'])).toBe(false);
    expect(tryCoreLibraryContextAction('play-next', ['libzci-media-1'])).toBe(false);
    expect(tryCoreLibraryContextAction('replace-queue', ['libzci-media-1'])).toBe(false);
    expect(tryCoreLibraryContextAction('shuffle-play', ['libzci-media-1'])).toBe(false);
    expect(channels.favorite).not.toHaveBeenCalled();
    expect(channels.remove).not.toHaveBeenCalled();
    expect(channels.append).not.toHaveBeenCalled();
    expect(channels.next).not.toHaveBeenCalled();
    expect(channels.clear).not.toHaveBeenCalled();
  });

  it('routes library activation by appending the entry source and starting the new occurrence', async () => {
    observe([catalogRow(1), catalogRow(2)]);
    channels.append.mockResolvedValueOnce([{ duplicate: false, appended: [7], revision: 1, load: null, stop: false }]);
    expect(tryCoreLibraryActivate('libzci-media-2')).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.append).toHaveBeenCalledTimes(1);
    expect(channels.append.mock.calls[0]?.[0]).toEqual([
      { key: 'key-2', kind: 'browser_handle', locator: 'fs:key-2', display_path: 'track-2.mp3' }
    ]);
    expect(channels.play).toHaveBeenCalledWith(7);
  });

  it('passes library activation through for images, unknown ids, and missing bindings', async () => {
    observe([catalogRow(1, false, 'image')]);
    expect(tryCoreLibraryActivate('libzci-media-1')).toBe(false);
    observe([catalogRow(1)]);
    expect(tryCoreLibraryActivate('libzci-media-9')).toBe(false);
    expect(tryCoreLibraryActivate('legacy-9')).toBe(false);
    expect(channels.append).not.toHaveBeenCalled();
    expect(channels.play).not.toHaveBeenCalled();
  });

  it('routes copy-filename by copying live catalog display paths in order', async () => {
    observe([catalogRow(1), catalogRow(2)]);
    vi.stubGlobal('navigator', { clipboard: { writeText: channels.clipboard } });
    expect(tryCoreLibraryContextAction('copy-filename', ['libzci-media-2', 'libzci-media-1'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.clipboard).toHaveBeenCalledWith('track-2.mp3\ntrack-1.mp3');
    expect(tryCoreLibraryContextAction('copy-filename', ['libzci-media-9'])).toBe(false);
  });

  it('warns and stays handled when a post rejects', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    observe([catalogRow(1)]);
    channels.remove.mockRejectedValueOnce(new Error('owner unreachable'));
    expect(tryCoreLibraryContextAction('remove', ['libzci-media-1'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(warn).toHaveBeenCalled();
  });
});
