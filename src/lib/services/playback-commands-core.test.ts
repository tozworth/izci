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
  playFlaggedOccurrence: coreMocks.playFlagged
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
    add: vi.fn(),
    findEquivalent: vi.fn(),
    ready: vi.fn(() => Promise.resolve()),
    replaceAll: vi.fn()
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
  imageSession: { open: vi.fn(async () => undefined) }
}));

import { writable } from 'svelte/store';
import { createPlaybackCommandsController } from './playback-commands';

function coreTrack(id: string) {
  return { id, name: `${id}.mp3`, extension: 'mp3', kind: 'stream', size: 1, lastModified: 1 } as never;
}

function commands(legacy: unknown = null) {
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
    cleanupRemovedItems: vi.fn()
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
