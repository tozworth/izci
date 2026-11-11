import { afterEach, describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';
import { createWorkspaceCollectionsController } from './workspace-collections';
import {
  closeFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from './libzci/flagged-binding';
import type { CoreProfileObservation } from './libzci/profile-observation';
import type { QueueSnapshotRow } from './libzci/queue-snapshot';
import { queueStore, libraryStore, favoritesStore } from '$lib/stores/queue';
import { playerController } from '$lib/services/player-controller';
import type { TrackItem } from '$lib/types';
import type { CatalogSnapshotRow } from './libzci/catalog-snapshot';

const channels = vi.hoisted(() => ({
  removeOccurrence: vi.fn(async (_occurrence: number) => ({})),
  moveOccurrence: vi.fn(async (_occurrence: number, _index: number) => ({})),
  removeMedia: vi.fn(async (_mediaIds: number[]) => []),
  favorite: vi.fn(async (_media: number, _favorite: boolean) => ({})),
  rate: vi.fn(async (_media: number, _rating: number | undefined) => ({})),
  showGroup: vi.fn((_target: unknown) => undefined),
  showDetails: vi.fn(() => undefined)
}));

vi.mock('$lib/services/player-controller', () => ({
  playerController: { unload: vi.fn() }
}));

vi.mock('$lib/stores/queue', () => ({
  queueStore: {
    remove: vi.fn((_ids: string[]) => []),
    moveBy: vi.fn((_id: string, _direction: -1 | 1) => false),
    add: vi.fn(() => []),
    replaceAll: vi.fn(() => ({ removedItems: [], addedItems: [] })),
    findEquivalent: vi.fn(() => null),
    updateRating: vi.fn()
  },
  libraryStore: { remove: vi.fn((_ids: string[]) => []), updateRating: vi.fn() },
  favoritesStore: { remove: vi.fn((_ids: string[]) => []), add: vi.fn(() => []), updateRating: vi.fn() }
}));

vi.mock('$lib/services/app-install', () => ({
  appInstallService: { markEngaged: vi.fn() }
}));

vi.mock('./image-session', () => ({
  imageSession: { open: vi.fn(async () => undefined) }
}));

vi.mock('$lib/stores/up-next', () => ({
  upNext: { add: vi.fn(), remove: vi.fn() }
}));

vi.mock('$lib/stores/track-settings', () => ({
  trackSettings: { getSnapshot: () => ({ enableRatings: true }) }
}));

vi.mock('$lib/services/logging', () => ({
  logWarning: vi.fn(),
  logInfo: vi.fn(),
  logDebug: vi.fn()
}));

vi.mock('./libzci/flagged-queue', () => ({
  removeFlaggedOccurrence: channels.removeOccurrence,
  moveFlaggedOccurrence: channels.moveOccurrence,
  favoriteFlaggedMedia: channels.favorite,
  rateFlaggedMedia: channels.rate
}));

vi.mock('./libzci/flagged-catalog-remove', () => ({
  removeFlaggedMedia: channels.removeMedia
}));

function queueRow(occurrenceId: number): QueueSnapshotRow {
  return {
    occurrenceId,
    title: `track-${occurrenceId}.mp3`,
    displayPath: `track-${occurrenceId}.mp3`,
    restorable: false,
    source: null,
    subsong: null,
    isCurrent: false
  };
}

function observe(queueOccurrences: number[] | null): void {
  const observation: CoreProfileObservation = {
    queue: queueOccurrences === null
      ? null
      : {
          revision: 7,
          catalogRevision: 3,
          rows: queueOccurrences.map((occurrenceId) => queueRow(occurrenceId)),
          currentId: null,
          upNext: [],
          positionSeconds: 0,
          settings: null
        },
    catalog: null,
    access: 'granted',
    scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
  };
  setFlaggedBinding({ store: { observation: writable(observation) } } as unknown as FlaggedBinding);
}

function controller(items: { queueItems?: TrackItem[]; libraryItems?: TrackItem[] } = {}) {
  return createWorkspaceCollectionsController({
    getState: () => ({
      queueItems: items.queueItems ?? [],
      libraryItems: items.libraryItems ?? [],
      favoriteItems: [],
      queueSelectionIds: [],
      librarySelectionIds: [],
      favoriteSelectionIds: [],
      playingTrack: null
    }),
    handlers: {
      focusCollection: vi.fn(),
      selectTrack: vi.fn(),
      showTrackDetails: channels.showDetails,
      showTrackLyrics: vi.fn(),
      showLibraryGroup: channels.showGroup,
      playQueue: vi.fn()
    }
  });
}

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  closeFlaggedBinding('test teardown');
});

describe('workspace collections core routing (Oda and keyboard Delete)', () => {
  it('routes fully core-driven queue removes through core, skipping legacy unload', async () => {
    observe([1, 2, 3]);
    controller().removeTrackItems(['libzci-occurrence-3', 'libzci-occurrence-1']);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.removeOccurrence.mock.calls.map((call) => call[0])).toEqual([3, 1]);
    expect(queueStore.remove).not.toHaveBeenCalled();
    expect(playerController.unload).not.toHaveBeenCalled();
  });

  it('falls through to the legacy queue store for legacy ids', () => {
    observe([1, 2, 3]);
    controller().removeTrackItems(['legacy-9']);
    expect(channels.removeOccurrence).not.toHaveBeenCalled();
    expect(queueStore.remove).toHaveBeenCalledWith(['legacy-9']);
  });

  it('routes fully core-driven library removes and favorites unfavorites through core', async () => {
    observe(null);
    controller().removeLibraryItems(['libzci-media-2', 'libzci-media-1']);
    controller().handleFavoriteContextAction('remove-favorite', ['libzci-media-1']);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.removeMedia).toHaveBeenCalledWith([2, 1]);
    expect(libraryStore.remove).not.toHaveBeenCalled();
    expect(channels.favorite).toHaveBeenCalledWith(1, false);
  });

  it('routes core queue reorder through the live core order', async () => {
    observe([10, 11, 12]);
    expect(controller().moveQueueTrack('libzci-occurrence-11', 1)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.moveOccurrence).toHaveBeenCalledWith(11, 2);
    expect(queueStore.moveBy).not.toHaveBeenCalled();
  });

  it('navigates core library rows to their artist group', () => {
    const media: TrackItem = {
      id: 'libzci-media-1',
      name: 'track-1.mp3',
      extension: 'mp3',
      kind: 'stream',
      size: 0,
      lastModified: 0,
      path: 'track-1.mp3',
      metadata: { artist: 'Artist', album: 'Album' }
    };
    controller({ libraryItems: [media] }).handleLibraryContextAction('go-to-library-artist', ['libzci-media-1']);
    expect(channels.showGroup).toHaveBeenCalledWith(expect.objectContaining({ view: 'artists' }));
  });

  it('navigates core queue rows to their format group', () => {
    const occurrence: TrackItem = {
      id: 'libzci-occurrence-1',
      name: 'track-1.mp3',
      extension: 'mp3',
      kind: 'stream',
      size: 0,
      lastModified: 0,
      path: 'track-1.mp3'
    };
    const media: TrackItem = { ...occurrence, id: 'libzci-media-1' };
    controller({ queueItems: [occurrence], libraryItems: [media] }).handleQueueContextAction(
      'go-to-library-format',
      ['libzci-occurrence-1']
    );
    expect(channels.showGroup).toHaveBeenCalledWith(expect.objectContaining({ view: 'formats' }));
  });

  it('opens track details for core queue rows', () => {
    const occurrence: TrackItem = {
      id: 'libzci-occurrence-1',
      name: 'track-1.mp3',
      extension: 'mp3',
      kind: 'stream',
      size: 0,
      lastModified: 0,
      path: 'track-1.mp3'
    };
    controller({ queueItems: [occurrence] }).handleQueueContextAction('track-details', ['libzci-occurrence-1']);
    expect(channels.showDetails).toHaveBeenCalledTimes(1);
  });
});

describe('now-playing favorite/rate core routing', () => {
  function sourcedQueueRow(occurrenceId: number, sourceKey: string): QueueSnapshotRow {
    return {
      occurrenceId,
      title: `track-${occurrenceId}.mp3`,
      displayPath: `track-${occurrenceId}.mp3`,
      restorable: false,
      source: {
        key: sourceKey,
        kind: 'browser_handle',
        locator: `fs:${sourceKey}`,
        display_path: `track-${occurrenceId}.mp3`
      },
      subsong: null,
      isCurrent: occurrenceId === 10
    };
  }

  function catalogMedia(
    mediaId: number,
    sourceKey: string,
    favorite: boolean,
    rating: number | undefined = undefined
  ): CatalogSnapshotRow {
    return {
      mediaId,
      title: `track-${mediaId}.mp3`,
      artist: 'Artist',
      album: 'Album',
      kind: 'audio',
      inLibrary: true,
      favorite,
      rating,
      playCount: 0,
      durationSeconds: null,
      displayPath: `track-${mediaId}.mp3`,
      sourceKey,
      sourceKind: 'browser_handle',
      locator: `fs:${sourceKey}`,
      restorable: true
    };
  }

  function observeCatalog(queueRows: QueueSnapshotRow[], catalogRows: CatalogSnapshotRow[]): void {
    const observation: CoreProfileObservation = {
      queue: {
        revision: 7,
        catalogRevision: 3,
        rows: queueRows,
        currentId: 10,
        upNext: [],
        positionSeconds: 0,
        settings: null
      },
      catalog: { revision: 11, total: catalogRows.length, rows: catalogRows },
      access: 'granted',
      scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
    };
    setFlaggedBinding({ store: { observation: writable(observation) } } as unknown as FlaggedBinding);
  }

  function coreTrack(occurrenceId: number): TrackItem {
    return {
      id: `libzci-occurrence-${occurrenceId}`,
      name: `track-${occurrenceId}.mp3`,
      extension: 'mp3',
      kind: 'stream',
      size: 0,
      lastModified: 0,
      path: `track-${occurrenceId}.mp3`
    };
  }

  function legacyTrack(id: string): TrackItem {
    return {
      id,
      name: `${id}.mp3`,
      extension: 'mp3',
      kind: 'stream',
      size: 0,
      lastModified: 0,
      path: `${id}.mp3`
    };
  }

  it('favorites the now-playing core occurrence through the live catalog', async () => {
    observeCatalog(
      [sourcedQueueRow(10, 'key-1'), sourcedQueueRow(11, 'key-2')],
      [catalogMedia(1, 'key-1', true, 4.5), catalogMedia(2, 'key-2', false)]
    );
    controller().toggleFavoriteTracks([coreTrack(10), coreTrack(11)]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.favorite.mock.calls).toEqual([[1, true], [2, true]]);
    expect(favoritesStore.add).not.toHaveBeenCalled();
  });

  it('unfavorites when all joined media are already favorited', async () => {
    observeCatalog([sourcedQueueRow(10, 'key-1')], [catalogMedia(1, 'key-1', true, 4.5)]);
    controller().toggleFavoriteTracks([coreTrack(10)]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.favorite).toHaveBeenCalledWith(1, false);
    expect(favoritesStore.remove).not.toHaveBeenCalled();
  });

  it('rates the now-playing core occurrence per joined media', async () => {
    observeCatalog(
      [sourcedQueueRow(10, 'key-1'), sourcedQueueRow(11, 'key-2')],
      [catalogMedia(1, 'key-1', false), catalogMedia(2, 'key-2', false)]
    );
    controller().rateTracks([coreTrack(11), coreTrack(10)], 4);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.rate.mock.calls).toEqual([[2, 4], [1, 4]]);
    expect(queueStore.updateRating).not.toHaveBeenCalled();
    expect(libraryStore.updateRating).not.toHaveBeenCalled();
    expect(favoritesStore.updateRating).not.toHaveBeenCalled();
  });

  it('splits mixed selections between the core and legacy paths', async () => {
    observeCatalog([sourcedQueueRow(10, 'key-1')], [catalogMedia(1, 'key-1', false)]);
    controller().toggleFavoriteTracks([coreTrack(10), legacyTrack('legacy-9')]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.favorite).toHaveBeenCalledWith(1, true);
    expect(favoritesStore.add).toHaveBeenCalledTimes(1);
  });

  it('falls back to the legacy path without a live binding', () => {
    controller().toggleFavoriteTracks([coreTrack(1)]);
    expect(channels.favorite).not.toHaveBeenCalled();
    expect(favoritesStore.add).toHaveBeenCalledTimes(1);
    controller().rateTracks([coreTrack(1)], 3);
    expect(channels.rate).not.toHaveBeenCalled();
  });
});
