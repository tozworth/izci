import { afterEach, describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';
import { createWorkspaceShellController } from './workspace-shell';
import { workspacePanelState } from '$lib/stores/workspace-panel-state';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from '$lib/services/libzci/flagged-binding';
import type { CoreProfileObservation } from '$lib/services/libzci/profile-observation';
import type { CatalogSnapshotRow } from '$lib/services/libzci/catalog-snapshot';
import type { TrackItem } from '$lib/types';

afterEach(() => {
  workspacePanelState.reset();
  closeFlaggedBinding('test teardown');
});

describe('Flag-gated core library panel feed', () => {
  function catalogRow(
    mediaId: number,
    title: string,
    displayPath: string,
    kind: CatalogSnapshotRow['kind'] = 'audio',
    inLibrary = true
  ): CatalogSnapshotRow {
    return {
      mediaId,
      title,
      artist: 'Artist',
      album: 'Album',
      kind,
      inLibrary,
      favorite: false,
      rating: undefined,
      playCount: 0,
      durationSeconds: null,
      displayPath,
      sourceKey: `key-${mediaId}`,
      sourceKind: 'browser_handle',
      locator: `fs:key-${mediaId}`,
      restorable: true
    };
  }

  function observation(rows: CatalogSnapshotRow[] | null): CoreProfileObservation {
    return {
      queue: null,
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
  }

  function legacyTrack(id: string): TrackItem {
    return { id, name: `${id}.mp3`, extension: 'mp3', kind: 'stream', size: 100, lastModified: 1 };
  }

  function bind(rows: CatalogSnapshotRow[] | null) {
    const store = { observation: writable(observation(rows)) };
    setFlaggedBinding({ store } as unknown as FlaggedBinding);
    return store;
  }

  function syncShell(
    shell: ReturnType<typeof createWorkspaceShellController>,
    libraryItems: TrackItem[],
    readOnly = false
  ): void {
    shell.sync({
      innerWidth: 1600, queueItems: [], libraryItems, favoriteItems: [], collectionsReady: true,
      queueSelectionIds: [], librarySelectionIds: [], librarySelectionAnchorId: null,
      favoriteSelectionIds: [], favoriteSelectionAnchorId: null, favoritePlayingId: null,
      playingTrackId: null, shuffleEnabled: false, repeatMode: 'off', keepEmptyWorkspacePanelsOpen: false,
      readOnly
    });
  }

  function createShell() {
    return createWorkspaceShellController({ getQueueContextActions: () => [], getLibraryContextActions: () => [] });
  }

  it('shows legacy library items while the flag is off', () => {
    expect(getFlaggedBinding()).toBeNull();
    const shell = createShell();
    try {
      syncShell(shell, [legacyTrack('legacy-1')]);
      expect(shell.getSnapshot().libraryPanelProps.items.map((item) => item.id)).toEqual(['legacy-1']);
    } finally {
      shell.destroy();
    }
  });

  it('shows core rows once a live binding publishes', () => {
    const store = bind([catalogRow(1, 'One', '/music/one.mp3'), catalogRow(2, 'Two', '/music/two.ogg')]);
    const shell = createShell();
    try {
      syncShell(shell, [legacyTrack('legacy-1')]);
      expect(shell.getSnapshot().libraryPanelProps.items.map((item) => [item.id, item.name])).toEqual([
        ['libzci-media-1', 'One'],
        ['libzci-media-2', 'Two']
      ]);
      // Live core updates flow without another sync.
      store.observation.set(observation([catalogRow(1, 'One', '/music/one.mp3')]));
      expect(shell.getSnapshot().libraryPanelProps.items.map((item) => item.id)).toEqual(['libzci-media-1']);
    } finally {
      shell.destroy();
    }
  });

  it('filters out non-library catalog rows', () => {
    bind([catalogRow(1, 'One', '/music/one.mp3', 'audio', true), catalogRow(2, 'Plain', 'plain.ogg', 'audio', false)]);
    const shell = createShell();
    try {
      syncShell(shell, [legacyTrack('legacy-1')]);
      expect(shell.getSnapshot().libraryPanelProps.items.map((item) => item.id)).toEqual(['libzci-media-1']);
    } finally {
      shell.destroy();
    }
  });

  it('keeps an empty core library empty instead of falling back to legacy', () => {
    bind([catalogRow(1, 'One', '/music/one.mp3')]);
    const shell = createShell();
    try {
      syncShell(shell, [legacyTrack('legacy-1')]);
      expect(shell.getSnapshot().libraryPanelProps.items).toHaveLength(1);
      setFlaggedBinding({
        store: { observation: writable(observation([])) }
      } as unknown as FlaggedBinding);
      expect(shell.getSnapshot().libraryPanelProps.items).toEqual([]);
    } finally {
      shell.destroy();
    }
  });

  it('keeps the remote feed for read-only (multiplayer client) panels', () => {
    bind([catalogRow(1, 'One', '/music/one.mp3')]);
    const shell = createShell();
    try {
      syncShell(shell, [legacyTrack('legacy-1')], true);
      expect(shell.getSnapshot().libraryPanelProps.items.map((item) => item.id)).toEqual(['legacy-1']);
    } finally {
      shell.destroy();
    }
  });

  it('falls back to legacy when the binding closes', () => {
    bind([catalogRow(1, 'One', '/music/one.mp3')]);
    const shell = createShell();
    try {
      syncShell(shell, [legacyTrack('legacy-1')]);
      expect(shell.getSnapshot().libraryPanelProps.items.map((item) => item.id)).toEqual(['libzci-media-1']);
      closeFlaggedBinding('test');
      expect(shell.getSnapshot().libraryPanelProps.items.map((item) => item.id)).toEqual(['legacy-1']);
    } finally {
      shell.destroy();
    }
  });
});

describe('Flag-gated core library selection', () => {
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

  function observation(rows: CatalogSnapshotRow[] | null): CoreProfileObservation {
    return {
      queue: null,
      catalog: rows === null
        ? null
        : { revision: 11, total: rows.length, rows },
      access: 'granted',
      scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
    };
  }

  function legacyTrack(id: string): TrackItem {
    return { id, name: `${id}.mp3`, extension: 'mp3', kind: 'stream', size: 100, lastModified: 1 };
  }

  function bind(rows: CatalogSnapshotRow[] | null) {
    const store = { observation: writable(observation(rows)) };
    setFlaggedBinding({ store } as unknown as FlaggedBinding);
    return store;
  }

  function syncShell(
    shell: ReturnType<typeof createWorkspaceShellController>,
    options: { libraryItems?: TrackItem[]; librarySelectionIds?: string[]; readOnly?: boolean } = {}
  ): void {
    shell.sync({
      innerWidth: 1600, queueItems: [], libraryItems: options.libraryItems ?? [], favoriteItems: [], collectionsReady: true,
      queueSelectionIds: [], librarySelectionIds: options.librarySelectionIds ?? [], librarySelectionAnchorId: null,
      favoriteSelectionIds: [], favoriteSelectionAnchorId: null, favoritePlayingId: null,
      playingTrackId: null, shuffleEnabled: false, repeatMode: 'off', keepEmptyWorkspacePanelsOpen: false,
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

  it('selects core rows with anchor without touching legacy stores', () => {
    bind([catalogRow(1), catalogRow(2)]);
    const { shell, selection } = createShell();
    try {
      syncShell(shell, { libraryItems: [legacyTrack('legacy-1')] });
      shell.selectTrack('library', 'libzci-media-2');
      expect(shell.getSnapshot().libraryPanelProps.selectedIds).toEqual(['libzci-media-2']);
      expect(shell.getSnapshot().libraryPanelProps.selectionAnchorId).toBe('libzci-media-2');
      expect(selection.select).not.toHaveBeenCalled();
    } finally {
      shell.destroy();
    }
  });

  it('toggles, ranges and bulk-selects over core rows', () => {
    bind([catalogRow(1), catalogRow(2), catalogRow(3)]);
    const { shell, selection } = createShell();
    try {
      syncShell(shell);
      shell.selectTrack('library', 'libzci-media-1');
      shell.selectTrack('library', 'libzci-media-3', { toggle: true });
      expect(shell.getSnapshot().libraryPanelProps.selectedIds).toEqual(['libzci-media-1', 'libzci-media-3']);
      shell.setCollectionSelection('library', { ids: ['libzci-media-3', 'missing', 'libzci-media-2'], anchorId: null, focusId: null });
      expect(shell.getSnapshot().libraryPanelProps.selectedIds).toEqual(['libzci-media-2', 'libzci-media-3']);
      shell.selectAllTracks('library');
      expect(shell.getSnapshot().libraryPanelProps.selectedIds).toEqual(['libzci-media-1', 'libzci-media-2', 'libzci-media-3']);
      expect(selection.select).not.toHaveBeenCalled();
      expect(selection.set).not.toHaveBeenCalled();
      expect(selection.selectAll).not.toHaveBeenCalled();
    } finally {
      shell.destroy();
    }
  });

  it('clears the core library selection when queue takes over', () => {
    bind([catalogRow(1)]);
    const { shell, selection } = createShell();
    try {
      syncShell(shell);
      shell.selectTrack('library', 'libzci-media-1');
      expect(shell.getSnapshot().libraryPanelProps.selectedIds).toEqual(['libzci-media-1']);
      shell.selectTrack('queue', 'legacy-q');
      expect(selection.select).toHaveBeenCalledWith('queue', 'legacy-q', {});
      expect(shell.getSnapshot().libraryPanelProps.selectedIds).toEqual([]);
    } finally {
      shell.destroy();
    }
  });

  it('keeps the legacy path for read-only (multiplayer client) panels', () => {
    bind([catalogRow(1)]);
    const { shell, selection } = createShell();
    try {
      syncShell(shell, { libraryItems: [legacyTrack('legacy-1')], readOnly: true });
      shell.selectTrack('library', 'libzci-media-1');
      expect(selection.select).toHaveBeenCalledWith('library', 'libzci-media-1', {});
      expect(shell.getSnapshot().libraryPanelProps.selectedIds).toEqual([]);
    } finally {
      shell.destroy();
    }
  });

  it('falls back to legacy selection when the binding closes', () => {
    bind([catalogRow(1)]);
    const { shell } = createShell();
    try {
      syncShell(shell, { libraryItems: [legacyTrack('legacy-1')], librarySelectionIds: ['legacy-1'] });
      expect(shell.getSnapshot().libraryPanelProps.selectedIds).toEqual([]);
      shell.selectTrack('library', 'libzci-media-1');
      expect(shell.getSnapshot().libraryPanelProps.selectedIds).toEqual(['libzci-media-1']);
      closeFlaggedBinding('test');
      expect(shell.getSnapshot().libraryPanelProps.selectedIds).toEqual(['legacy-1']);
    } finally {
      shell.destroy();
    }
  });
});
