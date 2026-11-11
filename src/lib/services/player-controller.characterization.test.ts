import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import type { ModulePatternSnapshot, PlaybackSnapshot, TrackItem, TrackMetadata } from '$lib/types';

const harness = vi.hoisted(() => {
  interface PendingLoad {
    instance: MockBackend;
    track: TrackItem;
    resolve: () => void;
    reject: (error: Error) => void;
  }

  const instances: MockBackend[] = [];
  const pendingLoads: PendingLoad[] = [];
  class MockBackend {
    role: 'stream' | 'module' | 'video';
    snapshotCallback: ((partial: Partial<PlaybackSnapshot>) => void) | undefined;
    metadataCallback: ((metadata: TrackMetadata) => void) | undefined;
    endedCallback: (() => void) | undefined;
    patternCallback: ((partial: Partial<ModulePatternSnapshot> | null) => void) | undefined;
    load = vi.fn((track: TrackItem) => new Promise<void>((resolve, reject) => {
      pendingLoads.push({ instance: this, track, resolve, reject });
    }));
    destroy = vi.fn();
    stop = vi.fn();
    unload = vi.fn();
    play = vi.fn();
    pause = vi.fn();
    seek = vi.fn();
    setPlaybackRate = vi.fn();
    setTransitionGain = vi.fn();
    setVolume = vi.fn();
    setReplayGain = vi.fn();
    setChannelMutes = vi.fn();
    setFallbackVolume = vi.fn();
    applySettings = vi.fn(() => Promise.resolve());
    stepSubsong = vi.fn(() => null);
    togglePictureInPicture = vi.fn(() => Promise.resolve(false));
    element: HTMLVideoElement | null = null;
    pictureInPictureSupported = false;
    pictureInPictureActive = false;

    constructor(...callbacks: unknown[]) {
      this.role = (['stream', 'module', 'video'] as const)[instances.length % 3];
      if (this.role === 'video') this.element = {} as HTMLVideoElement;
      this.snapshotCallback = callbacks[0] as ((partial: Partial<PlaybackSnapshot>) => void);
      this.metadataCallback = callbacks[1] as ((metadata: TrackMetadata) => void);
      if (this.role === 'module') {
        this.patternCallback = callbacks[2] as ((partial: Partial<ModulePatternSnapshot> | null) => void);
      }
      this.endedCallback = callbacks.at(-1) as (() => void);
      instances.push(this);
    }

    emitSnapshot(partial: Partial<PlaybackSnapshot>): void {
      this.snapshotCallback?.(partial);
    }
  }

  const playbackSettings = {
    playbackRate: 1,
    trueSpeed: false,
    logarithmicVolume: false,
    replayGainMode: 'off',
    replayGainPreampDb: 0,
    gaplessPlayback: true
  };

  return {
    MockBackend,
    instances,
    pendingLoads,
    audioBus: {
      resume: vi.fn(() => Promise.resolve()),
      setOutputGain: vi.fn(),
      setRafEffectBypass: vi.fn(),
      destroy: vi.fn()
    },
    mediaSession: {
      activateTransportAnchor: vi.fn(),
      deactivateTransportAnchor: vi.fn(),
      playTransportAnchor: vi.fn(),
      pauseTransportAnchor: vi.fn()
    },
    playbackStore: {
      getSnapshot: () => playbackSettings,
      subscribe: (listener: (value: typeof playbackSettings) => void) => {
        listener(playbackSettings);
        return vi.fn();
      }
    },
    metadataStore: {
      getSnapshot: () => ({ inferFromFilename: false }),
      subscribe: (listener: (value: { inferFromFilename: boolean }) => void) => {
        listener({ inferFromFilename: false });
        return vi.fn();
      }
    },
    moduleSettings: { repeatCount: 3 },
    moduleStore: {
      getSnapshot: () => harness.moduleSettings,
      subscribe: (listener: (value: Record<string, never>) => void) => {
        listener({});
        return vi.fn();
      }
    },
    volumeStore: {
      getSnapshot: () => 0.8,
      set: vi.fn()
    }
  };
});

vi.mock('$lib/services/libzci/stream-player', () => ({ LibzciStreamPlayerService: harness.MockBackend }));
vi.mock('$lib/services/libzci/module-player', () => ({ LibzciModulePlayerService: harness.MockBackend }));
vi.mock('$lib/services/video-player', () => ({ VideoPlayerService: harness.MockBackend }));
vi.mock('$lib/services/audio-bus', () => ({ audioBusService: harness.audioBus }));
vi.mock('$lib/services/media-session', () => ({ mediaSessionService: harness.mediaSession }));
vi.mock('$lib/services/stream-artwork', () => ({ loadTrackMetadata: vi.fn(() => Promise.resolve(null)) }));
vi.mock('$lib/stores/playback-settings', () => ({ playbackSettings: harness.playbackStore }));
vi.mock('$lib/stores/metadata-settings', () => ({ metadataSettings: harness.metadataStore }));
vi.mock('$lib/stores/module-playback-settings', () => ({ modulePlaybackSettings: harness.moduleStore }));
vi.mock('$lib/stores/player-volume', () => ({
  DEFAULT_PLAYER_VOLUME: 0.85,
  playerVolume: harness.volumeStore
}));
vi.mock('$lib/services/volume', () => ({ sliderVolumeToGain: (value: number) => value }));
vi.mock('$lib/services/logging', () => ({
  logDebug: vi.fn(),
  logError: vi.fn(),
  logInfo: vi.fn(),
  logWarning: vi.fn()
}));
vi.mock('$lib/utils/files', async (importOriginal) => ({
  ...await importOriginal<typeof import('$lib/utils/files')>(),
  mergeInferredArtistTitle: (metadata: TrackMetadata) => metadata
}));

import { playerController } from './player-controller';
import { patternChannelMemory } from '$lib/stores/pattern-channel-memory';

function track(id: string): TrackItem {
  return {
    id,
    name: `${id}.mp3`,
    extension: 'mp3',
    kind: 'stream',
    size: 1,
    lastModified: 1,
    metadata: { embeddedMetadataLoaded: true }
  };
}

type BackendRole = 'stream' | 'module' | 'hively' | 'video';
type ServiceRole = 'stream' | 'module' | 'video';

function serviceRoleFor(backend: BackendRole): ServiceRole {
  // Hively (AHX/HVL) now shares the libzci module service; there is no second
  // Hively transport.
  if (backend === 'hively') return 'module';
  return backend;
}

function backendTrack(id: string, backend: BackendRole): TrackItem {
  const facts = {
    stream: { name: `${id}.mp3`, extension: 'mp3', kind: 'stream' as const },
    module: { name: `${id}.mod`, extension: 'mod', kind: 'module' as const },
    hively: { name: `${id}.ahx`, extension: 'ahx', kind: 'module' as const },
    video: { name: `${id}.mp4`, extension: 'mp4', kind: 'video' as const }
  }[backend];
  return {
    id,
    ...facts,
    size: 1,
    lastModified: 1,
    metadata: { embeddedMetadataLoaded: true }
  };
}

async function flushUntilPending(id: string): Promise<void> {
  for (let pass = 0; pass < 10; pass += 1) {
    if (harness.pendingLoads.some((pending) => pending.track.id === id)) return;
    await Promise.resolve();
  }
  throw new Error(`Backend load for ${id} was not started`);
}

function resolvePending(id: string) {
  const index = harness.pendingLoads.findIndex((pending) => pending.track.id === id);
  if (index < 0) throw new Error(`No pending backend load for ${id}`);
  const [pending] = harness.pendingLoads.splice(index, 1);
  pending.resolve();
  return pending;
}

async function loadInitial(
  id = 'origin',
  backend: BackendRole = 'stream'
): Promise<ReturnType<typeof resolvePending>> {
  const loading = playerController.load(backendTrack(id, backend), { autoPlay: true });
  await flushUntilPending(id);
  const pending = resolvePending(id);
  await loading;
  return pending;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', {
    setTimeout: (callback: TimerHandler, delay?: number) => globalThis.setTimeout(callback, delay),
    clearTimeout: (timer: number) => globalThis.clearTimeout(timer),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    localStorage: { getItem: () => null, setItem: vi.fn() }
  });
  patternChannelMemory.reset();
  harness.pendingLoads.length = 0;
  harness.playbackStore.getSnapshot().replayGainMode = 'off';
  harness.playbackStore.getSnapshot().replayGainPreampDb = 0;
  vi.clearAllMocks();
  playerController.unload();
});

afterEach(() => {
  playerController.unload();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(() => {
  playerController.destroy();
});

describe('player controller supersession characterization', () => {
  it('keeps the active video element for PiP when a prepared video is selected', async () => {
    const initial = await loadInitial('first-video', 'video');
    initial.instance.pictureInPictureActive = true;
    const elements: Array<HTMLVideoElement | null> = [];
    const unsubscribe = playerController.mediaElements.subscribe(({ video }) => elements.push(video));
    const preparing = playerController.prepareNext(backendTrack('second-video', 'video'));
    await flushUntilPending('second-video');
    resolvePending('second-video');
    await preparing;
    expect(playerController.commitPrepared('second-video')).toBe(false);

    initial.instance.unload.mockClear();
    const loading = playerController.load(backendTrack('second-video', 'video'), { autoPlay: true });
    await flushUntilPending('second-video');
    const replacement = resolvePending('second-video');
    await loading;
    expect(replacement.instance).toBe(initial.instance);
    expect(initial.instance.unload).not.toHaveBeenCalled();
    expect(elements.every((element) => element === initial.instance.element)).toBe(true);
    unsubscribe();
  });
  it.each(['module', 'hively'] as const)('restores remembered %s controls before playback, including prepared tracks', async (backend) => {
    const loaded = await loadInitial('remembered', backend);
    const song = { channels: ['', '', '', ''], instruments: [], samples: [], orders: [], patterns: [], numSubsongs: 1 };
    loaded.instance.patternCallback?.({ song });
    playerController.patternChannels.toggleSolo('remembered', 1);
    playerController.patternChannels.toggleMute('remembered', 3);
    playerController.patternChannels.toggleRemember('remembered');
    loaded.instance.play.mockClear();
    loaded.instance.setChannelMutes.mockClear();

    const reopenedTrack = { ...backendTrack('copy', backend), name: backendTrack('remembered', backend).name };
    const loading = playerController.load(reopenedTrack, { autoPlay: true });
    await flushUntilPending('copy');
    const reopened = resolvePending('copy');
    reopened.instance.metadataCallback?.({ channels: 4 });
    await loading;
    expect(reopened.instance.setChannelMutes).toHaveBeenLastCalledWith([true, false, true, true]);
    expect(reopened.instance.setChannelMutes.mock.invocationCallOrder[0])
      .toBeLessThan(reopened.instance.play.mock.invocationCallOrder[0]);

    const preparing = playerController.prepareNext({ ...reopenedTrack, id: 'prepared-copy' });
    await flushUntilPending('prepared-copy');
    const prepared = resolvePending('prepared-copy');
    prepared.instance.metadataCallback?.({ channels: 4 });
    await preparing;
    expect(prepared.instance.setChannelMutes).not.toHaveBeenCalled();
    playerController.commitPrepared('prepared-copy');
    expect(prepared.instance.setChannelMutes).toHaveBeenLastCalledWith([true, false, true, true]);
    expect(prepared.instance.setChannelMutes.mock.invocationCallOrder[0])
      .toBeLessThan(prepared.instance.play.mock.invocationCallOrder[0]);
    expect(get(playerController.patternChannels.state).remembered).toBe(true);
  });

  it('applies live module settings to newly created bundles, including prepared ones', async () => {
    const preparing = playerController.prepareNext(backendTrack('settings-prepared', 'module'));
    await flushUntilPending('settings-prepared');
    const prepared = resolvePending('settings-prepared');
    await preparing;
    expect(prepared.instance.applySettings).toHaveBeenCalledTimes(1);
    expect(prepared.instance.applySettings).toHaveBeenCalledWith(harness.moduleSettings);
  });

  it.each(['stream', 'module', 'hively', 'video'] as const)('signals %s starts, same-track restarts and seamless switches, but not ordinary seeks', async (backend) => {
    const initialSequence = get(playerController.playbackStarts);
    const loaded = await loadInitial('repeating', backend);
    expect(get(playerController.playbackStarts)).toBe(initialSequence + 1);
    playerController.seek(0);
    loaded.instance.emitSnapshot({ state: 'playing', currentTime: 0 });
    expect(get(playerController.playbackStarts)).toBe(initialSequence + 1);
    for (let index = 0; index < 3; index += 1) playerController.restart();
    expect(get(playerController.playbackStarts)).toBe(initialSequence + 4);
    expect(get(playerController.snapshot).state).toBe('playing');
    expect(loaded.instance.seek).toHaveBeenCalledTimes(4);
    const preparing = playerController.prepareNext(backendTrack('seamless', backend));
    await flushUntilPending('seamless');
    resolvePending('seamless');
    await preparing;
    expect(get(playerController.playbackStarts)).toBe(initialSequence + 4);
    expect(playerController.commitPrepared('seamless')).toBe(true);
    expect(get(playerController.playbackStarts)).toBe(initialSequence + 5);
  });

  it.each(['module', 'hively'] as const)('routes %s channel controls to the active tracker only', async (backend) => {
    const loaded = await loadInitial('tracker', backend);
    const song = { channels: ['', '', '', ''], instruments: [], samples: [], orders: [], patterns: [], numSubsongs: 1 };
    loaded.instance.patternCallback?.({ song });
    playerController.patternChannels.toggleSolo('tracker', 1);
    expect(loaded.instance.setChannelMutes).toHaveBeenLastCalledWith([true, false, true, true]);
    const preparing = playerController.prepareNext(backendTrack('next', backend));
    await flushUntilPending('next');
    const next = resolvePending('next');
    next.instance.patternCallback?.({ song });
    await preparing;
    expect(get(playerController.patternChannels.state).trackId).toBe('tracker');
    expect(next.instance.setChannelMutes).not.toHaveBeenCalled();
    playerController.commitPrepared('next');
    expect(get(playerController.patternChannels.state).channels).toEqual([]);
    next.instance.patternCallback?.({ song });
    playerController.patternChannels.toggleMute('tracker', 0);
    expect(next.instance.setChannelMutes).toHaveBeenLastCalledWith([false, false, false, false]);
    playerController.patternChannels.toggleMute('next', 2);
    expect(next.instance.setChannelMutes).toHaveBeenLastCalledWith([false, false, true, false]);
  });

  it('commits only C when crossfade preparation A then B then C resolves out of order', async () => {
    await loadInitial();
    const transitions = [] as Array<Promise<void>>;

    for (const id of ['a', 'b', 'c']) {
      transitions.push(playerController.transitionTo(track(id), 'crossfade', 1));
      await flushUntilPending(id);
    }

    const staleB = resolvePending('b');
    const staleA = resolvePending('a');
    const currentC = resolvePending('c');
    await Promise.all(transitions);

    expect(get(playerController.currentTrack)?.id).toBe('c');
    expect(currentC.instance.play).toHaveBeenCalledOnce();
    expect(staleA.instance.play).not.toHaveBeenCalled();
    expect(staleB.instance.play).not.toHaveBeenCalled();

    const snapshotBeforeStaleEvent = get(playerController.snapshot);
    staleA.instance.emitSnapshot({ state: 'ended', currentTime: 999 });
    expect(get(playerController.snapshot)).toEqual(snapshotBeforeStaleEvent);
  });

  it('lets only the newest fadeout timer start a replacement backend load', async () => {
    await loadInitial();
    const transitions = ['a', 'b', 'c'].map((id) =>
      playerController.transitionTo(track(id), 'fadeout', 1)
    );

    await vi.advanceTimersByTimeAsync(1_000);
    await flushUntilPending('c');
    expect(harness.pendingLoads.map(({ track: pendingTrack }) => pendingTrack.id)).toEqual(['c']);

    resolvePending('c');
    await Promise.all(transitions);
    expect(get(playerController.currentTrack)?.id).toBe('c');
  });

  it('keeps C authoritative when same-backend A, B, and C loads finish C, A, B', async () => {
    const loads: Array<Promise<void>> = [];
    for (const id of ['a', 'b', 'c']) {
      loads.push(playerController.load(track(id), { autoPlay: true }));
      await flushUntilPending(id);
    }

    resolvePending('c');
    resolvePending('a');
    resolvePending('b');
    await Promise.all(loads);

    expect(get(playerController.currentTrack)?.id).toBe('c');
    expect(get(playerController.snapshot)).toMatchObject({ state: 'playing', backend: 'stream' });
  });

  const backendSwitches = (['stream', 'module', 'hively', 'video'] as const).flatMap(
    (from) => (['stream', 'module', 'hively', 'video'] as const).map((to) => [from, to] as const)
  );

  it.each(backendSwitches)(
    'commits a prepared crossfade from %s to %s through the intended backend',
    async (from, to) => {
      await loadInitial(`from-${from}`, from);
      const target = backendTrack(`to-${to}`, to);
      const transition = playerController.transitionTo(target, 'crossfade', 0.25);
      await flushUntilPending(target.id);
      const incoming = resolvePending(target.id);
      await transition;

      expect(incoming.instance.role).toBe(serviceRoleFor(to));
      expect(incoming.instance.play).toHaveBeenCalledOnce();
      expect(get(playerController.currentTrack)?.id).toBe(target.id);
    }
  );

  it('keeps the active backend when prepared crossfade loading fails', async () => {
    await loadInitial('origin');
    const transition = playerController.transitionTo(track('failed'), 'crossfade', 1);
    await flushUntilPending('failed');
    const failed = harness.pendingLoads.splice(
      harness.pendingLoads.findIndex((pending) => pending.track.id === 'failed'),
      1
    )[0];
    failed.reject(new Error('fixture load failed'));
    await transition;

    expect(get(playerController.currentTrack)?.id).toBe('origin');
    expect(failed.instance.play).not.toHaveBeenCalled();
  });

  it('switches without a transition and invalidates preparation on unload', async () => {
    await loadInitial('origin');
    const immediate = backendTrack('immediate-module', 'module');
    const switching = playerController.transitionTo(immediate, 'none', 10);
    await flushUntilPending(immediate.id);
    resolvePending(immediate.id);
    await switching;
    expect(get(playerController.currentTrack)?.id).toBe(immediate.id);

    const stale = backendTrack('stale-video', 'video');
    const preparing = playerController.transitionTo(stale, 'crossfade', 1);
    await flushUntilPending(stale.id);
    const stalePending = harness.pendingLoads.find((pending) => pending.track.id === stale.id)!;
    playerController.unload();
    stalePending.resolve();
    harness.pendingLoads.splice(harness.pendingLoads.indexOf(stalePending), 1);
    await preparing;
    expect(get(playerController.currentTrack)).toBeNull();
    expect(stalePending.instance.play).not.toHaveBeenCalled();
    expect(stalePending.instance.unload).toHaveBeenCalled();
  });

  it('routes pause and seek during a live crossfade and tears down the outgoing bundle', async () => {
    const outgoing = await loadInitial('outgoing-stream');
    const incomingTrack = backendTrack('incoming-module', 'module');
    const transition = playerController.transitionTo(incomingTrack, 'crossfade', 1);
    await flushUntilPending(incomingTrack.id);
    const incoming = resolvePending(incomingTrack.id);
    await transition;

    playerController.pause();
    expect(outgoing.instance.pause).toHaveBeenCalled();
    expect(incoming.instance.pause).toHaveBeenCalled();
    playerController.seek(42);
    expect(incoming.instance.seek).toHaveBeenCalledWith(42);
    expect(outgoing.instance.destroy).toHaveBeenCalled();
  });


  it('routes play, pause, and seek to the active backend during load and preparation', async () => {
    const loading = playerController.load(backendTrack('loading-module', 'module'), { autoPlay: false });
    await flushUntilPending('loading-module');
    const loadingBackend = harness.pendingLoads.find(
      (pending) => pending.track.id === 'loading-module'
    )!;
    playerController.play();
    playerController.pause();
    playerController.seek(12);
    expect(loadingBackend.instance.play).toHaveBeenCalled();
    expect(loadingBackend.instance.pause).toHaveBeenCalled();
    expect(loadingBackend.instance.seek).toHaveBeenCalledWith(12);
    resolvePending('loading-module');
    await loading;

    const transition = playerController.transitionTo(backendTrack('preparing-video', 'video'), 'crossfade', 1);
    await flushUntilPending('preparing-video');
    playerController.play();
    playerController.pause();
    playerController.seek(24);
    expect(loadingBackend.instance.play).toHaveBeenCalledTimes(2);
    expect(loadingBackend.instance.pause).toHaveBeenCalledTimes(2);
    expect(loadingBackend.instance.seek).toHaveBeenLastCalledWith(24);
    resolvePending('preparing-video');
    await transition;
  });

  it('preserves stream ReplayGain/master volume and video Auto Amp bypass decisions', async () => {
    harness.playbackStore.getSnapshot().replayGainMode = 'track';
    harness.playbackStore.getSnapshot().replayGainPreampDb = -2;
    harness.playbackStore.getSnapshot().replayGainPreampDb = -2;
    const replayGain = { trackGainDb: -6, trackPeak: 0.9 };
    const streamTrack = {
      ...backendTrack('gain-stream', 'stream'),
      metadata: { embeddedMetadataLoaded: true, replayGain }
    };
    const loading = playerController.load(streamTrack, { autoPlay: true });
    await flushUntilPending(streamTrack.id);
    const stream = resolvePending(streamTrack.id);
    await loading;
    playerController.setVolume(0.5);
    expect(stream.instance.setVolume).toHaveBeenLastCalledWith(0.5, false, replayGain, 'track', -2);
    expect(harness.audioBus.setOutputGain).toHaveBeenLastCalledWith(0.5);
    playerController.toggleMute();
    expect(harness.audioBus.setOutputGain).toHaveBeenLastCalledWith(0);

    const videoTrack = backendTrack('auto-amp-video', 'video');
    const videoLoad = playerController.load(videoTrack, { autoPlay: true });
    await flushUntilPending(videoTrack.id);
    resolvePending(videoTrack.id);
    await videoLoad;
    expect(harness.audioBus.setRafEffectBypass).toHaveBeenLastCalledWith('auto-amp', true);
  });

  it('forwards the ReplayGain console mode to module bundles', async () => {
    harness.playbackStore.getSnapshot().replayGainMode = 'album';
    harness.playbackStore.getSnapshot().replayGainPreampDb = 3;
    const moduleTrack = backendTrack('gain-module', 'module');
    const loading = playerController.load(moduleTrack, { autoPlay: true });
    await flushUntilPending(moduleTrack.id);
    const module = resolvePending(moduleTrack.id);
    await loading;
    // Load-time adoption carries the live console mode into the engine.
    expect(module.instance.setReplayGain).toHaveBeenLastCalledWith('album', 3);
    // Later console edits forward to the live module link.
    harness.playbackStore.getSnapshot().replayGainMode = 'track';
    playerController.setVolume(0.5);
    expect(module.instance.setReplayGain).toHaveBeenLastCalledWith('track', 3);
  });

  it('publishes the active video element while its load is still pending', async () => {
    const videoTrack = backendTrack('stage-video', 'video');
    const loading = playerController.load(videoTrack, { autoPlay: true });
    await flushUntilPending(videoTrack.id);
    const pending = harness.pendingLoads.find(({ track }) => track.id === videoTrack.id)!;

    expect(get(playerController.mediaElements)).toEqual({
      video: pending.instance.element
    });

    resolvePending(videoTrack.id);
    await loading;
  });

  it('refuses images without interrupting an active stream or module', async () => {
    for (const kind of ['stream', 'module'] as const) {
      const song = backendTrack(`playing-${kind}`, kind);
      const loading = playerController.load(song, { autoPlay: true });
      await flushUntilPending(song.id);
      resolvePending(song.id);
      await loading;
      const before = get(playerController.snapshot);
      const photo: TrackItem = { id: 'photo', name: 'photo.webp', extension: 'webp', kind: 'image', size: 1, lastModified: 1 };
      await expect(playerController.load(photo, { autoPlay: true })).rejects.toThrow('Images belong to the image viewer.');
      await expect(playerController.transitionTo(photo, 'fadeout', 1)).rejects.toThrow('Images belong to the image viewer.');
      expect(await playerController.prepareNext(photo)).toBe(false);
      expect(get(playerController.currentTrack)?.id).toBe(song.id);
      expect(get(playerController.snapshot)).toEqual(before);
    }
  });
});
