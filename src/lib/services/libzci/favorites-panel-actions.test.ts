import { afterEach, describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';
import { tryCoreFavoritesContextAction } from './favorites-panel-actions';
import {
  closeFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from './flagged-binding';
import type { CoreProfileObservation } from './profile-observation';
import type { CatalogSnapshotRow } from './catalog-snapshot';

const channels = vi.hoisted(() => ({
  favorite: vi.fn(async (_media: number, _favorite: boolean) => ({})),
  rate: vi.fn(async (_media: number, _rating: number | undefined) => ({}))
}));

vi.mock('./flagged-queue', () => ({
  favoriteFlaggedMedia: channels.favorite,
  rateFlaggedMedia: channels.rate
}));

function catalogRow(mediaId: number): CatalogSnapshotRow {
  return {
    mediaId,
    title: `track-${mediaId}.mp3`,
    artist: 'Artist',
    album: 'Album',
    kind: 'audio',
    inLibrary: true,
    favorite: true,
    rating: undefined,
    playCount: 0,
    durationSeconds: null,
    displayPath: `track-${mediaId}.mp3`,
    restorable: true
  };
}

function observe(): void {
  const observation: CoreProfileObservation = {
    queue: null,
    catalog: {
      revision: 11,
      total: 1,
      rows: [catalogRow(1)]
    },
    access: 'granted',
    scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
  };
  setFlaggedBinding({ store: { observation: writable(observation) } } as unknown as FlaggedBinding);
}

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  closeFlaggedBinding('test teardown');
});

describe('core favorites panel actions', () => {
  it('unfavorites every selected media in order', async () => {
    observe();
    expect(tryCoreFavoritesContextAction('remove-favorite', ['libzci-media-3', 'libzci-media-1'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.favorite.mock.calls.map((call) => call.slice(0, 2))).toEqual([[3, false], [1, false]]);
  });

  it('routes rate values and clears per media in order', async () => {
    observe();
    expect(tryCoreFavoritesContextAction('rate:4.5', ['libzci-media-1', 'libzci-media-2'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.rate.mock.calls.map((call) => call.slice(0, 2))).toEqual([[1, 4.5], [2, 4.5]]);
    vi.clearAllMocks();
    expect(tryCoreFavoritesContextAction('rate:clear', ['libzci-media-1'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.rate).toHaveBeenCalledWith(1, undefined);
  });

  it('passes non-routed actions through to the legacy path', () => {
    observe();
    for (const actionId of ['remove', 'toggle-favorite', 'track-details', 'add-to-queue', 'replace-queue', 'play-next', 'copy-filename', 'rate']) {
      expect(tryCoreFavoritesContextAction(actionId, ['libzci-media-1'])).toBe(false);
    }
    expect(channels.favorite).not.toHaveBeenCalled();
    expect(channels.rate).not.toHaveBeenCalled();
  });

  it('passes legacy, mixed and empty selections through', () => {
    observe();
    expect(tryCoreFavoritesContextAction('remove-favorite', ['legacy-9'])).toBe(false);
    expect(tryCoreFavoritesContextAction('remove-favorite', ['libzci-media-1', 'legacy-9'])).toBe(false);
    expect(tryCoreFavoritesContextAction('remove-favorite', [])).toBe(false);
    expect(channels.favorite).not.toHaveBeenCalled();
  });

  it('passes everything through without a live binding', () => {
    expect(tryCoreFavoritesContextAction('remove-favorite', ['libzci-media-1'])).toBe(false);
    expect(tryCoreFavoritesContextAction('rate:3', ['libzci-media-1'])).toBe(false);
    expect(channels.favorite).not.toHaveBeenCalled();
    expect(channels.rate).not.toHaveBeenCalled();
  });

  it('warns and stays handled when a post rejects', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    observe();
    channels.favorite.mockRejectedValueOnce(new Error('owner unreachable'));
    expect(tryCoreFavoritesContextAction('remove-favorite', ['libzci-media-1'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(warn).toHaveBeenCalled();
  });
});
