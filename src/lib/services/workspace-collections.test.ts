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
import type { CoreCatalogOutcome, CoreProfileOutcome } from './libzci/owner-client';

const channels = vi.hoisted(() => ({
  removeOccurrence: vi.fn(async (_occurrence: number) => ({})),
  moveOccurrence: vi.fn(async (_occurrence: number, _index: number) => ({})),
  removeMedia: vi.fn(async (_mediaIds: number[]) => []),
  favorite: vi.fn(async (_media: number, _favorite: boolean) => ({})),
  rate: vi.fn(async (_media: number, _rating: number | undefined) => ({})),
  append: vi.fn(async (_sources: unknown[]): Promise<CoreProfileOutcome[]> => []),
  addFiles: vi.fn(
    async (_files: File[], _handles: unknown[] = [], _verifyUnknown = true): Promise<CoreCatalogOutcome> => ({
      duplicate: false,
      revision: 9,
      media: [],
      bookmark: null,
      root: null,
      scan: null
    })
  ),
  openImage: vi.fn(async (_item: unknown, _items: unknown) => undefined),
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
  libraryStore: { remove: vi.fn((_ids: string[]) => []), add: vi.fn(() => []), updateRating: vi.fn() },
  favoritesStore: { remove: vi.fn((_ids: string[]) => []), add: vi.fn(() => []), updateRating: vi.fn() }
}));

vi.mock('$lib/services/app-install', () => ({
  appInstallService: { markEngaged: vi.fn() }
}));

vi.mock('./image-session', () => ({
  imageSession: { open: channels.openImage }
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
  rateFlaggedMedia: channels.rate,
  appendFlaggedSources: channels.append
}));

vi.mock('./libzci/flagged-catalog-add', () => ({
  addFlaggedFiles: channels.addFiles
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

describe('picker file adds core routing', () => {
  vi.stubGlobal('URL', {
    createObjectURL: vi.fn(() => 'blob:test'),
    revokeObjectURL: vi.fn()
  });

  function audioFile(name: string): File {
    return new File([new Uint8Array(16)], name, { type: 'audio/mpeg' });
  }

  function imageFile(name: string): File {
    return new File([new Uint8Array(16)], name, { type: 'image/jpeg' });
  }

  function catalogMedia(mediaId: number, sourceKey: string): CatalogSnapshotRow {
    return {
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
      restorable: true
    };
  }

  function observeCatalog(catalogRows: CatalogSnapshotRow[]) {
    const store = {
      observation: writable({
        queue: {
          revision: 7,
          catalogRevision: 3,
          rows: [],
          currentId: null,
          upNext: [],
          positionSeconds: 0,
          settings: null
        },
        catalog: { revision: 11, total: catalogRows.length, rows: catalogRows },
        access: 'granted',
        scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
      } satisfies CoreProfileObservation)
    };
    setFlaggedBinding({ store } as unknown as FlaggedBinding);
    return store;
  }

  function addController(selectionIds: { queue?: string[]; library?: string[] } = {}) {
    const selectTrack = vi.fn();
    const focusCollection = vi.fn();
    const controller = createWorkspaceCollectionsController({
      getState: () => ({
        queueItems: [],
        libraryItems: [],
        favoriteItems: [],
        queueSelectionIds: selectionIds.queue ?? [],
        librarySelectionIds: selectionIds.library ?? [],
        favoriteSelectionIds: [],
        playingTrack: null
      }),
      handlers: {
        focusCollection,
        selectTrack,
        showTrackDetails: vi.fn(),
        showTrackLyrics: vi.fn(),
        showLibraryGroup: vi.fn(),
        playQueue: vi.fn()
      }
    });
    return { controller, selectTrack, focusCollection };
  }

  it('routes library picker files through the catalog add and selects the first added entry', async () => {
    const store = observeCatalog([]);
    channels.addFiles.mockImplementationOnce(async (files: File[]) => {
      store.observation.set({
        queue: {
          revision: 7,
          catalogRevision: 3,
          rows: [],
          currentId: null,
          upNext: [],
          positionSeconds: 0,
          settings: null
        },
        catalog: {
          revision: 12,
          total: 2,
          rows: [catalogMedia(7, 'req/0'), catalogMedia(8, 'req/1')]
        },
        access: 'granted',
        scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
      });
      return { duplicate: false, revision: 12, media: [7, 8], bookmark: null, root: null, scan: null };
    });
    const { controller, selectTrack, focusCollection } = addController();
    controller.handleAddFiles([audioFile('b.mp3'), audioFile('a.mp3')], 'library');
    await vi.waitFor(() => expect(selectTrack).toHaveBeenCalledWith('library', 'libzci-media-7'));
    expect(channels.addFiles).toHaveBeenCalledTimes(1);
    expect(channels.addFiles.mock.calls[0]?.[0].map((file: File) => file.name)).toEqual([
      'a.mp3',
      'b.mp3'
    ]);
    expect(channels.addFiles.mock.calls[0]?.[1]).toEqual([]);
    expect(focusCollection).not.toHaveBeenCalled();
    expect(libraryStore.add).not.toHaveBeenCalled();
  });

  it('focuses the library when something is already selected', async () => {
    observeCatalog([]);
    channels.addFiles.mockImplementationOnce(async () => ({
      duplicate: false,
      revision: 12,
      media: [7],
      bookmark: null,
      root: null,
      scan: null
    }));
    const { controller, selectTrack, focusCollection } = addController({ library: ['legacy-1'] });
    controller.handleAddFiles([audioFile('a.mp3')], 'library');
    await vi.waitFor(() => expect(channels.addFiles).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(focusCollection).toHaveBeenCalledWith('library'));
    expect(selectTrack).not.toHaveBeenCalled();
  });

  it('appends queue picker files as occurrences and selects the first appended one', async () => {
    const store = observeCatalog([]);
    channels.addFiles.mockImplementationOnce(async () => {
      store.observation.set({
        queue: {
          revision: 7,
          catalogRevision: 3,
          rows: [],
          currentId: null,
          upNext: [],
          positionSeconds: 0,
          settings: null
        },
        catalog: { revision: 12, total: 1, rows: [catalogMedia(9, 'req/0')] },
        access: 'granted',
        scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
      });
      return { duplicate: false, revision: 12, media: [9], bookmark: null, root: null, scan: null };
    });
    channels.append.mockImplementationOnce(async (sources: unknown[]) => [
      { duplicate: false, appended: [31], revision: 13, load: null, stop: false }
    ]);
    const { controller, selectTrack } = addController();
    controller.handleAddFiles([audioFile('a.mp3')], 'queue');
    await vi.waitFor(() => expect(channels.append).toHaveBeenCalledTimes(1));
    expect(channels.append.mock.calls[0]?.[0]).toEqual([
      { key: 'req/0', kind: 'browser_handle', locator: 'fs:req/0', display_path: 'track-9.mp3' }
    ]);
    expect(selectTrack).toHaveBeenCalledWith('queue', 'libzci-occurrence-31');
    expect(queueStore.add).not.toHaveBeenCalled();
  });

  it('opens the viewer for queue images without queuing them', async () => {
    observeCatalog([]);
    const { controller } = addController();
    controller.handleAddFiles([audioFile('a.mp3'), imageFile('cover.jpg')], 'queue');
    await vi.waitFor(() => expect(channels.addFiles).toHaveBeenCalledTimes(1));
    expect(channels.addFiles.mock.calls[0]?.[0].map((file: File) => file.name)).toEqual(['a.mp3']);
    expect(channels.openImage).toHaveBeenCalledTimes(1);
    expect(channels.openImage.mock.calls[0]?.[0]).toMatchObject({ name: 'cover.jpg', kind: 'image' });
  });

  it('falls back to the legacy stores without a live binding', () => {
    const { controller } = addController();
    controller.handleAddFiles([audioFile('a.mp3')], 'library');
    expect(channels.addFiles).not.toHaveBeenCalled();
    expect(libraryStore.add).toHaveBeenCalledTimes(1);
  });
});
