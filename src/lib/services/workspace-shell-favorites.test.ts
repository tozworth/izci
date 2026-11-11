import { afterEach, describe, expect, it } from 'vitest';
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

describe('Flag-gated core favorites panel feed', () => {
  function catalogRow(mediaId: number, favorite: boolean, inLibrary = true): CatalogSnapshotRow {
    return {
      mediaId,
      title: `track-${mediaId}.mp3`,
      artist: 'Artist',
      album: 'Album',
      kind: 'audio',
      inLibrary,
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
    favoriteItems: TrackItem[],
    readOnly = false,
    favoriteSelectionIds: string[] = [],
    favoriteSelectionAnchorId: string | null = null
  ): void {
    shell.sync({
      innerWidth: 1600, queueItems: [], libraryItems: [], favoriteItems, collectionsReady: true,
      queueSelectionIds: [], librarySelectionIds: [], librarySelectionAnchorId: null,
      favoriteSelectionIds, favoriteSelectionAnchorId, favoritePlayingId: null,
      playingTrackId: null, shuffleEnabled: false, repeatMode: 'off', keepEmptyWorkspacePanelsOpen: false,
      readOnly
    });
  }

  function createShell() {
    return createWorkspaceShellController({ getQueueContextActions: () => [], getLibraryContextActions: () => [] });
  }

  it('shows legacy favorites while the flag is off', () => {
    expect(getFlaggedBinding()).toBeNull();
    const shell = createShell();
    try {
      syncShell(shell, [legacyTrack('fav-1')]);
      expect(shell.getSnapshot().libraryPanelProps.favoriteItems!.map((item) => item.id)).toEqual(['fav-1']);
    } finally {
      shell.destroy();
    }
  });

  it('shows only favorited core rows once a live binding publishes', () => {
    const store = bind([catalogRow(1, true), catalogRow(2, false), catalogRow(3, true, false)]);
    const shell = createShell();
    try {
      syncShell(shell, [legacyTrack('fav-1')]);
      expect(shell.getSnapshot().libraryPanelProps.favoriteItems!.map((item) => [item.id, item.name])).toEqual([
        ['libzci-media-1', 'track-1.mp3']
      ]);
      // Live core updates flow without another sync.
      store.observation.set(observation([catalogRow(2, true)]));
      expect(shell.getSnapshot().libraryPanelProps.favoriteItems!.map((item) => item.id)).toEqual(['libzci-media-2']);
    } finally {
      shell.destroy();
    }
  });

  it('keeps empty core favorites empty instead of falling back to legacy', () => {
    bind([catalogRow(1, true)]);
    const shell = createShell();
    try {
      syncShell(shell, [legacyTrack('fav-1')]);
      expect(shell.getSnapshot().libraryPanelProps.favoriteItems).toHaveLength(1);
      setFlaggedBinding({
        store: { observation: writable(observation([])) }
      } as unknown as FlaggedBinding);
      expect(shell.getSnapshot().libraryPanelProps.favoriteItems).toEqual([]);
    } finally {
      shell.destroy();
    }
  });

  it('keeps the remote feed for read-only (multiplayer client) panels', () => {
    bind([catalogRow(1, true)]);
    const shell = createShell();
    try {
      syncShell(shell, [legacyTrack('fav-1')], true);
      expect(shell.getSnapshot().libraryPanelProps.favoriteItems!.map((item) => item.id)).toEqual(['fav-1']);
    } finally {
      shell.destroy();
    }
  });

  it('falls back to legacy when the binding closes', () => {
    bind([catalogRow(1, true)]);
    const shell = createShell();
    try {
      syncShell(shell, [legacyTrack('fav-1')]);
      expect(shell.getSnapshot().libraryPanelProps.favoriteItems!.map((item) => item.id)).toEqual(['libzci-media-1']);
      closeFlaggedBinding('test');
      expect(shell.getSnapshot().libraryPanelProps.favoriteItems!.map((item) => item.id)).toEqual(['fav-1']);
    } finally {
      shell.destroy();
    }
  });
});

describe('Flag-gated core favorites selection', () => {
  function catalogRow(mediaId: number, favorite = true): CatalogSnapshotRow {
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
    options: { favoriteItems?: TrackItem[]; favoriteSelectionIds?: string[]; readOnly?: boolean } = {}
  ): void {
    shell.sync({
      innerWidth: 1600, queueItems: [], libraryItems: [], favoriteItems: options.favoriteItems ?? [], collectionsReady: true,
      queueSelectionIds: [], librarySelectionIds: [], librarySelectionAnchorId: null,
      favoriteSelectionIds: options.favoriteSelectionIds ?? [], favoriteSelectionAnchorId: null, favoritePlayingId: null,
      playingTrackId: null, shuffleEnabled: false, repeatMode: 'off', keepEmptyWorkspacePanelsOpen: false,
      readOnly: options.readOnly
    });
  }

  function createShell() {
    return createWorkspaceShellController({ getQueueContextActions: () => [], getLibraryContextActions: () => [] });
  }

  function props(shell: ReturnType<typeof createWorkspaceShellController>) {
    return shell.getSnapshot().libraryPanelProps;
  }

  it('selects core favorites with anchor without touching legacy stores', () => {
    bind([catalogRow(1), catalogRow(2)]);
    const shell = createShell();
    try {
      syncShell(shell, { favoriteItems: [legacyTrack('fav-1')] });
      shell.selectFavoriteTrack('libzci-media-2');
      expect(props(shell).favoriteSelectedIds).toEqual(['libzci-media-2']);
      expect(props(shell).favoriteSelectionAnchorId).toBe('libzci-media-2');
      shell.selectFavoriteTrack('libzci-media-1', { toggle: true });
      expect(props(shell).favoriteSelectedIds).toEqual(['libzci-media-1', 'libzci-media-2']);
      shell.selectFavoriteTrack('libzci-media-2', { toggle: true });
      expect(props(shell).favoriteSelectedIds).toEqual(['libzci-media-1']);
    } finally {
      shell.destroy();
    }
  });

  it('ranges, sets and selects all over core favorites', () => {
    bind([catalogRow(1), catalogRow(2), catalogRow(3)]);
    const shell = createShell();
    try {
      syncShell(shell);
      shell.selectFavoriteTrack('libzci-media-1');
      shell.selectFavoriteTrack('libzci-media-3', { range: true });
      expect(props(shell).favoriteSelectedIds).toEqual(['libzci-media-1', 'libzci-media-2', 'libzci-media-3']);
      shell.setFavoriteSelection({ ids: ['libzci-media-3', 'missing'], anchorId: null, focusId: null });
      expect(props(shell).favoriteSelectedIds).toEqual(['libzci-media-3']);
      shell.selectAllFavoriteTracks();
      expect(props(shell).favoriteSelectedIds).toEqual(['libzci-media-1', 'libzci-media-2', 'libzci-media-3']);
    } finally {
      shell.destroy();
    }
  });

  it('stays inert for read-only panels and without a binding', () => {
    bind([catalogRow(1)]);
    const shell = createShell();
    try {
      syncShell(shell, { favoriteItems: [legacyTrack('fav-1')], readOnly: true });
      shell.selectFavoriteTrack('libzci-media-1');
      shell.setFavoriteSelection({ ids: ['libzci-media-1'], anchorId: null, focusId: null });
      shell.selectAllFavoriteTracks();
      expect(props(shell).favoriteSelectedIds).toEqual([]);
      closeFlaggedBinding('test');
      shell.selectFavoriteTrack('libzci-media-1');
      expect(props(shell).favoriteSelectedIds).toEqual([]);
    } finally {
      shell.destroy();
    }
  });

  it('falls back to legacy favorites selection when the binding closes', () => {
    bind([catalogRow(1)]);
    const shell = createShell();
    try {
      syncShell(shell, { favoriteItems: [legacyTrack('fav-1')], favoriteSelectionIds: ['fav-1'] });
      expect(props(shell).favoriteSelectedIds).toEqual([]);
      shell.selectFavoriteTrack('libzci-media-1');
      expect(props(shell).favoriteSelectedIds).toEqual(['libzci-media-1']);
      closeFlaggedBinding('test');
      expect(props(shell).favoriteSelectedIds).toEqual(['fav-1']);
    } finally {
      shell.destroy();
    }
  });
});
