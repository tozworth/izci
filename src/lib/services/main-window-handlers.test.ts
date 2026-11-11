import { describe, expect, it, vi, beforeEach } from 'vitest';
import { createMainWindowPanelHandlers } from './main-window-handlers';

const coreRoute = vi.hoisted(() => vi.fn((_actionId: string, _ids: string[]) => false));

vi.mock('$lib/services/libzci/queue-panel-actions', () => ({
  tryCoreQueueContextAction: coreRoute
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
      setCollectionSelection: vi.fn()
    },
    filesystemFolders: { rememberMany: vi.fn() },
    importController: { openFiles: vi.fn() },
    windowSelection: { handleLibraryPanelSelect: vi.fn(), handleLibraryPanelSetSelection: vi.fn() },
    getActiveView: () => 'queue' as const,
    multiplayerController: { activateTrack: () => false },
    sendTrackToChat: vi.fn(),
    freeplayActions: { handleQueueContextAction: vi.fn(), handleLibraryContextAction: vi.fn() },
    upNext: { remove: vi.fn() },
    playbackCommands: { activateQueueTrack: vi.fn() },
    activateLibraryPanelTrack: vi.fn(),
    transport: { toggleQueueShuffle: vi.fn(), cycleQueueRepeat: vi.fn() },
    ...overrides
  } as unknown as Parameters<typeof createMainWindowPanelHandlers>[0];
}

beforeEach(() => {
  coreRoute.mockReset();
  coreRoute.mockReturnValue(false);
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
