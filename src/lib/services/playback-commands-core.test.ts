import { beforeEach, describe, expect, it, vi } from 'vitest';

const coreMocks = vi.hoisted(() => ({
  player: {
    resumeAudio: vi.fn(() => Promise.resolve()),
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(),
    reportError: vi.fn(),
    currentTrack: undefined as unknown
  },
  flaggedStore: null as unknown,
  previousFlagged: vi.fn(async () => undefined),
  nextFlagged: vi.fn(async () => undefined),
  playFlagged: vi.fn(async () => undefined),
  appendFlagged: vi.fn(async (_sources: unknown[]): Promise<CoreProfileOutcome[]> => []),
  clearFlaggedQueue: vi.fn(async (_order: unknown[]) => []),
  addFlaggedFiles: vi.fn(async (_files: File[]) => ({
    duplicate: false,
    revision: 9,
    media: [] as number[],
    bookmark: null,
    root: null,
    scan: null
  })),
  viewImage: vi.fn(async (_item: unknown, _items?: unknown) => undefined),
  queueAdd: vi.fn(() => []),
  queueReplace: vi.fn(() => ({ removedItems: [], addedItems: [] as unknown[] })),
  activateLibrary: vi.fn((_id: string) => false)
}));

vi.mock('$lib/services/player-controller', () => ({
  playerController: coreMocks.player
}));

vi.mock('$lib/services/libzci/flagged-binding', () => ({
  getFlaggedProfileStore: () => coreMocks.flaggedStore
}));

vi.mock('$lib/services/libzci/flagged-queue', () => ({
  previousFlaggedTrack: coreMocks.previousFlagged,
  nextFlaggedTrack: coreMocks.nextFlagged,
  playFlaggedOccurrence: coreMocks.playFlagged,
  appendFlaggedSources: coreMocks.appendFlagged,
  clearFlaggedQueueAll: coreMocks.clearFlaggedQueue
}));

vi.mock('$lib/services/libzci/flagged-catalog-add', () => ({
  addFlaggedFiles: coreMocks.addFlaggedFiles
}));

vi.mock('$lib/services/libzci/library-panel-actions', () => ({
  tryCoreLibraryActivate: coreMocks.activateLibrary
}));

vi.mock('$lib/stores/queue', () => ({
  queueStore: {
    ensureLoaded: vi.fn(),
    resolveTrackEnd: vi.fn(),
    resolveStepTrack: vi.fn(),
    resolveStartTrack: vi.fn(),
    add: coreMocks.queueAdd,
    findEquivalent: vi.fn(),
    ready: vi.fn(() => Promise.resolve()),
    replaceAll: coreMocks.queueReplace
  }
}));

vi.mock('$lib/stores/up-next', () => ({
  upNext: { peek: vi.fn(() => null), removeFirstById: vi.fn(), removeByIdentity: vi.fn() }
}));

vi.mock('$lib/services/logging', () => ({
  logDebug: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn()
}));

vi.mock('$lib/services/file-verification', () => ({
  prepareImportedFiles: vi.fn(async (files: File[]) => files)
}));

vi.mock('./image-session', () => ({
  imageSession: { open: coreMocks.viewImage }
}));

import { writable } from 'svelte/store';
import type { CoreProfileOutcome } from './libzci/owner-client';
import { createPlaybackCommandsController } from './playback-commands';

function coreTrack(id: string) {
  return { id, name: `${id}.mp3`, extension: 'mp3', kind: 'stream', size: 1, lastModified: 1 } as never;
}

function commands(legacy: unknown = null, overrides: Record<string, unknown> = {}) {
  return createPlaybackCommandsController({
    getPlayingTrack: () => legacy as never,
    getSelectedQueueTrack: () => null,
    getPlaybackState: () => 'paused' as never,
    getPlaybackCurrentTime: () => 0,
    getPlaybackDuration: () => 60,
    shouldRestartCurrentTrackOnPrevious: () => false,
    getTransitionMode: () => 'none' as never,
    getGaplessPlaybackEnabled: () => false,
    getFadeDurationSeconds: () => 0,
    getManualTrackChangeFadePercent: () => 0,
    getShuffleEnabled: () => false,
    getRepeatMode: () => 'off' as never,
    getTrackById: () => null,
    selectTrack: vi.fn(),
    setActiveWorkspaceTab: vi.fn(),
    cleanupRemovedItems: vi.fn(),
    ...overrides
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  delete (coreMocks.player as Record<string, unknown>).currentTrack;
  coreMocks.flaggedStore = null;
});

describe('core-driven transport actions', () => {
  it('pauses core-driven transport with no legacy playing track', () => {
    (coreMocks.player as Record<string, unknown>).currentTrack = writable(coreTrack('libzci-occurrence-7'));
    commands().pause();
    expect(coreMocks.player.pause).toHaveBeenCalledTimes(1);
  });

  it('resumes paused core-driven transport via play', async () => {
    (coreMocks.player as Record<string, unknown>).currentTrack = writable(coreTrack('libzci-occurrence-7'));
    await commands().play();
    expect(coreMocks.player.play).toHaveBeenCalledTimes(1);
  });

  it('stops and seeks core-driven transport with no legacy playing track', () => {
    (coreMocks.player as Record<string, unknown>).currentTrack = writable(coreTrack('libzci-occurrence-7'));
    const controller = commands();
    controller.stop();
    expect(coreMocks.player.pause).toHaveBeenCalledTimes(1);
    expect(coreMocks.player.seek).toHaveBeenCalledWith(0);
    controller.seek(12.5);
    expect(coreMocks.player.seek).toHaveBeenCalledWith(12.5);
  });

  it('ignores pause/stop/seek with neither legacy nor core-driven transport', () => {
    const controller = commands();
    controller.pause();
    controller.stop();
    controller.seek(5);
    expect(coreMocks.player.pause).not.toHaveBeenCalled();
    expect(coreMocks.player.seek).not.toHaveBeenCalled();
  });

  it('routes Previous to core with live position when core-driven', async () => {
    (coreMocks.player as Record<string, unknown>).currentTrack = writable(coreTrack('libzci-occurrence-7'));
    coreMocks.flaggedStore = {};
    const controller = commands();
    await controller.stepTrack(-1);
    expect(coreMocks.previousFlagged).toHaveBeenCalledTimes(1);
    expect(coreMocks.previousFlagged).toHaveBeenCalledWith(0);
    expect(coreMocks.nextFlagged).not.toHaveBeenCalled();
  });

  it('routes Next to core when core-driven', async () => {
    (coreMocks.player as Record<string, unknown>).currentTrack = writable(coreTrack('libzci-occurrence-7'));
    coreMocks.flaggedStore = {};
    const controller = commands();
    await controller.stepTrack(1);
    expect(coreMocks.nextFlagged).toHaveBeenCalledTimes(1);
    expect(coreMocks.previousFlagged).not.toHaveBeenCalled();
  });

  it('prefers core-driven transport over stale legacy playing state', async () => {
    // Legacy still thinks something is playing, but the transport switched
    // to core-driven content (e.g. after executor materialization): step and
    // pause must follow the transport, not the stale legacy queue.
    const staleLegacy = coreTrack('legacy-stale');
    (coreMocks.player as Record<string, unknown>).currentTrack = writable(coreTrack('libzci-occurrence-7'));
    coreMocks.flaggedStore = {};
    const controller = commands(staleLegacy);
    await controller.stepTrack(-1);
    expect(coreMocks.previousFlagged).toHaveBeenCalledTimes(1);
    controller.pause();
    expect(coreMocks.player.pause).toHaveBeenCalledTimes(1);
  });

  it('activates core occurrences from the main queue panel through the flagged queue', async () => {
    coreMocks.flaggedStore = {};
    const controller = commands();
    await controller.activateQueueTrack('libzci-occurrence-3');
    expect(coreMocks.playFlagged).toHaveBeenCalledTimes(1);
    expect(coreMocks.playFlagged).toHaveBeenCalledWith(3);
  });

  it('leaves legacy activation untouched without the flag', async () => {
    coreMocks.flaggedStore = null;
    const controller = commands();
    // Unknown to the legacy queue (getTrackById returns null in this
    // harness): silent, like any other unresolvable activation.
    await controller.activateQueueTrack('libzci-occurrence-3');
    expect(coreMocks.playFlagged).not.toHaveBeenCalled();
    await controller.activateQueueTrack('legacy-1');
    expect(coreMocks.playFlagged).not.toHaveBeenCalled();
  });

  it('routes core library activation through the catalog helper, skipping legacy lookup', async () => {
    coreMocks.activateLibrary.mockReturnValue(true);
    const controller = commands();
    await controller.activateLibraryTrack('libzci-media-7');
    expect(coreMocks.activateLibrary).toHaveBeenCalledWith('libzci-media-7');
  });

  it('reports core activation failures visibly instead of throwing', async () => {
    coreMocks.flaggedStore = {};
    coreMocks.playFlagged.mockRejectedValueOnce(new Error('owner unreachable'));
    const controller = commands();
    await expect(controller.activateQueueTrack('libzci-occurrence-3')).resolves.toBeUndefined();
    expect(coreMocks.playFlagged).toHaveBeenCalledTimes(1);
    expect(coreMocks.player.reportError).toHaveBeenCalledTimes(1);
  });
});

describe('core-driven launch imports', () => {
  function audioFile(name: string): File {
    return new File(['audio'], name, { type: 'audio/mpeg' });
  }

  function queueRow(occurrenceId: number) {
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

  function catalogRow(mediaId: number, sourceKey: string, kind = 'audio') {
    return {
      mediaId,
      title: `track-${mediaId}.mp3`,
      artist: 'Artist',
      album: 'Album',
      kind,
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

  function bindLive(queueRows: never[] | ReturnType<typeof queueRow>[], catalogRows: ReturnType<typeof catalogRow>[]) {
    const store = {
      observation: writable({
        queue: {
          revision: 7,
          catalogRevision: 3,
          rows: queueRows,
          currentId: null,
          upNext: [],
          positionSeconds: 0,
          settings: null
        },
        catalog: { revision: 11, total: catalogRows.length, rows: catalogRows },
        access: 'granted',
        scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
      })
    };
    coreMocks.flaggedStore = store;
    return store;
  }

  it('imports launched files through the catalog and plays the first appended occurrence', async () => {
    const store = bindLive([], []);
    coreMocks.addFlaggedFiles.mockImplementationOnce(async () => {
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
        catalog: { revision: 12, total: 1, rows: [catalogRow(7, 'req/0')] },
        access: 'granted',
        scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
      });
      return { duplicate: false, revision: 12, media: [7], bookmark: null, root: null, scan: null };
    });
    coreMocks.appendFlagged.mockImplementationOnce(async () => [
      { duplicate: false, appended: [31], revision: 13, load: null, stop: false }
    ]);
    const setActiveWorkspaceTab = vi.fn();
    const controller = commands(null, { setActiveWorkspaceTab });
    await controller.importLaunchedFiles([audioFile('Song.mp3')], 'add');
    expect(coreMocks.addFlaggedFiles).toHaveBeenCalledTimes(1);
    expect(coreMocks.addFlaggedFiles.mock.calls[0]?.[0].map((file: File) => file.name)).toEqual(['Song.mp3']);
    expect(coreMocks.appendFlagged).toHaveBeenCalledWith([
      { key: 'req/0', kind: 'browser_handle', locator: 'fs:req/0', display_path: 'track-7.mp3' }
    ]);
    expect(coreMocks.playFlagged).toHaveBeenCalledWith(31);
    expect(setActiveWorkspaceTab).toHaveBeenCalledWith('queue');
    expect(coreMocks.queueAdd).not.toHaveBeenCalled();
    expect(coreMocks.clearFlaggedQueue).not.toHaveBeenCalled();
  });

  it('clears the live core queue first for replace launches', async () => {
    bindLive([queueRow(10), queueRow(11)], [catalogRow(7, 'req/0')]);
    coreMocks.addFlaggedFiles.mockImplementationOnce(async () => ({
      duplicate: false,
      revision: 12,
      media: [7],
      bookmark: null,
      root: null,
      scan: null
    }));
    coreMocks.appendFlagged.mockImplementationOnce(async () => [
      { duplicate: false, appended: [31], revision: 13, load: null, stop: false }
    ]);
    const controller = commands();
    await controller.importLaunchedFiles([audioFile('Song.mp3')], 'replace');
    expect(coreMocks.clearFlaggedQueue).toHaveBeenCalledWith([10, 11]);
    expect(coreMocks.clearFlaggedQueue.mock.invocationCallOrder[0]).toBeLessThan(
      coreMocks.appendFlagged.mock.invocationCallOrder[0]!
    );
    expect(coreMocks.playFlagged).toHaveBeenCalledWith(31);
    expect(coreMocks.queueReplace).not.toHaveBeenCalled();
  });

  it('opens image-only launches in the viewer without posting anything', async () => {
    bindLive([], []);
    const setActiveWorkspaceTab = vi.fn();
    const controller = commands(null, { setActiveWorkspaceTab });
    await controller.importLaunchedFiles([new File(['image'], 'Photo.png', { type: 'image/png' })], 'replace');
    expect(coreMocks.viewImage).toHaveBeenCalledTimes(1);
    expect(coreMocks.viewImage.mock.calls[0]?.[0]).toMatchObject({ kind: 'image', name: 'Photo.png' });
    expect(setActiveWorkspaceTab).toHaveBeenCalledWith('media');
    expect(coreMocks.addFlaggedFiles).not.toHaveBeenCalled();
    expect(coreMocks.appendFlagged).not.toHaveBeenCalled();
    expect(coreMocks.playFlagged).not.toHaveBeenCalled();
  });

  it('reports launch probe failures visibly instead of throwing', async () => {
    bindLive([], []);
    coreMocks.addFlaggedFiles.mockRejectedValueOnce(new Error('probe failed'));
    const controller = commands();
    await expect(controller.importLaunchedFiles([audioFile('Song.mp3')], 'add')).resolves.toBeUndefined();
    expect(coreMocks.player.reportError).toHaveBeenCalledWith('probe failed');
    expect(coreMocks.appendFlagged).not.toHaveBeenCalled();
    expect(coreMocks.playFlagged).not.toHaveBeenCalled();
  });
});
