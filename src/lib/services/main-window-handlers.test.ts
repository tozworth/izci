import { describe, expect, it, vi, beforeEach } from 'vitest';
import { createMainWindowPanelHandlers } from './main-window-handlers';

const coreRoute = vi.hoisted(() => vi.fn((_actionId: string, _ids: string[]) => false));
const upnextRoute = vi.hoisted(() => vi.fn((_actionId: string, _ids: string[]) => false));
const upnextClearRoute = vi.hoisted(() => vi.fn(() => false));
const upnextActivateRoute = vi.hoisted(() => vi.fn((_id: string) => false));
const libraryRoute = vi.hoisted(() => vi.fn((_actionId: string, _ids: string[]) => false));
const favoritesRoute = vi.hoisted(() => vi.fn((_actionId: string, _ids: string[]) => false));

vi.mock('$lib/services/libzci/queue-panel-actions', () => ({
  tryCoreQueueContextAction: coreRoute
}));

vi.mock('$lib/services/libzci/library-panel-actions', () => ({
  tryCoreLibraryContextAction: libraryRoute
}));

vi.mock('$lib/services/libzci/favorites-panel-actions', () => ({
  tryCoreFavoritesContextAction: favoritesRoute
}));

vi.mock('$lib/services/libzci/upnext-panel-actions', () => ({
  tryCoreUpNextContextAction: upnextRoute,
  tryCoreUpNextClear: upnextClearRoute,
  tryCoreUpNextActivate: upnextActivateRoute
}));

function deps(overrides: Record<string, unknown> = {}) {
  return {
    getIsMultiplayerClient: () => false,
    getIsFreeplayClient: () => false,
    workspaceCollections: {
      handleAddFiles: vi.fn(),
      handleQueueContextAction: vi.fn(),
      handleLibraryContextAction: vi.fn(),
      handleFavoriteContextAction: vi.fn(),
      handleUpNextContextAction: vi.fn()
    },
    workspaceShell: {
      clearLibraryGroupRequest: vi.fn(),
      selectTrack: vi.fn(),
      setCollectionSelection: vi.fn(),
      cancelScan: vi.fn()
    },
    filesystemFolders: { rememberMany: vi.fn() },
    importController: { openFiles: vi.fn() },
    windowSelection: { handleLibraryPanelSelect: vi.fn(), handleLibraryPanelSetSelection: vi.fn() },
    getActiveView: () => 'queue' as const,
    multiplayerController: { activateTrack: () => false },
    sendTrackToChat: vi.fn(),
    freeplayActions: { handleQueueContextAction: vi.fn(), handleLibraryContextAction: vi.fn() },
    upNext: { remove: vi.fn(), clear: vi.fn() },
    playbackCommands: { activateQueueTrack: vi.fn() },
    activateLibraryPanelTrack: vi.fn(),
    transport: { toggleQueueShuffle: vi.fn(), cycleQueueRepeat: vi.fn() },
    ...overrides
  } as unknown as Parameters<typeof createMainWindowPanelHandlers>[0];
}

beforeEach(() => {
  coreRoute.mockReset();
  coreRoute.mockReturnValue(false);
  upnextRoute.mockReset();
  upnextRoute.mockReturnValue(false);
  upnextClearRoute.mockReset();
  upnextClearRoute.mockReturnValue(false);
  upnextActivateRoute.mockReset();
  upnextActivateRoute.mockReturnValue(false);
  libraryRoute.mockReset();
  libraryRoute.mockReturnValue(false);
  favoritesRoute.mockReset();
  favoritesRoute.mockReturnValue(false);
});

describe('main window queue context routing', () => {
  it('prefers core when the panel selection is core-driven', () => {
    coreRoute.mockReturnValue(true);
    const d = deps();
    const { queuePanelHandlers } = createMainWindowPanelHandlers(d);
    queuePanelHandlers.contextAction({ detail: { actionId: 'remove', ids: ['libzci-occurrence-1'] } } as never);
    expect(coreRoute).toHaveBeenCalledWith('remove', ['libzci-occurrence-1']);
    expect(d.workspaceCollections.handleQueueContextAction).not.toHaveBeenCalled();
    expect(d.sendTrackToChat).not.toHaveBeenCalled();
  });

  it('falls through to legacy when core passes', () => {
    const d = deps();
    const { queuePanelHandlers } = createMainWindowPanelHandlers(d);
    queuePanelHandlers.contextAction({ detail: { actionId: 'remove', ids: ['legacy-9'] } } as never);
    expect(coreRoute).toHaveBeenCalledWith('remove', ['legacy-9']);
    expect(d.workspaceCollections.handleQueueContextAction).toHaveBeenCalledWith('remove', ['legacy-9']);
  });

  it('keeps send-to-chat on the legacy path after a core pass', () => {
    const d = deps();
    const { queuePanelHandlers } = createMainWindowPanelHandlers(d);
    queuePanelHandlers.contextAction({ detail: { actionId: 'send-to-chat', ids: ['libzci-occurrence-1'] } } as never);
    expect(coreRoute).toHaveBeenCalledWith('send-to-chat', ['libzci-occurrence-1']);
    expect(d.sendTrackToChat).toHaveBeenCalledWith('queue', 'libzci-occurrence-1');
    expect(d.workspaceCollections.handleQueueContextAction).not.toHaveBeenCalled();
  });
});

describe('main window library context routing', () => {
  it('prefers core when the panel selection is library-driven', () => {
    libraryRoute.mockReturnValue(true);
    const d = deps();
    const { libraryPanelHandlers } = createMainWindowPanelHandlers(d);
    libraryPanelHandlers.contextAction({ detail: { actionId: 'toggle-favorite', ids: ['libzci-media-1'] } } as never);
    expect(libraryRoute).toHaveBeenCalledWith('toggle-favorite', ['libzci-media-1']);
    expect(d.workspaceCollections.handleLibraryContextAction).not.toHaveBeenCalled();
    expect(d.sendTrackToChat).not.toHaveBeenCalled();
  });

  it('falls through to legacy when core passes', () => {
    const d = deps();
    const { libraryPanelHandlers } = createMainWindowPanelHandlers(d);
    libraryPanelHandlers.contextAction({ detail: { actionId: 'remove', ids: ['legacy-9'] } } as never);
    expect(libraryRoute).toHaveBeenCalledWith('remove', ['legacy-9']);
    expect(d.workspaceCollections.handleLibraryContextAction).toHaveBeenCalledWith('remove', ['legacy-9']);
  });

  it('keeps send-to-chat on the legacy path after a core pass', () => {
    const d = deps();
    const { libraryPanelHandlers } = createMainWindowPanelHandlers(d);
    libraryPanelHandlers.contextAction({ detail: { actionId: 'send-to-chat', ids: ['libzci-media-1'] } } as never);
    expect(libraryRoute).toHaveBeenCalledWith('send-to-chat', ['libzci-media-1']);
    expect(d.sendTrackToChat).toHaveBeenCalled();
    expect(d.workspaceCollections.handleLibraryContextAction).not.toHaveBeenCalled();
  });

  it('routes add-to-queue through core when the dispatcher claims it', () => {
    libraryRoute.mockReturnValue(true);
    const d = deps();
    const { libraryPanelHandlers } = createMainWindowPanelHandlers(d);
    libraryPanelHandlers.contextAction({ detail: { actionId: 'add-to-queue', ids: ['libzci-media-1', 'libzci-media-2'] } } as never);
    expect(libraryRoute).toHaveBeenCalledWith('add-to-queue', ['libzci-media-1', 'libzci-media-2']);
    expect(favoritesRoute).not.toHaveBeenCalled();
    expect(d.workspaceCollections.handleLibraryContextAction).not.toHaveBeenCalled();
  });
});

describe('main window favorites context routing', () => {
  it('prefers core favorites after the library dispatcher passes', () => {
    favoritesRoute.mockReturnValue(true);
    const d = deps();
    const { libraryPanelHandlers } = createMainWindowPanelHandlers(d);
    libraryPanelHandlers.contextAction({ detail: { actionId: 'remove-favorite', ids: ['libzci-media-1'] } } as never);
    expect(libraryRoute).toHaveBeenCalledWith('remove-favorite', ['libzci-media-1']);
    expect(favoritesRoute).toHaveBeenCalledWith('remove-favorite', ['libzci-media-1']);
    expect(d.workspaceCollections.handleLibraryContextAction).not.toHaveBeenCalled();
    expect(d.workspaceCollections.handleFavoriteContextAction).not.toHaveBeenCalled();
    expect(d.sendTrackToChat).not.toHaveBeenCalled();
  });

  it('falls through to legacy favorites when both dispatchers pass', () => {
    const d = deps({ getActiveView: () => 'favorites' as const });
    const { libraryPanelHandlers } = createMainWindowPanelHandlers(d);
    libraryPanelHandlers.contextAction({ detail: { actionId: 'remove-favorite', ids: ['legacy-9'] } } as never);
    expect(libraryRoute).toHaveBeenCalledWith('remove-favorite', ['legacy-9']);
    expect(favoritesRoute).toHaveBeenCalledWith('remove-favorite', ['legacy-9']);
    expect(d.workspaceCollections.handleFavoriteContextAction).toHaveBeenCalledWith('remove-favorite', ['legacy-9']);
  });
});

describe('main window up-next routing', () => {
  it('prefers core for remove-from-up-next, then falls back to the queue dispatcher', () => {
    upnextRoute.mockReturnValue(true);
    const d = deps();
    const { upNextPanelHandlers } = createMainWindowPanelHandlers(d);
    upNextPanelHandlers.contextAction({ detail: { actionId: 'remove-from-up-next', ids: ['libzci-occurrence-1'] } } as never);
    expect(upnextRoute).toHaveBeenCalledWith('remove-from-up-next', ['libzci-occurrence-1']);
    expect(coreRoute).not.toHaveBeenCalled();
    expect(d.workspaceCollections.handleUpNextContextAction).not.toHaveBeenCalled();
  });

  it('routes other up-next row actions through the queue dispatcher before legacy', () => {
    const d = deps();
    const { upNextPanelHandlers } = createMainWindowPanelHandlers(d);
    upNextPanelHandlers.contextAction({ detail: { actionId: 'toggle-favorite', ids: ['libzci-occurrence-1'] } } as never);
    expect(upnextRoute).toHaveBeenCalledWith('toggle-favorite', ['libzci-occurrence-1']);
    expect(coreRoute).toHaveBeenCalledWith('toggle-favorite', ['libzci-occurrence-1']);
    expect(d.workspaceCollections.handleUpNextContextAction).toHaveBeenCalledWith('toggle-favorite', ['libzci-occurrence-1']);
  });

  it('clears core first, falling back to the legacy store', () => {
    upnextClearRoute.mockReturnValue(true);
    const claimed = deps();
    createMainWindowPanelHandlers(claimed).upNextPanelHandlers.clear();
    expect(upnextClearRoute).toHaveBeenCalledTimes(1);
    expect(claimed.upNext.clear).not.toHaveBeenCalled();
    upnextClearRoute.mockReturnValue(false);
    const legacy = deps();
    createMainWindowPanelHandlers(legacy).upNextPanelHandlers.clear();
    expect(legacy.upNext.clear).toHaveBeenCalledTimes(1);
  });

  it('activates core rows without touching the legacy up-next list', () => {
    upnextActivateRoute.mockReturnValue(true);
    const d = deps();
    const { upNextPanelHandlers } = createMainWindowPanelHandlers(d);
    upNextPanelHandlers.activate({ detail: 'libzci-occurrence-2' } as never);
    expect(upnextActivateRoute).toHaveBeenCalledWith('libzci-occurrence-2');
    expect(d.upNext.remove).not.toHaveBeenCalled();
    expect(d.playbackCommands.activateQueueTrack).not.toHaveBeenCalled();
  });

  it('forwards scan cancel to the workspace shell', () => {
    const d = deps();
    const { libraryPanelHandlers } = createMainWindowPanelHandlers(d);
    libraryPanelHandlers.cancelScan?.();
    expect(d.workspaceShell.cancelScan).toHaveBeenCalledTimes(1);
  });
});
