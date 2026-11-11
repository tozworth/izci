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
    readOnly = false
  ): void {
    shell.sync({
      innerWidth: 1600, queueItems: [], libraryItems: [], favoriteItems, collectionsReady: true,
      queueSelectionIds: [], librarySelectionIds: [], librarySelectionAnchorId: null,
      favoriteSelectionIds: [], favoriteSelectionAnchorId: null, favoritePlayingId: null,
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
