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
import type { TrackItem, WorkspaceTabFocusMode } from '$lib/types';

afterEach(() => {
  workspacePanelState.reset();
  closeFlaggedBinding('test teardown');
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
