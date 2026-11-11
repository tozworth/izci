import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createWindowSelectionController } from './main-window-selection';
import type { TrackSelection } from '$lib/types';

const stores = vi.hoisted(() => ({
  favoritesStore: { select: vi.fn(), setSelection: vi.fn(), selectAll: vi.fn() },
  libraryStore: { select: vi.fn(), setSelection: vi.fn(), selectAll: vi.fn() },
  queueStore: { select: vi.fn(), setSelection: vi.fn(), selectAll: vi.fn() }
}));

vi.mock('$lib/stores/queue', () => stores);

const emptySelection: TrackSelection = { ids: [], anchorId: null, focusId: null };

function deps(overrides: Record<string, unknown> = {}) {
  return {
    getIsMultiplayerClient: () => false,
    getQueueItems: () => [],
    getLibraryItems: () => [],
    getFavoriteItems: () => [],
    getRemoteSelections: () => ({ track: emptySelection, library: emptySelection, favorites: emptySelection }),
    setRemoteSelections: vi.fn(),
    getActiveView: () => 'favorites' as const,
    focusCollection: vi.fn(),
    selectTrack: vi.fn(),
    setCollectionSelection: vi.fn(),
    isCoreFavoritesActive: () => false,
    selectFavoriteTrack: vi.fn(),
    setFavoriteSelection: vi.fn(),
    selectAllFavoriteTracks: vi.fn(),
    ...overrides
  } as unknown as Parameters<typeof createWindowSelectionController>[0];
}

function selectEvent(id: string, range = false, toggle = false) {
  return { detail: { id, range, toggle } } as CustomEvent<{ id: string; range: boolean; toggle: boolean }>;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('favorites selection routing', () => {
  it('delegates favorites select to the shell when the core feed is live', () => {
    const d = deps({ isCoreFavoritesActive: () => true });
    const controller = createWindowSelectionController(d);
    controller.handleLibraryPanelSelect(selectEvent('libzci-media-1', false, true));
    expect(d.focusCollection).toHaveBeenCalledWith('library');
    expect(d.selectFavoriteTrack).toHaveBeenCalledWith('libzci-media-1', { range: false, toggle: true });
    expect(stores.favoritesStore.select).not.toHaveBeenCalled();
  });

  it('keeps the legacy favorites store when the flag is off', () => {
    const d = deps();
    const controller = createWindowSelectionController(d);
    controller.handleLibraryPanelSelect(selectEvent('fav-1', true, false));
    expect(d.selectFavoriteTrack).not.toHaveBeenCalled();
    expect(stores.favoritesStore.select).toHaveBeenCalledWith('fav-1', { range: true, toggle: false });
  });

  it('keeps remote favorites selection for multiplayer clients', () => {
    const d = deps({
      getIsMultiplayerClient: () => true,
      getFavoriteItems: () => [{ id: 'libzci-media-1' }],
      isCoreFavoritesActive: () => true
    });
    const controller = createWindowSelectionController(d);
    controller.handleLibraryPanelSelect(selectEvent('libzci-media-1'));
    expect(d.selectFavoriteTrack).not.toHaveBeenCalled();
    expect(stores.favoritesStore.select).not.toHaveBeenCalled();
    expect(d.setRemoteSelections).toHaveBeenCalled();
  });

  it('delegates favorites set-selection to the shell when the core feed is live', () => {
    const d = deps({ isCoreFavoritesActive: () => true });
    const controller = createWindowSelectionController(d);
    const selection: TrackSelection = { ids: ['libzci-media-1'], anchorId: 'libzci-media-1', focusId: 'libzci-media-1' };
    controller.handleLibraryPanelSetSelection({ detail: selection } as CustomEvent<TrackSelection>);
    expect(d.setFavoriteSelection).toHaveBeenCalledWith(selection);
    expect(stores.favoritesStore.setSelection).not.toHaveBeenCalled();
  });

  it('delegates favorites select-all to the shell when the core feed is live', () => {
    const d = deps({ isCoreFavoritesActive: () => true });
    const controller = createWindowSelectionController(d);
    controller.selectAllFavorites();
    expect(d.selectAllFavoriteTracks).toHaveBeenCalled();
    expect(stores.favoritesStore.selectAll).not.toHaveBeenCalled();
  });

  it('leaves queue selection on the legacy path', () => {
    const d = deps({ isCoreFavoritesActive: () => true });
    const controller = createWindowSelectionController(d);
    controller.select('queue', 'legacy-9', {});
    expect(d.selectFavoriteTrack).not.toHaveBeenCalled();
    expect(stores.queueStore.select).toHaveBeenCalledWith('legacy-9', {});
  });
});
