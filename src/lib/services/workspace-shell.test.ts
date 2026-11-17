import { afterEach, describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';
import { createWorkspaceShellController } from './workspace-shell';
import { workspacePanelState } from '$lib/stores/workspace-panel-state';
import { normalizePlaybackSettings } from '$lib/stores/playback-settings';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from '$lib/services/libzci/flagged-binding';
import type { CoreProfileObservation } from '$lib/services/libzci/profile-observation';
import type { QueueSnapshotRow } from '$lib/services/libzci/queue-snapshot';
import type { CatalogSnapshotRow } from '$lib/services/libzci/catalog-snapshot';
import type { CoreScanObservation } from '$lib/services/libzci/scan-observation';
import type { TrackItem, WorkspaceTabFocusMode } from '$lib/types';

const shellMocks = vi.hoisted(() => ({
  queryCatalogAll: vi.fn(
    async (_query: unknown, _revision: unknown): Promise<{ revision: number; total: number; rows: CatalogSnapshotRow[] }> => ({
      revision: 0,
      total: 0,
      rows: []
    })
  ),
  cancelScan: vi.fn(async (_token: string): Promise<void> => undefined)
}));

vi.mock('./libzci/flagged-observation', () => ({
  queryFlaggedCatalogAll: shellMocks.queryCatalogAll
}));

vi.mock('./libzci/flagged-scan', () => ({
  cancelFlaggedScan: shellMocks.cancelScan
}));

vi.mock('$lib/services/logging', async (importOriginal) => {
  const actual = await importOriginal<typeof import('$lib/services/logging')>();
  return { ...actual, logWarning: vi.fn() };
});

afterEach(() => {
  workspacePanelState.reset();
  closeFlaggedBinding('test teardown');
  vi.clearAllMocks();
});

describe('Queue focus on track change', () => {
  it.each<{
    mode: WorkspaceTabFocusMode;
    initiallyOpen: boolean;
    focused: boolean;
    open: boolean;
  }>([
    { mode: 'off', initiallyOpen: true, focused: false, open: true },
    { mode: 'off', initiallyOpen: false, focused: false, open: false },
    { mode: 'focus-only', initiallyOpen: true, focused: true, open: true },
    { mode: 'focus-only', initiallyOpen: false, focused: false, open: false },
    { mode: 'open-and-focus', initiallyOpen: true, focused: true, open: true },
    { mode: 'open-and-focus', initiallyOpen: false, focused: true, open: true }
  ])('$mode with Queue open=$initiallyOpen', ({ mode, initiallyOpen, focused, open }) => {
    const select = vi.fn();
    const shell = createWorkspaceShellController({
      getQueueContextActions: () => [], getLibraryContextActions: () => [],
      collectionSelection: { clear: vi.fn(), select, set: vi.fn(), selectAll: vi.fn() }
    });
    shell.sync({
      innerWidth: 1600, queueItems: [], libraryItems: [], favoriteItems: [], collectionsReady: true,
      queueSelectionIds: [], librarySelectionIds: [], librarySelectionAnchorId: null,
      favoriteSelectionIds: [], favoriteSelectionAnchorId: null, favoritePlayingId: null,
      playingTrackId: null, shuffleEnabled: false, repeatMode: 'off', keepEmptyWorkspacePanelsOpen: false
    });
    try {
      shell.setActiveWorkspaceTab('library');
      // Remember the non-default panel when reopening a closed Queue tab.
      shell.moveWorkspaceTab({ tabId: 'queue', sourcePanelId: 'left', targetPanelId: 'right', position: 'end' });
      shell.setActiveWorkspaceTab('library');
      if (!initiallyOpen) shell.closeWorkspaceTab('queue');
      const previousPanelState = workspacePanelState.getSnapshot();

      shell.selectTrack('queue', 'next-track', { focus: mode });

      expect(select).toHaveBeenCalledWith('queue', 'next-track', {});
      expect(shell.getSnapshot().activeWorkspaceTab).toBe(focused ? 'queue' : 'library');
      expect(shell.getSnapshot().activeCollection).toBe(focused ? 'queue' : 'library');
      expect(shell.getSnapshot().queuePanelProps.keyboardActive).toBe(focused);
      expect(workspacePanelState.getSnapshot().panels.right.includes('queue')).toBe(open);
      if (!focused) expect(workspacePanelState.getSnapshot()).toEqual(previousPanelState);

      // Explicit Queue navigation still opens and focuses it in every mode.
      shell.closeWorkspaceTab('queue');
      shell.showQueueTrack('next-track');
      expect(shell.getSnapshot().activeWorkspaceTab).toBe('queue');
      expect(workspacePanelState.getSnapshot().panels.right).toContain('queue');
    } finally {
      shell.destroy();
    }
  });

  it('defaults to opening and focusing Queue for missing or invalid settings', () => {
    expect(normalizePlaybackSettings({}).focusQueueOnTrackChange).toBe('open-and-focus');
    expect(normalizePlaybackSettings({ focusQueueOnTrackChange: 'invalid' }).focusQueueOnTrackChange).toBe('open-and-focus');
    for (const mode of ['off', 'focus-only', 'open-and-focus']) {
      expect(normalizePlaybackSettings({ focusQueueOnTrackChange: mode }).focusQueueOnTrackChange).toBe(mode);
    }
  });
});

describe('Visualizer docking', () => {  it('opens, moves, closes, and reopens in the remembered panel without changing the collection', () => {
    const shell = createWorkspaceShellController({ getQueueContextActions: () => [], getLibraryContextActions: () => [] });
    shell.sync({
      innerWidth: 1600, queueItems: [], libraryItems: [], favoriteItems: [], collectionsReady: true,
      queueSelectionIds: [], librarySelectionIds: [], librarySelectionAnchorId: null,
      favoriteSelectionIds: [], favoriteSelectionAnchorId: null, favoritePlayingId: null,
      playingTrackId: null, shuffleEnabled: false, repeatMode: 'off', keepEmptyWorkspacePanelsOpen: false
    });
    try {
      shell.showWorkspaceTab('visualizer');
      expect(shell.getSnapshot().workspaceTabs.find((tab) => tab.id === 'visualizer')?.label).toBe('Visualizer');
      expect(workspacePanelState.getSnapshot().panels.center).toContain('visualizer');
      shell.moveWorkspaceTab({ tabId: 'visualizer', sourcePanelId: 'center', targetPanelId: 'right', position: 'end' });
      expect(workspacePanelState.getSnapshot().lastPanelByTab.visualizer).toBe('right');
      shell.closeWorkspaceTab('visualizer');
      expect(shell.getSnapshot().workspaceTabs.some((tab) => tab.id === 'visualizer')).toBe(false);
      shell.showWorkspaceTab('visualizer');
      expect(workspacePanelState.getSnapshot().panels.right).toEqual(['visualizer']);
      expect(shell.getSnapshot().activeWorkspaceTab).toBe('visualizer');
      expect(shell.getSnapshot().activeCollection).toBe('queue');
    } finally {
      shell.destroy();
    }
  });
});

describe('Flag-gated core queue panel feed', () => {
  function row(occurrenceId: number, title: string, isCurrent: boolean): QueueSnapshotRow {
    return {
      occurrenceId,
      title,
      displayPath: title,
      restorable: false,
      source: null,
      subsong: null,
      isCurrent
    };
  }

  function observation(rows: QueueSnapshotRow[]): CoreProfileObservation {
    return {
      queue: {
        revision: 7,
        catalogRevision: 3,
        rows,
        currentId: rows.find((candidate) => candidate.isCurrent)?.occurrenceId ?? null,
        upNext: [],
        positionSeconds: 0,
        settings: null
      },
      catalog: null,
      access: 'granted',
      scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
    };
  }

  function legacyTrack(id: string): TrackItem {
    return { id, name: `${id}.mp3`, extension: 'mp3', kind: 'stream', size: 100, lastModified: 1 };
  }

  function bind(rows: QueueSnapshotRow[]) {
    const store = { observation: writable(observation(rows)) };
    setFlaggedBinding({ store } as unknown as FlaggedBinding);
    return store;
  }

  function syncShell(shell: ReturnType<typeof createWorkspaceShellController>, items: TrackItem[], readOnly = false): void {
    shell.sync({
      innerWidth: 1600, queueItems: items, libraryItems: [], favoriteItems: [], collectionsReady: true,
      queueSelectionIds: [], librarySelectionIds: [], librarySelectionAnchorId: null,
      favoriteSelectionIds: [], favoriteSelectionAnchorId: null, favoritePlayingId: null,
      playingTrackId: null, shuffleEnabled: false, repeatMode: 'off', keepEmptyWorkspacePanelsOpen: false,
      readOnly
    });
  }

  function createShell() {
    return createWorkspaceShellController({ getQueueContextActions: () => [], getLibraryContextActions: () => [] });
  }

  it('shows legacy queue items while the flag is off', () => {
    expect(getFlaggedBinding()).toBeNull();
    const shell = createShell();
    try {
      syncShell(shell, [legacyTrack('legacy-1')]);
      expect(shell.getSnapshot().queuePanelProps.items.map((item) => item.id)).toEqual(['legacy-1']);
    } finally {
      shell.destroy();
    }
  });

  it('shows core rows once a live binding publishes', () => {
    const store = bind([row(1, 'one.mp3', false), row(2, 'two.ogg', true)]);
    const shell = createShell();
    try {
      syncShell(shell, [legacyTrack('legacy-1')]);
      expect(shell.getSnapshot().queuePanelProps.items.map((item) => [item.id, item.name])).toEqual([
        ['libzci-occurrence-1', 'one.mp3'],
        ['libzci-occurrence-2', 'two.ogg']
      ]);
      // Live core updates flow without another sync.
      store.observation.set(observation([row(1, 'one.mp3', false)]));
      expect(shell.getSnapshot().queuePanelProps.items.map((item) => item.id)).toEqual(['libzci-occurrence-1']);
    } finally {
      shell.destroy();
    }
  });

  it('keeps an empty core queue empty instead of falling back to legacy', () => {
    bind([row(1, 'one.mp3', false)]);
    const shell = createShell();
    try {
      syncShell(shell, [legacyTrack('legacy-1')]);
      expect(shell.getSnapshot().queuePanelProps.items).toHaveLength(1);
      setFlaggedBinding({
        store: { observation: writable(observation([])) }
      } as unknown as FlaggedBinding);
      expect(shell.getSnapshot().queuePanelProps.items).toEqual([]);
    } finally {
      shell.destroy();
    }
  });

  it('keeps the remote feed for read-only (multiplayer client) panels', () => {
    bind([row(1, 'one.mp3', false)]);
    const shell = createShell();
    try {
      syncShell(shell, [legacyTrack('legacy-1')], true);
      expect(shell.getSnapshot().queuePanelProps.items.map((item) => item.id)).toEqual(['legacy-1']);
    } finally {
      shell.destroy();
    }
  });

  it('falls back to legacy when the binding closes', () => {
    bind([row(1, 'one.mp3', false)]);
    const shell = createShell();
    try {
      syncShell(shell, [legacyTrack('legacy-1')]);
      expect(shell.getSnapshot().queuePanelProps.items.map((item) => item.id)).toEqual(['libzci-occurrence-1']);
      closeFlaggedBinding('test');
      expect(shell.getSnapshot().queuePanelProps.items.map((item) => item.id)).toEqual(['legacy-1']);
    } finally {
      shell.destroy();
    }
  });
});

describe('Flag-gated core queue selection', () => {
  function row(occurrenceId: number, title: string): QueueSnapshotRow {
    return {
      occurrenceId,
      title,
      displayPath: title,
      restorable: false,
      source: null,
      subsong: null,
      isCurrent: false
    };
  }

  function catalogRow(mediaId: number): CatalogSnapshotRow {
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
      sourceKey: `key-${mediaId}`,
      sourceKind: 'browser_handle',
      locator: `fs:key-${mediaId}`,
      restorable: true
    };
  }

  function observation(queueRows: QueueSnapshotRow[], catalogRows: CatalogSnapshotRow[] | null = null): CoreProfileObservation {
    return {
      queue: {
        revision: 7,
        catalogRevision: 3,
        rows: queueRows,
        currentId: null,
        upNext: [],
        positionSeconds: 0,
        settings: null
      },
      catalog: catalogRows === null
        ? null
        : { revision: 11, total: catalogRows.length, rows: catalogRows },
      access: 'granted',
      scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
    };
  }

  function legacyTrack(id: string): TrackItem {
    return { id, name: `${id}.mp3`, extension: 'mp3', kind: 'stream', size: 100, lastModified: 1 };
  }

  function bind(queueRows: QueueSnapshotRow[], catalogRows: CatalogSnapshotRow[] | null = null) {
    const store = { observation: writable(observation(queueRows, catalogRows)) };
    setFlaggedBinding({ store } as unknown as FlaggedBinding);
    return store;
  }

  function syncShell(
    shell: ReturnType<typeof createWorkspaceShellController>,
    options: { queueItems?: TrackItem[]; queueSelectionIds?: string[]; librarySelectionIds?: string[]; readOnly?: boolean } = {}
  ): void {
    shell.sync({
      innerWidth: 1600,
      queueItems: options.queueItems ?? [],
      libraryItems: [],
      favoriteItems: [],
      collectionsReady: true,
      queueSelectionIds: options.queueSelectionIds ?? [],
      librarySelectionIds: options.librarySelectionIds ?? [],
      librarySelectionAnchorId: null,
      favoriteSelectionIds: [],
      favoriteSelectionAnchorId: null,
      favoritePlayingId: null,
      playingTrackId: null,
      shuffleEnabled: false,
      repeatMode: 'off',
      keepEmptyWorkspacePanelsOpen: false,
      readOnly: options.readOnly
    });
  }

  function createShell() {
    const selection = { clear: vi.fn(), select: vi.fn(), set: vi.fn(), selectAll: vi.fn() };
    const shell = createWorkspaceShellController({
      getQueueContextActions: () => [],
      getLibraryContextActions: () => [],
      collectionSelection: selection
    });
    return { shell, selection };
  }

  it('selects core rows without touching legacy stores', () => {
    bind([row(1, 'one.mp3'), row(2, 'two.ogg')]);
    const { shell, selection } = createShell();
    try {
      syncShell(shell, { queueItems: [legacyTrack('legacy-1')] });
      shell.selectTrack('queue', 'libzci-occurrence-2');
      expect(shell.getSnapshot().queuePanelProps.selectedIds).toEqual(['libzci-occurrence-2']);
      expect(selection.select).not.toHaveBeenCalled();
    } finally {
      shell.destroy();
    }
  });

  it('toggles and range-selects over core rows', () => {
    bind([row(1, 'one.mp3'), row(2, 'two.ogg'), row(3, 'three.flac')]);
    const { shell, selection } = createShell();
    try {
      syncShell(shell);
      shell.selectTrack('queue', 'libzci-occurrence-1');
      expect(shell.getSnapshot().queuePanelProps.selectedIds).toEqual(['libzci-occurrence-1']);
      shell.selectTrack('queue', 'libzci-occurrence-3', { range: true });
      expect(shell.getSnapshot().queuePanelProps.selectedIds).toEqual(['libzci-occurrence-1', 'libzci-occurrence-2', 'libzci-occurrence-3']);
      shell.selectTrack('queue', 'libzci-occurrence-2', { toggle: true });
      expect(shell.getSnapshot().queuePanelProps.selectedIds).toEqual(['libzci-occurrence-1', 'libzci-occurrence-3']);
      expect(selection.select).not.toHaveBeenCalled();
    } finally {
      shell.destroy();
    }
  });

  it('normalizes set selections against core rows', () => {
    bind([row(1, 'one.mp3'), row(2, 'two.ogg')]);
    const { shell, selection } = createShell();
    try {
      syncShell(shell);
      shell.setCollectionSelection('queue', { ids: ['libzci-occurrence-2', 'missing', 'libzci-occurrence-1'], anchorId: 'missing', focusId: 'libzci-occurrence-1' });
      expect(shell.getSnapshot().queuePanelProps.selectedIds).toEqual(['libzci-occurrence-1', 'libzci-occurrence-2']);
      expect(selection.set).not.toHaveBeenCalled();
    } finally {
      shell.destroy();
    }
  });

  it('selects all core rows at once', () => {
    bind([row(1, 'one.mp3'), row(2, 'two.ogg')]);
    const { shell, selection } = createShell();
    try {
      syncShell(shell);
      shell.selectAllTracks('queue');
      expect(shell.getSnapshot().queuePanelProps.selectedIds).toEqual(['libzci-occurrence-1', 'libzci-occurrence-2']);
      expect(selection.selectAll).not.toHaveBeenCalled();
    } finally {
      shell.destroy();
    }
  });

  it('clears the other core collection on select', () => {
    bind([row(1, 'one.mp3')], [catalogRow(7)]);
    const { shell, selection } = createShell();
    try {
      syncShell(shell);
      shell.selectTrack('library', 'libzci-media-7');
      expect(shell.getSnapshot().libraryPanelProps.selectedIds).toEqual(['libzci-media-7']);
      shell.selectTrack('queue', 'libzci-occurrence-1');
      expect(shell.getSnapshot().queuePanelProps.selectedIds).toEqual(['libzci-occurrence-1']);
      expect(shell.getSnapshot().libraryPanelProps.selectedIds).toEqual([]);
      expect(selection.clear).not.toHaveBeenCalled();
    } finally {
      shell.destroy();
    }
  });

  it('keeps the legacy path for read-only (multiplayer client) panels', () => {
    bind([row(1, 'one.mp3')]);
    const { shell, selection } = createShell();
    try {
      syncShell(shell, { queueItems: [legacyTrack('legacy-1')], readOnly: true });
      shell.selectTrack('queue', 'libzci-occurrence-1');
      expect(selection.select).toHaveBeenCalledWith('queue', 'libzci-occurrence-1', {});
      expect(shell.getSnapshot().queuePanelProps.selectedIds).toEqual([]);
    } finally {
      shell.destroy();
    }
  });

  it('falls back to legacy selection when the binding closes', () => {
    bind([row(1, 'one.mp3')]);
    const { shell } = createShell();
    try {
      syncShell(shell, { queueItems: [legacyTrack('legacy-1')], queueSelectionIds: ['legacy-1'] });
      // Core feed drives the props while live, so the legacy selection hides.
      expect(shell.getSnapshot().queuePanelProps.selectedIds).toEqual([]);
      shell.selectTrack('queue', 'libzci-occurrence-1');
      expect(shell.getSnapshot().queuePanelProps.selectedIds).toEqual(['libzci-occurrence-1']);
      closeFlaggedBinding('test');
      expect(shell.getSnapshot().queuePanelProps.selectedIds).toEqual(['legacy-1']);
    } finally {
      shell.destroy();
    }
  });
});

describe('Playing favorite/rating facts for core occurrences', () => {
  function sourcedRow(occurrenceId: number, sourceKey: string | null): QueueSnapshotRow {
    return {
      occurrenceId,
      title: `track-${occurrenceId}.mp3`,
      displayPath: `track-${occurrenceId}.mp3`,
      restorable: false,
      source: sourceKey === null
        ? null
        : {
            key: sourceKey,
            kind: 'browser_handle',
            locator: `fs:${sourceKey}`,
            display_path: `track-${occurrenceId}.mp3`
          },
      subsong: null,
      isCurrent: occurrenceId === 10
    };
  }

  function media(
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

  function observeWithCatalog(queueRows: QueueSnapshotRow[], catalogRows: CatalogSnapshotRow[]) {
    const store = {
      observation: writable({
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
      } satisfies CoreProfileObservation)
    };
    setFlaggedBinding({ store } as unknown as FlaggedBinding);
    return store;
  }

  function syncPlaying(
    shell: ReturnType<typeof createWorkspaceShellController>,
    playingTrackId: string | null,
    readOnly = false
  ): void {
    shell.sync({
      innerWidth: 1600,
      queueItems: [],
      libraryItems: [],
      favoriteItems: [],
      collectionsReady: true,
      queueSelectionIds: [],
      librarySelectionIds: [],
      librarySelectionAnchorId: null,
      favoriteSelectionIds: [],
      favoriteSelectionAnchorId: null,
      favoritePlayingId: null,
      playingTrackId,
      shuffleEnabled: false,
      repeatMode: 'off',
      keepEmptyWorkspacePanelsOpen: false,
      readOnly
    });
  }

  function createShell() {
    return createWorkspaceShellController({ getQueueContextActions: () => [], getLibraryContextActions: () => [] });
  }

  it('exposes playing favorite/rating facts for the core playing occurrence', () => {
    observeWithCatalog(
      [sourcedRow(10, 'key-1')],
      [media(1, 'key-1', true, 4.5)]
    );
    const shell = createShell();
    try {
      syncPlaying(shell, 'libzci-occurrence-10');
      expect(shell.getSnapshot().playingCoreFacts).toEqual({ favorite: true, rating: 4.5, media: 1 });
    } finally {
      shell.destroy();
    }
  });

  it('follows live catalog fact updates for the playing occurrence', () => {
    const store = observeWithCatalog(
      [sourcedRow(10, 'key-1')],
      [media(1, 'key-1', false)]
    );
    const shell = createShell();
    try {
      syncPlaying(shell, 'libzci-occurrence-10');
      expect(shell.getSnapshot().playingCoreFacts).toEqual({ favorite: false, rating: undefined, media: 1 });
      store.observation.set({
        queue: {
          revision: 8,
          catalogRevision: 4,
          rows: [sourcedRow(10, 'key-1')],
          currentId: 10,
          upNext: [],
          positionSeconds: 0,
          settings: null
        },
        catalog: { revision: 12, total: 1, rows: [media(1, 'key-1', true, 3)] },
        access: 'granted',
        scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
      });
      expect(shell.getSnapshot().playingCoreFacts).toEqual({ favorite: true, rating: 3, media: 1 });
    } finally {
      shell.destroy();
    }
  });

  it('nulls playing facts for legacy, unmapped, and read-only playing tracks', () => {
    observeWithCatalog(
      [sourcedRow(10, 'key-1'), sourcedRow(11, null)],
      [media(1, 'key-1', true, 4.5)]
    );
    const shell = createShell();
    try {
      syncPlaying(shell, 'legacy-9');
      expect(shell.getSnapshot().playingCoreFacts).toBeNull();
      syncPlaying(shell, null);
      expect(shell.getSnapshot().playingCoreFacts).toBeNull();
      syncPlaying(shell, 'libzci-occurrence-11');
      expect(shell.getSnapshot().playingCoreFacts).toBeNull();
      syncPlaying(shell, 'libzci-occurrence-99');
      expect(shell.getSnapshot().playingCoreFacts).toBeNull();
      syncPlaying(shell, 'libzci-occurrence-10', true);
      expect(shell.getSnapshot().playingCoreFacts).toBeNull();
    } finally {
      shell.destroy();
    }
  });

  it('nulls playing facts when the binding closes', () => {
    observeWithCatalog(
      [sourcedRow(10, 'key-1')],
      [media(1, 'key-1', true, 4.5)]
    );
    const shell = createShell();
    try {
      syncPlaying(shell, 'libzci-occurrence-10');
      expect(shell.getSnapshot().playingCoreFacts).toEqual({ favorite: true, rating: 4.5, media: 1 });
      closeFlaggedBinding('test');
      expect(shell.getSnapshot().playingCoreFacts).toBeNull();
    } finally {
      shell.destroy();
    }
  });
});

describe('Playing favorite-item id for core occurrences', () => {
  function sourcedRow(occurrenceId: number, sourceKey: string | null): QueueSnapshotRow {
    return {
      occurrenceId,
      title: `track-${occurrenceId}.mp3`,
      displayPath: `track-${occurrenceId}.mp3`,
      restorable: false,
      source: sourceKey === null
        ? null
        : {
            key: sourceKey,
            kind: 'browser_handle',
            locator: `fs:${sourceKey}`,
            display_path: `track-${occurrenceId}.mp3`
          },
      subsong: null,
      isCurrent: occurrenceId === 10
    };
  }

  function media(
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

  function observeWithCatalog(queueRows: QueueSnapshotRow[], catalogRows: CatalogSnapshotRow[]) {
    const store = {
      observation: writable({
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
      } satisfies CoreProfileObservation)
    };
    setFlaggedBinding({ store } as unknown as FlaggedBinding);
    return store;
  }

  function syncPlaying(
    shell: ReturnType<typeof createWorkspaceShellController>,
    playingTrackId: string | null,
    favoritePlayingId: string | null = null,
    readOnly = false
  ): void {
    shell.sync({
      innerWidth: 1600,
      queueItems: [],
      libraryItems: [],
      favoriteItems: [],
      collectionsReady: true,
      queueSelectionIds: [],
      librarySelectionIds: [],
      librarySelectionAnchorId: null,
      favoriteSelectionIds: [],
      favoriteSelectionAnchorId: null,
      favoritePlayingId,
      playingTrackId,
      shuffleEnabled: false,
      repeatMode: 'off',
      keepEmptyWorkspacePanelsOpen: false,
      readOnly
    });
  }

  function createShell() {
    return createWorkspaceShellController({ getQueueContextActions: () => [], getLibraryContextActions: () => [] });
  }

  it('maps a favorited playing occurrence to its favorites-view item id', () => {
    observeWithCatalog(
      [sourcedRow(10, 'key-1')],
      [media(1, 'key-1', true, 4.5)]
    );
    const shell = createShell();
    try {
      syncPlaying(shell, 'libzci-occurrence-10', 'fav-legacy');
      expect(shell.getSnapshot().playingCoreFavoriteItemId).toBe('libzci-media-1');
      expect(shell.getSnapshot().libraryPanelProps.favoritePlayingId).toBe('libzci-media-1');
    } finally {
      shell.destroy();
    }
  });

  it('falls back to the legacy favorite join when the playing occurrence is unfavorited or unmapped', () => {
    observeWithCatalog(
      [sourcedRow(10, 'key-1'), sourcedRow(11, null)],
      [media(1, 'key-1', false)]
    );
    const shell = createShell();
    try {
      syncPlaying(shell, 'libzci-occurrence-10', 'fav-legacy');
      expect(shell.getSnapshot().playingCoreFavoriteItemId).toBeNull();
      expect(shell.getSnapshot().libraryPanelProps.favoritePlayingId).toBe('fav-legacy');
      syncPlaying(shell, 'libzci-occurrence-11', 'fav-legacy');
      expect(shell.getSnapshot().playingCoreFavoriteItemId).toBeNull();
      expect(shell.getSnapshot().libraryPanelProps.favoritePlayingId).toBe('fav-legacy');
      syncPlaying(shell, 'legacy-9', 'fav-legacy');
      expect(shell.getSnapshot().playingCoreFavoriteItemId).toBeNull();
      expect(shell.getSnapshot().libraryPanelProps.favoritePlayingId).toBe('fav-legacy');
    } finally {
      shell.destroy();
    }
  });

  it('follows live favorite flips and binding loss for the playing occurrence', () => {
    const store = observeWithCatalog(
      [sourcedRow(10, 'key-1')],
      [media(1, 'key-1', false)]
    );
    const shell = createShell();
    try {
      syncPlaying(shell, 'libzci-occurrence-10', 'fav-legacy');
      expect(shell.getSnapshot().playingCoreFavoriteItemId).toBeNull();
      expect(shell.getSnapshot().libraryPanelProps.favoritePlayingId).toBe('fav-legacy');
      store.observation.set({
        queue: {
          revision: 8,
          catalogRevision: 4,
          rows: [sourcedRow(10, 'key-1')],
          currentId: 10,
          upNext: [],
          positionSeconds: 0,
          settings: null
        },
        catalog: { revision: 12, total: 1, rows: [media(1, 'key-1', true, 4.5)] },
        access: 'granted',
        scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
      });
      expect(shell.getSnapshot().playingCoreFavoriteItemId).toBe('libzci-media-1');
      expect(shell.getSnapshot().libraryPanelProps.favoritePlayingId).toBe('libzci-media-1');
      closeFlaggedBinding('test');
      expect(shell.getSnapshot().playingCoreFavoriteItemId).toBeNull();
      expect(shell.getSnapshot().libraryPanelProps.favoritePlayingId).toBe('fav-legacy');
    } finally {
      shell.destroy();
    }
  });

  it('keeps the legacy join for read-only panels without a live core item', () => {
    observeWithCatalog(
      [sourcedRow(10, 'key-1')],
      [media(1, 'key-1', true, 4.5)]
    );
    const shell = createShell();
    try {
      syncPlaying(shell, 'libzci-occurrence-10', 'fav-legacy', true);
      expect(shell.getSnapshot().playingCoreFavoriteItemId).toBeNull();
      expect(shell.getSnapshot().libraryPanelProps.favoritePlayingId).toBe('fav-legacy');
    } finally {
      shell.destroy();
    }
  });
});

describe('Flag-gated core catalog refresh', () => {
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

  function observation(queueCatalogRevision: number | null, catalogRows: CatalogSnapshotRow[] | null) {
    return {
      queue: queueCatalogRevision === null
        ? null
        : {
            revision: 7,
            catalogRevision: queueCatalogRevision,
            rows: [],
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
    } satisfies CoreProfileObservation;
  }

  function bind(queueCatalogRevision: number | null, catalogRows: CatalogSnapshotRow[] | null) {
    const store = { observation: writable(observation(queueCatalogRevision, catalogRows)) };
    setFlaggedBinding({ store } as unknown as FlaggedBinding);
    return store;
  }

  function syncShell(
    shell: ReturnType<typeof createWorkspaceShellController>,
    readOnly = false
  ): void {
    shell.sync({
      innerWidth: 1600,
      queueItems: [],
      libraryItems: [],
      favoriteItems: [],
      collectionsReady: true,
      queueSelectionIds: [],
      librarySelectionIds: [],
      librarySelectionAnchorId: null,
      favoriteSelectionIds: [],
      favoriteSelectionAnchorId: null,
      favoritePlayingId: null,
      playingTrackId: null,
      shuffleEnabled: false,
      repeatMode: 'off',
      keepEmptyWorkspacePanelsOpen: false,
      readOnly
    });
  }

  function createShell() {
    return createWorkspaceShellController({ getQueueContextActions: () => [], getLibraryContextActions: () => [] });
  }

  it('fires one bounded library query for an unfed snapshot', () => {
    bind(7, null);
    const shell = createShell();
    try {
      syncShell(shell);
      expect(shellMocks.queryCatalogAll).toHaveBeenCalledTimes(1);
      expect(shellMocks.queryCatalogAll.mock.calls[0]?.[0]).toEqual({
        collection: 'library',
        search: '',
        sort: 'title',
        descending: false,
        offset: 0,
        limit: 500
      });
      // The read pins the revision it was issued for.
      expect(shellMocks.queryCatalogAll.mock.calls[0]?.[1]).toBe(7);
    } finally {
      shell.destroy();
    }
  });

  it('does not re-fire while the revision is steady', () => {
    const store = bind(7, null);
    const shell = createShell();
    try {
      syncShell(shell);
      expect(shellMocks.queryCatalogAll).toHaveBeenCalledTimes(1);
      store.observation.set(observation(7, null));
      store.observation.set(observation(7, null));
      expect(shellMocks.queryCatalogAll).toHaveBeenCalledTimes(1);
    } finally {
      shell.destroy();
    }
  });

  it('re-fires when the catalog revision moves', async () => {
    const store = bind(7, null);
    const shell = createShell();
    try {
      syncShell(shell);
      expect(shellMocks.queryCatalogAll).toHaveBeenCalledTimes(1);
      store.observation.set(observation(8, null));
      await vi.waitFor(() => expect(shellMocks.queryCatalogAll).toHaveBeenCalledTimes(2));
    } finally {
      shell.destroy();
    }
  });

  it('converges the feed once the page lands', async () => {
    const store = bind(7, null);
    shellMocks.queryCatalogAll.mockImplementationOnce(async () => {
      const page = { revision: 7, total: 1, rows: [catalogMedia(1, 'key-1')] };
      store.observation.set({
        queue: {
          revision: 8,
          catalogRevision: 7,
          rows: [],
          currentId: null,
          upNext: [],
          positionSeconds: 0,
          settings: null
        },
        catalog: page,
        access: 'granted',
        scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
      });
      return page;
    });
    const shell = createShell();
    try {
      syncShell(shell);
      await vi.waitFor(() => {
        expect(shell.getSnapshot().libraryPanelProps.items.map((item) => item.id)).toEqual([
          'libzci-media-1'
        ]);
      });
      expect(shellMocks.queryCatalogAll).toHaveBeenCalledTimes(1);
    } finally {
      shell.destroy();
    }
  });

  it('skips without a queue snapshot and without a binding, and gates refires when read-only', async () => {
    bind(null, null);
    const shell = createShell();
    try {
      syncShell(shell);
      expect(shellMocks.queryCatalogAll).not.toHaveBeenCalled();
    } finally {
      shell.destroy();
    }
    closeFlaggedBinding('test');
    const unbound = createShell();
    try {
      syncShell(unbound);
      expect(shellMocks.queryCatalogAll).not.toHaveBeenCalled();
    } finally {
      unbound.destroy();
    }
    // The pre-sync emission fires once while the binding is live; the
    // read-only sync then gates every later refresh.
    const store = bind(7, null);
    const readonlyShell = createShell();
    try {
      syncShell(readonlyShell, true);
      await vi.waitFor(() => expect(shellMocks.queryCatalogAll).toHaveBeenCalledTimes(1));
      store.observation.set(observation(8, null));
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(shellMocks.queryCatalogAll).toHaveBeenCalledTimes(1);
    } finally {
      readonlyShell.destroy();
    }
  });

  it('warns and retries on the next revision after a failure', async () => {
    const { logWarning } = await import('$lib/services/logging');
    const store = bind(7, null);
    shellMocks.queryCatalogAll.mockRejectedValueOnce(new Error('owner unreachable'));
    const shell = createShell();
    try {
      syncShell(shell);
      await vi.waitFor(() => expect(shellMocks.queryCatalogAll).toHaveBeenCalledTimes(1));
      expect(logWarning).toHaveBeenCalledWith('library', 'Core catalog refresh failed', expect.anything());
      store.observation.set(observation(8, null));
      await vi.waitFor(() => expect(shellMocks.queryCatalogAll).toHaveBeenCalledTimes(2));
    } finally {
      shell.destroy();
    }
  });
});

describe('library scan state', () => {
  function scanObservation(scan: CoreScanObservation): CoreProfileObservation {
    return {
      queue: null,
      catalog: null,
      access: 'granted',
      scan
    } satisfies CoreProfileObservation;
  }

  function createShell() {
    return createWorkspaceShellController({ getQueueContextActions: () => [], getLibraryContextActions: () => [] });
  }

  function syncShell(
    shell: ReturnType<typeof createWorkspaceShellController>,
    readOnly = false
  ): void {
    shell.sync({
      innerWidth: 1600,
      queueItems: [],
      libraryItems: [],
      favoriteItems: [],
      collectionsReady: true,
      queueSelectionIds: [],
      librarySelectionIds: [],
      librarySelectionAnchorId: null,
      favoriteSelectionIds: [],
      favoriteSelectionAnchorId: null,
      favoritePlayingId: null,
      playingTrackId: null,
      shuffleEnabled: false,
      repeatMode: 'off',
      keepEmptyWorkspacePanelsOpen: false,
      readOnly
    });
  }

  it('exposes the live scan observation on the library panel props', () => {
    const scanning = { state: 'scanning' as const, root: 4, visited: 12, accepted: 9, ignored: 0, detail: '' };
    const store = { observation: writable(scanObservation(scanning)) };
    setFlaggedBinding({ store } as unknown as FlaggedBinding);
    const shell = createShell();
    try {
      syncShell(shell);
      expect(shell.getSnapshot().libraryPanelProps.scanState).toEqual(scanning);
      expect(shell.getSnapshot().queuePanelProps).not.toHaveProperty('scanState');
      store.observation.set(scanObservation({ state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }));
      expect(shell.getSnapshot().libraryPanelProps.scanState).toEqual({
        state: 'idle',
        root: null,
        visited: 0,
        accepted: 0,
        ignored: 0,
        detail: ''
      });
    } finally {
      shell.destroy();
    }
  });

  it('clears scan state on binding loss and hides it from read-only realms', () => {
    const store = {
      observation: writable(scanObservation({ state: 'scanning' as const, root: 4, visited: 3, accepted: 1, ignored: 0, detail: 'Music' }))
    };
    setFlaggedBinding({ store } as unknown as FlaggedBinding);
    const shell = createShell();
    try {
      syncShell(shell);
      expect(shell.getSnapshot().libraryPanelProps.scanState).toMatchObject({ state: 'scanning' });
      closeFlaggedBinding('test teardown');
      expect(shell.getSnapshot().libraryPanelProps.scanState).toBeNull();
      setFlaggedBinding({ store } as unknown as FlaggedBinding);
      syncShell(shell, true);
      expect(shell.getSnapshot().libraryPanelProps.scanState).toBeNull();
    } finally {
      shell.destroy();
    }
  });

  it('offers cancel only while the noted scan is the live one', () => {
    const store = {
      observation: writable(scanObservation({ state: 'scanning' as const, root: 4, visited: 3, accepted: 1, ignored: 0, detail: 'Music' }))
    };
    setFlaggedBinding({ store } as unknown as FlaggedBinding);
    const shell = createShell();
    try {
      syncShell(shell);
      expect(shell.getSnapshot().libraryPanelProps.scanCancellable).toBe(false);
      shell.noteScanToken('scan-1', 4);
      expect(shell.getSnapshot().libraryPanelProps.scanCancellable).toBe(true);
      store.observation.set(scanObservation({ state: 'scanning' as const, root: 9, visited: 1, accepted: 0, ignored: 0, detail: 'Other' }));
      expect(shell.getSnapshot().libraryPanelProps.scanCancellable).toBe(false);
      store.observation.set(scanObservation({ state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }));
      shell.noteScanToken('scan-2', 4);
      expect(shell.getSnapshot().libraryPanelProps.scanCancellable).toBe(false);
    } finally {
      shell.destroy();
    }
  });

  it('cancels the noted scan and drops the token', async () => {
    const store = {
      observation: writable(scanObservation({ state: 'scanning' as const, root: 4, visited: 3, accepted: 1, ignored: 0, detail: '' }))
    };
    setFlaggedBinding({ store } as unknown as FlaggedBinding);
    const shell = createShell();
    try {
      syncShell(shell);
      shell.noteScanToken('scan-1', 4);
      shell.cancelScan();
      expect(shellMocks.cancelScan).toHaveBeenCalledWith('scan-1');
      await Promise.resolve();
      expect(shell.getSnapshot().libraryPanelProps.scanCancellable).toBe(false);
    } finally {
      shell.destroy();
    }
  });

  it('ignores cancel without a live scan and ignores foreign tokens', () => {
    const store = {
      observation: writable(scanObservation({ state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }))
    };
    setFlaggedBinding({ store } as unknown as FlaggedBinding);
    const shell = createShell();
    try {
      syncShell(shell);
      shell.cancelScan();
      expect(shellMocks.cancelScan).not.toHaveBeenCalled();
      shell.noteScanToken('', 0);
      shell.noteScanToken('scan-9', 9);
      syncShell(shell, true);
      shell.cancelScan();
      expect(shellMocks.cancelScan).not.toHaveBeenCalled();
    } finally {
      shell.destroy();
    }
  });
});
