import { afterEach, describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';
import { tryCoreQueueContextAction } from './queue-panel-actions';
import {
  closeFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from './flagged-binding';
import type { CoreProfileObservation } from './profile-observation';
import type { CatalogSnapshotRow } from './catalog-snapshot';
import type { QueueSnapshotRow } from './queue-snapshot';

const channels = vi.hoisted(() => ({
  shuffle: vi.fn(async (_order: number[]) => []),
  remove: vi.fn(async (_occurrence: number) => ({})),
  nextBatch: vi.fn(async (_occurrences: number[]) => []),
  favorite: vi.fn(async (_media: number, _favorite: boolean) => ({})),
  rate: vi.fn(async (_media: number, _rating: number | undefined) => ({})),
  clipboard: vi.fn(async (_text: string) => undefined)
}));

vi.mock('./flagged-queue', () => ({
  shuffleFlaggedQueue: channels.shuffle,
  removeFlaggedOccurrence: channels.remove,
  queueFlaggedNextBatch: channels.nextBatch,
  favoriteFlaggedMedia: channels.favorite,
  rateFlaggedMedia: channels.rate
}));

function row(occurrenceId: number, sourceKey: string | null = null): QueueSnapshotRow {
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

function catalogRow(mediaId: number, sourceKey: string, favorite = false): CatalogSnapshotRow {
  return {
    mediaId,
    title: `track-${mediaId}.mp3`,
    artist: 'Artist',
    album: 'Album',
    kind: 'audio',
    inLibrary: true,
    favorite,
    rating: undefined,
    playCount: 0,
    durationSeconds: null,
    displayPath: `track-${mediaId}.mp3`,
    sourceKey,
    sourceKind: 'browser_handle',
    locator: `fs:${sourceKey}`,
    restorable: true
  };
}

function observe(rows: QueueSnapshotRow[], catalogRows: CatalogSnapshotRow[] | null = null): void {
  const observation: CoreProfileObservation = {
    queue: {
      revision: 7,
      catalogRevision: 3,
      rows,
      currentId: null,
      upNext: [],
      positionSeconds: 0,
      settings: null
    },
    catalog: catalogRows === null
      ? null
      : {
          revision: 11,
          total: catalogRows.length,
          rows: catalogRows
        },
    access: 'granted',
    scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
  };
  setFlaggedBinding({ store: { observation: writable(observation) } } as unknown as FlaggedBinding);
}

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  closeFlaggedBinding('test teardown');
});

describe('core queue panel actions', () => {
  it('routes randomize through the live observation order', () => {
    observe([row(1), row(2), row(3)]);
    expect(tryCoreQueueContextAction('randomize-queue', ['libzci-occurrence-2'])).toBe(true);
    expect(channels.shuffle).toHaveBeenCalledTimes(1);
    expect(channels.shuffle).toHaveBeenCalledWith([1, 2, 3]);
  });

  it('routes remove per occurrence in selection order', async () => {
    observe([row(1), row(2), row(3)]);
    expect(tryCoreQueueContextAction('remove', ['libzci-occurrence-3', 'libzci-occurrence-1'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.remove.mock.calls.map((call) => call[0])).toEqual([3, 1]);
  });

  it('routes play-next as one order-preserving batch', () => {
    observe([row(1), row(2), row(3)]);
    expect(tryCoreQueueContextAction('play-next', ['libzci-occurrence-2', 'libzci-occurrence-3'])).toBe(true);
    expect(channels.nextBatch).toHaveBeenCalledTimes(1);
    expect(channels.nextBatch).toHaveBeenCalledWith([2, 3]);
  });

  it('routes toggle-favorite through the source-key join, favoriting when not all are favorited', async () => {
    observe(
      [row(10, 'key-1'), row(11, 'key-2')],
      [catalogRow(1, 'key-1', true), catalogRow(2, 'key-2', false)]
    );
    expect(tryCoreQueueContextAction('toggle-favorite', ['libzci-occurrence-10', 'libzci-occurrence-11'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.favorite.mock.calls.map((call) => call.slice(0, 2))).toEqual([[1, true], [2, true]]);
  });

  it('routes rate values per joined media in selection order', async () => {
    observe(
      [row(10, 'key-1'), row(11, 'key-2')],
      [catalogRow(1, 'key-1'), catalogRow(2, 'key-2')]
    );
    expect(tryCoreQueueContextAction('rate:4.5', ['libzci-occurrence-11', 'libzci-occurrence-10'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.rate.mock.calls.map((call) => call.slice(0, 2))).toEqual([[2, 4.5], [1, 4.5]]);
  });

  it('passes non-routed actions through to the legacy path', () => {
    observe([row(1)]);
    for (const actionId of ['track-details', 'track-lyrics', 'toggle-library', 'separate-subsongs', 'remove-favorite']) {
      expect(tryCoreQueueContextAction(actionId, ['libzci-occurrence-1'])).toBe(false);
    }
    expect(channels.shuffle).not.toHaveBeenCalled();
    expect(channels.remove).not.toHaveBeenCalled();
    expect(channels.nextBatch).not.toHaveBeenCalled();
  });

  it('passes legacy, mixed and empty selections through', () => {
    observe([row(1)]);
    expect(tryCoreQueueContextAction('remove', ['legacy-9'])).toBe(false);
    expect(tryCoreQueueContextAction('remove', ['libzci-occurrence-1', 'legacy-9'])).toBe(false);
    expect(tryCoreQueueContextAction('remove', [])).toBe(false);
    expect(tryCoreQueueContextAction('randomize-queue', ['legacy-9'])).toBe(false);
    expect(channels.shuffle).not.toHaveBeenCalled();
    expect(channels.remove).not.toHaveBeenCalled();
  });

  it('passes everything through without a live binding', () => {
    expect(tryCoreQueueContextAction('remove', ['libzci-occurrence-1'])).toBe(false);
    expect(tryCoreQueueContextAction('randomize-queue', ['libzci-occurrence-1'])).toBe(false);
    expect(channels.shuffle).not.toHaveBeenCalled();
    expect(channels.remove).not.toHaveBeenCalled();
  });

  it('routes copy-filename by copying live queue display paths in order', async () => {
    observe([row(10, 'key-a'), row(11, 'key-b')]);
    vi.stubGlobal('navigator', { clipboard: { writeText: channels.clipboard } });
    expect(tryCoreQueueContextAction('copy-filename', ['libzci-occurrence-11', 'libzci-occurrence-10'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.clipboard).toHaveBeenCalledWith('track-11.mp3\ntrack-10.mp3');
    expect(tryCoreQueueContextAction('copy-filename', ['libzci-occurrence-99'])).toBe(false);
  });

  it('warns and stays handled when a post rejects', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    observe([row(1)]);
    channels.shuffle.mockRejectedValueOnce(new Error('owner unreachable'));
    expect(tryCoreQueueContextAction('randomize-queue', ['libzci-occurrence-1'])).toBe(true);
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(warn).toHaveBeenCalled();
  });
});
