import { describe, expect, it, vi, afterEach, type Mock } from 'vitest';
import { get, readable, writable } from 'svelte/store';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from '$lib/services/libzci/flagged-binding';
import { CoreSourceRegistry, type QueueLoadLike } from '$lib/services/libzci/source-registry';
import type { CoreOwnerClient } from '$lib/services/libzci/owner-client';
import type { CoreProfileObservation } from '$lib/services/libzci/profile-observation';
import type { QueueSnapshotRow } from '$lib/services/libzci/queue-snapshot';
import type { TrackItem } from '$lib/types';
import { startCoreTransportPlayback } from './core-transport-playback';
import {
  defaultCoreTransitionPolicy,
  resolveCoreTransitionPolicy
} from './core-transport-playback';

const SETTLE_MS = 60;

function row(occurrenceId: number, isCurrent: boolean, displayPath = `track-${occurrenceId}.mp3`): QueueSnapshotRow {
  return {
    occurrenceId,
    title: displayPath,
    displayPath,
    restorable: false,
    source: null,
    subsong: null,
    isCurrent
  };
}

function observation(current: number | null, count: number, position = 0): CoreProfileObservation {
  const rows: QueueSnapshotRow[] = [];
  for (let id = 1; id <= count; id += 1) rows.push(row(id, id === current));
  return {
    queue: {
      revision: 7,
      catalogRevision: 3,
      rows,
      currentId: current,
      upNext: [],
      positionSeconds: position,
      settings: null
    },
    catalog: null,
    access: 'granted',
    scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
  };
}

function loadFor(occurrence: number, key: string, name: string, position = 0): QueueLoadLike {
  return {
    occurrence,
    source: { key, kind: 'ephemeral', locator: key, display_path: name },
    position_seconds: position,
    subsong: null,
    autoplay: true
  };
}

interface Harness {
  observation: ReturnType<typeof writable<CoreProfileObservation>>;
  registry: CoreSourceRegistry;
  restore: ReturnType<typeof vi.fn>;
  loadTrack: Mock<(track: TrackItem, options: { autoPlay: boolean; initialPosition: number }) => Promise<void>>;
  loads: { track: TrackItem; options: { autoPlay: boolean; initialPosition: number } }[];
  transportTrack: ReturnType<typeof writable<TrackItem | null>>;
  unload: () => void;
  seeks: number[];
  seekTransport: (seconds: number) => void;
  transportPosition: number | null;
  reports: string[];
  reportError: (message: string) => void;
  currentLoad: QueueLoadLike | null;
  failRestore: boolean;
}

function harness(): Harness {
  const h: Harness = {
    observation: writable(observation(null, 0)),
    registry: new CoreSourceRegistry(),
    restore: vi.fn(),
    loadTrack: vi.fn(async (track: TrackItem, options: { autoPlay: boolean; initialPosition: number }) => {
      h.loads.push({ track, options });
    }),
    loads: [],
    transportTrack: writable<TrackItem | null>(null),
    unload: vi.fn(() => undefined),
    seeks: [],
    seekTransport: (seconds: number) => {
      h.seeks.push(seconds);
    },
    transportPosition: 0,
    reports: [],
    reportError: (message: string) => {
      h.reports.push(message);
    },
    currentLoad: null,
    failRestore: false
  };
  h.restore.mockImplementation(async () => {
    if (h.failRestore) throw new Error('owner restore failed');
    return h.currentLoad;
  });
  const store = {
    client: { restore: h.restore } as unknown as CoreOwnerClient,
    registry: h.registry,
    access: readable('granted'),
    observation: { subscribe: h.observation.subscribe }
  };
  setFlaggedBinding({ store, close: () => undefined } as unknown as FlaggedBinding);
  return h;
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

function depsOf(h: Harness) {
  return {
    loadTrack: h.loadTrack,
    unloadTransport: h.unload,
    transportTrackOf: () => get(h.transportTrack),
    reportTransportError: h.reportError,
    seekTransport: h.seekTransport,
    transportPositionOf: () => h.transportPosition
  };
}

function queueWith(rows: QueueSnapshotRow[], current: number | null): CoreProfileObservation {
  const base = observation(current, rows.length);
  base.queue!.rows = rows;
  return base;
}

function coreTrack(occurrence: number): TrackItem {
  return { id: `libzci-occurrence-${occurrence}` } as TrackItem;
}

describe('core transport playback', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('no-ops while the flag is off and baselines without blasting on publish', async () => {
    const loadTrack = vi.fn(async () => undefined);
    const controller = startCoreTransportPlayback({ loadTrack });
    const h = harness();
    h.currentLoad = loadFor(1, 'req/0', 'one.mp3');
    h.registry.register('req/0', new File(['audio'], 'one.mp3'));
    h.observation.set(observation(1, 2));
    await settle();
    expect(loadTrack).not.toHaveBeenCalled();
    controller.stop();
  });

  it('executes explicit navigation with the same row count', async () => {
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3', 4);
    h.observation.set(observation(1, 2));
    const controller = startCoreTransportPlayback({ loadTrack: h.loadTrack });
    await settle();
    expect(h.loadTrack).not.toHaveBeenCalled();
    h.observation.set(observation(2, 2));
    await settle();
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    const { track, options } = h.loads[0]!;
    expect(track.id).toBe('libzci-occurrence-2');
    expect(track.file).toBe(file);
    expect(track.name).toBe('two.mp3');
    expect(options).toEqual({ autoPlay: true, initialPosition: 4 });
    controller.stop();
  });

  it('commits a prepared bundle instead of reloading at zero position', async () => {
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    const hasPreparedTrack = vi.fn((_id: string): boolean => false);
    const commitPrepared = vi.fn(() => false);
    const controller = startCoreTransportPlayback({ ...depsOf(h), hasPreparedTrack, commitPrepared });
    await settle();
    hasPreparedTrack.mockImplementation((id: string): boolean => id === 'libzci-occurrence-2');
    commitPrepared.mockImplementation(() => true);
    h.observation.set(observation(2, 2));
    await settle();
    expect(hasPreparedTrack).toHaveBeenCalledWith('libzci-occurrence-2');
    expect(commitPrepared).toHaveBeenCalledWith('libzci-occurrence-2', 0);
    expect(h.loadTrack).not.toHaveBeenCalled();
    controller.stop();
  });

  it('bypasses the prepared commit for restored positions', async () => {
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3', 4);
    h.observation.set(observation(1, 2));
    const hasPreparedTrack = vi.fn(() => true);
    const commitPrepared = vi.fn(() => true);
    const controller = startCoreTransportPlayback({ ...depsOf(h), hasPreparedTrack, commitPrepared });
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(hasPreparedTrack).not.toHaveBeenCalled();
    expect(commitPrepared).not.toHaveBeenCalled();
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    controller.stop();
  });

  it('falls back to the load path when the prepared commit fails', async () => {
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    const hasPreparedTrack = vi.fn(() => true);
    const commitPrepared = vi.fn(() => false);
    const controller = startCoreTransportPlayback({ ...depsOf(h), hasPreparedTrack, commitPrepared });
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(commitPrepared).toHaveBeenCalledWith('libzci-occurrence-2', 0);
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    controller.stop();
  });

  it('falls back to the load path when the prepared commit throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    const controller = startCoreTransportPlayback({
      ...depsOf(h),
      hasPreparedTrack: () => true,
      commitPrepared: () => {
        throw new Error('commit exploded');
      }
    });
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(warn).toHaveBeenCalled();
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    controller.stop();
  });

  it('stays silent on ingest-selects, removals, and clears', async () => {
    const h = harness();
    h.observation.set(observation(1, 1));
    const controller = startCoreTransportPlayback({ loadTrack: h.loadTrack });
    await settle();
    // Ingest auto-select: current changes with a membership change.
    h.observation.set(observation(2, 3));
    await settle();
    // Removal of the current occurrence: current changes, count shrinks.
    h.observation.set(observation(3, 2));
    await settle();
    // Queue clear: no current at all.
    h.observation.set(observation(null, 0));
    await settle();
    expect(h.loadTrack).not.toHaveBeenCalled();
    expect(h.restore).not.toHaveBeenCalled();
    controller.stop();
  });

  it('stays silent when the file is missing and retries on recheck', async () => {
    const h = harness();
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    const controller = startCoreTransportPlayback({ loadTrack: h.loadTrack });
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    // Restore ran but the registry has no file: access mapping, no transport touch.
    expect(h.restore).toHaveBeenCalled();
    expect(h.loadTrack).not.toHaveBeenCalled();
    // Shared files land later: the nudge materializes the baselined current.
    h.registry.register('req/1', new File(['audio'], 'two.mp3'));
    controller.recheck();
    await settle();
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    expect(h.loads[0]!.track.id).toBe('libzci-occurrence-2');
    // A settled current does not replay on further nudges.
    controller.recheck();
    await settle();
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    controller.stop();
  });

  it('reports owner restore failures without touching transport', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const h = harness();
    h.failRestore = true;
    h.observation.set(observation(1, 2));
    const controller = startCoreTransportPlayback(depsOf(h));
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(h.loadTrack).not.toHaveBeenCalled();
    expect(h.unload).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    expect(h.reports).toEqual([expect.stringContaining('Could not play occurrence #2')]);
    controller.stop();
  });

  it('reports transport load failures with occurrence context and stays', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    h.loadTrack.mockRejectedValueOnce(new Error('decode exploded'));
    const controller = startCoreTransportPlayback(depsOf(h));
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(h.unload).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    expect(h.reports).toEqual([expect.stringContaining('Could not play occurrence #2')]);
    expect(h.reports[0]).toContain('decode exploded');
    // A later navigation retries instead of staying stuck on the failure.
    h.currentLoad = loadFor(1, 'req/0', 'one.mp3');
    h.registry.register('req/0', new File(['audio'], 'one.mp3'));
    h.observation.set(observation(1, 2));
    await settle();
    expect(h.loadTrack).toHaveBeenCalledTimes(2);
    controller.stop();
  });

  it('times out hung loads instead of stalling the queue', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    h.loadTrack.mockImplementationOnce(() => new Promise(() => undefined));
    const controller = startCoreTransportPlayback({ ...depsOf(h), loadTimeoutMs: 20 });
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    await settle();
    expect(warn).toHaveBeenCalled();
    expect(h.reports).toEqual([expect.stringContaining('timed out')]);
    expect(h.reports[0]).toContain('#2');
    controller.stop();
  });

  it('superseded navigations end on the last selection', async () => {
    const h = harness();
    const file = new File(['audio'], 'three.mp3');
    h.registry.register('req/2', file);
    h.currentLoad = loadFor(3, 'req/2', 'three.mp3');
    h.observation.set(observation(1, 3));
    const controller = startCoreTransportPlayback({ loadTrack: h.loadTrack });
    await settle();
    h.observation.set(observation(2, 3));
    h.observation.set(observation(3, 3));
    await settle();
    await settle();
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    expect(h.loads[0]!.track.id).toBe('libzci-occurrence-3');
    controller.stop();
  });

  it('unloads when the executed occurrence is removed', async () => {
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    const controller = startCoreTransportPlayback(depsOf(h));
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    h.transportTrack.set(coreTrack(2));
    h.observation.set(queueWith([row(1, false, 'track-1.mp3')], null));
    await settle();
    expect(h.unload).toHaveBeenCalledTimes(1);
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    controller.stop();
  });

  it('stays silent when a non-playing occurrence is removed', async () => {
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    const controller = startCoreTransportPlayback(depsOf(h));
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    h.transportTrack.set(coreTrack(2));
    h.observation.set(queueWith([row(2, true, 'track-2.mp3')], 2));
    await settle();
    expect(h.unload).not.toHaveBeenCalled();
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    controller.stop();
  });

  it('stays silent when transport moved on before the removal', async () => {
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    const controller = startCoreTransportPlayback(depsOf(h));
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    h.transportTrack.set({ id: 'legacy-track-9' } as TrackItem);
    h.observation.set(queueWith([row(1, false, 'track-1.mp3')], null));
    await settle();
    expect(h.unload).not.toHaveBeenCalled();
    controller.stop();
  });

  it('drops in-flight loads for removed occurrences', async () => {
    const h = harness();
    h.registry.register('req/1', new File(['audio'], 'two.mp3'));
    h.observation.set(observation(1, 2));
    const controller = startCoreTransportPlayback(depsOf(h));
    await settle();
    let resolveRestore: (load: QueueLoadLike) => void = () => undefined;
    h.restore.mockImplementationOnce(
      () => new Promise<QueueLoadLike>((resolve) => { resolveRestore = resolve; })
    );
    h.observation.set(observation(2, 2));
    await settle();
    // Removal lands while the restore is still pending.
    h.observation.set(queueWith([row(1, false, 'track-1.mp3')], null));
    await settle();
    resolveRestore(loadFor(2, 'req/1', 'two.mp3'));
    await settle();
    await settle();
    expect(h.loadTrack).not.toHaveBeenCalled();
    controller.stop();
  });

  it('unloads on queue clear while core content plays', async () => {
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    const controller = startCoreTransportPlayback(depsOf(h));
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    h.transportTrack.set(coreTrack(2));
    h.observation.set(observation(null, 0));
    await settle();
    expect(h.unload).toHaveBeenCalledTimes(1);
    controller.stop();
  });

  it('seeks transport on core position resets for the executed occurrence', async () => {
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    const controller = startCoreTransportPlayback(depsOf(h));
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    h.transportTrack.set(coreTrack(2));
    // Checkpoint-sync echoes land near live transport and stay silent.
    h.transportPosition = 1.5;
    h.observation.set(observation(2, 2, 1.5));
    await settle();
    expect(h.seeks).toEqual([]);
    // Previous-restart / manual-checkpoint-to-zero resets do.
    h.observation.set(observation(2, 2, 0));
    await settle();
    expect(h.seeks).toEqual([0]);
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    expect(h.unload).not.toHaveBeenCalled();
    controller.stop();
  });

  it('ignores resets for other content, moved-on transport, and null current', async () => {
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    const controller = startCoreTransportPlayback(depsOf(h));
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    // Transport moved on to legacy content: core resets stay silent.
    h.transportTrack.set({ id: 'legacy-track-9' } as TrackItem);
    h.observation.set(observation(2, 2, 1.5));
    await settle();
    h.observation.set(observation(2, 2, 0));
    await settle();
    expect(h.seeks).toEqual([]);
    // Null current never seeks, even from a high watermark.
    h.transportTrack.set(coreTrack(2));
    h.observation.set(observation(null, 0));
    await settle();
    expect(h.seeks).toEqual([]);
    controller.stop();
  });
  it('seeks transport on manual forward checkpoints that move it', async () => {
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    const controller = startCoreTransportPlayback(depsOf(h));
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    h.transportTrack.set(coreTrack(2));
    h.transportPosition = 0.2;
    // Manual checkpoint away from zero drives the transport there.
    h.observation.set(observation(2, 2, 1.5));
    await settle();
    expect(h.seeks).toEqual([1.5]);
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    expect(h.unload).not.toHaveBeenCalled();
    controller.stop();
  });

  it('stays silent on checkpoint-sync echoes near live transport', async () => {
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    const controller = startCoreTransportPlayback(depsOf(h));
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    h.transportTrack.set(coreTrack(2));
    // Echo of live transport (1.2s vs 1.3s) stays silent.
    h.transportPosition = 1.3;
    h.observation.set(observation(2, 2, 1.2));
    await settle();
    expect(h.seeks).toEqual([]);
    // Tiny manual nudge within threshold stays transport-local.
    h.transportPosition = 0.5;
    h.observation.set(observation(2, 2, 0.5));
    await settle();
    h.observation.set(observation(2, 2, 0.8));
    await settle();
    expect(h.seeks).toEqual([]);
    controller.stop();
  });

  it('ignores forward jumps for other content and null transport position', async () => {
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    const controller = startCoreTransportPlayback(depsOf(h));
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    // Transport on legacy content: forward jumps stay silent.
    h.transportTrack.set({ id: 'legacy-track-9' } as TrackItem);
    h.transportPosition = 0.2;
    h.observation.set(observation(2, 2, 1.5));
    await settle();
    expect(h.seeks).toEqual([]);
    // Null transport position never seeks (forward from the 1.5 baseline).
    h.transportTrack.set(coreTrack(2));
    h.transportPosition = null;
    h.observation.set(observation(2, 2, 2.5));
    await settle();
    expect(h.seeks).toEqual([]);
    controller.stop();
  });
  it('does not retry failed loads on share-nudge', async () => {
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    h.loadTrack.mockRejectedValueOnce(new Error('decode exploded'));
    const controller = startCoreTransportPlayback(depsOf(h));
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    expect(h.reports).toHaveLength(1);
    // Share-nudge (files landing later) must not re-load a doomed file and
    // clear the visible error with a second loading.
    controller.recheck();
    await settle();
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    expect(h.reports).toHaveLength(1);
    controller.stop();
  });

  it('retries failed loads on explicit navigation away and back', async () => {    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const h = harness();
    const good = new File(['audio'], 'one.mp3');
    h.registry.register('req/0', good);
    h.currentLoad = loadFor(1, 'req/0', 'one.mp3');
    h.observation.set(observation(2, 2));
    const controller = startCoreTransportPlayback(depsOf(h));
    await settle();
    // Fail #1 first (load rejects), then succeed #2, then retry #1 explicitly.
    h.registry.register('req/1', new File(['audio'], 'two.mp3'));
    h.loadTrack.mockRejectedValueOnce(new Error('decode exploded'));
    h.observation.set(observation(1, 2));
    await settle();
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    expect(h.reports).toHaveLength(1);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(2, 2));
    await settle();
    expect(h.loadTrack).toHaveBeenCalledTimes(2);
    h.currentLoad = loadFor(1, 'req/0', 'one.mp3');
    h.loadTrack.mockRejectedValueOnce(new Error('decode exploded'));
    h.observation.set(observation(1, 2));
    await settle();
    expect(h.loadTrack).toHaveBeenCalledTimes(3);
    expect(h.reports).toHaveLength(2);
    controller.stop();
  });
});

describe('core transport transitions', () => {
  function transitionDeps(
    h: Harness,
    policy: { mode: 'none' | 'fadeout' | 'crossfade'; durationSeconds: number }
  ) {
    return {
      ...depsOf(h),
      transitionPolicyOf: () => policy,
      transitionToTransport: vi.fn(
        async (_track: TrackItem, _mode: 'fadeout' | 'crossfade', _durationSeconds: number): Promise<unknown> =>
          undefined
      ),
      fadeOutTransport: vi.fn((_durationSeconds: number): void => undefined),
      delayMs: vi.fn(async (_ms: number): Promise<void> => undefined),
      hasPreparedTrack: vi.fn((_id: string): boolean => false),
      commitPrepared: vi.fn((_id: string, _fadeSeconds?: number): boolean => false)
    };
  }

  function navigateToTwo(h: Harness): void {
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
  }

  it('resolves the manual-transition policy from settings', () => {
    expect(
      resolveCoreTransitionPolicy({
        transitionMode: 'crossfade',
        gaplessPlayback: true,
        fadeDurationSeconds: 5,
        manualTrackChangeFadePercent: 20
      })
    ).toEqual({ mode: 'crossfade', durationSeconds: 1 });
    // Crossfade without gapless degrades to fadeout, like the legacy path.
    expect(
      resolveCoreTransitionPolicy({
        transitionMode: 'crossfade',
        gaplessPlayback: false,
        fadeDurationSeconds: 5,
        manualTrackChangeFadePercent: 20
      })
    ).toEqual({ mode: 'fadeout', durationSeconds: 1 });
    expect(
      resolveCoreTransitionPolicy({
        transitionMode: 'fadeout',
        gaplessPlayback: false,
        fadeDurationSeconds: 4,
        manualTrackChangeFadePercent: 50
      })
    ).toEqual({ mode: 'fadeout', durationSeconds: 2 });
    expect(
      resolveCoreTransitionPolicy({
        transitionMode: 'none',
        gaplessPlayback: true,
        fadeDurationSeconds: 5,
        manualTrackChangeFadePercent: 100
      })
    ).toEqual({ mode: 'none', durationSeconds: 5 });
    expect(resolveCoreTransitionPolicy({ transitionMode: 'bogus', fadeDurationSeconds: 5, manualTrackChangeFadePercent: 50 }))
      .toEqual({ mode: 'none', durationSeconds: 2.5 });
    expect(resolveCoreTransitionPolicy({})).toEqual({ mode: 'none', durationSeconds: 0 });
    // Percent clamps into 0..100; non-finite inputs fall back to zero.
    expect(
      resolveCoreTransitionPolicy({ transitionMode: 'crossfade', fadeDurationSeconds: 4, manualTrackChangeFadePercent: 150 })
    ).toEqual({ mode: 'crossfade', durationSeconds: 4 });
    expect(
      resolveCoreTransitionPolicy({ transitionMode: 'crossfade', fadeDurationSeconds: 4, manualTrackChangeFadePercent: -10 })
    ).toEqual({ mode: 'crossfade', durationSeconds: 0 });
    expect(
      resolveCoreTransitionPolicy({ transitionMode: 'crossfade', fadeDurationSeconds: Number.NaN, manualTrackChangeFadePercent: Number.NaN })
    ).toEqual({ mode: 'crossfade', durationSeconds: 0 });
  });

  it('defaults to no transition under store defaults', () => {
    expect(defaultCoreTransitionPolicy()).toEqual({ mode: 'none', durationSeconds: 0 });
  });

  it('crossfades through the staged bundle with the manual duration', async () => {
    const h = harness();
    navigateToTwo(h);
    const deps = transitionDeps(h, { mode: 'crossfade', durationSeconds: 0.5 });
    deps.hasPreparedTrack.mockImplementation(() => true);
    deps.commitPrepared.mockImplementation(() => true);
    const controller = startCoreTransportPlayback(deps);
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(deps.commitPrepared).toHaveBeenCalledWith('libzci-occurrence-2', 0.5);
    expect(h.loadTrack).not.toHaveBeenCalled();
    expect(deps.transitionToTransport).not.toHaveBeenCalled();
    controller.stop();
  });

  it('delegates unstaged crossfades to the legacy transition', async () => {
    const h = harness();
    navigateToTwo(h);
    const deps = transitionDeps(h, { mode: 'crossfade', durationSeconds: 0.5 });
    deps.transitionToTransport.mockImplementation(async () => {
      h.transportTrack.set(coreTrack(2));
    });
    const controller = startCoreTransportPlayback(deps);
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(deps.transitionToTransport).toHaveBeenCalledTimes(1);
    const [track, mode, duration] = deps.transitionToTransport.mock.calls[0]!;
    expect(track.id).toBe('libzci-occurrence-2');
    expect(mode).toBe('crossfade');
    expect(duration).toBe(0.5);
    expect(h.loadTrack).not.toHaveBeenCalled();
    expect(deps.commitPrepared).not.toHaveBeenCalled();
    controller.stop();
  });

  it('drains before fadeout commits when outgoing content plays', async () => {
    const h = harness();
    navigateToTwo(h);
    h.transportTrack.set(coreTrack(1));
    const deps = transitionDeps(h, { mode: 'fadeout', durationSeconds: 0.5 });
    deps.hasPreparedTrack.mockImplementation(() => true);
    deps.commitPrepared.mockImplementation(() => true);
    const controller = startCoreTransportPlayback(deps);
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(deps.fadeOutTransport).toHaveBeenCalledWith(0.5);
    expect(deps.delayMs).toHaveBeenCalledWith(500);
    expect(deps.commitPrepared).toHaveBeenCalledWith('libzci-occurrence-2', 0);
    expect(h.loadTrack).not.toHaveBeenCalled();
    controller.stop();
  });

  it('skips the fadeout drain with no outgoing content', async () => {
    const h = harness();
    navigateToTwo(h);
    const deps = transitionDeps(h, { mode: 'fadeout', durationSeconds: 0.5 });
    deps.hasPreparedTrack.mockImplementation(() => true);
    deps.commitPrepared.mockImplementation(() => true);
    const controller = startCoreTransportPlayback(deps);
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(deps.fadeOutTransport).not.toHaveBeenCalled();
    expect(deps.delayMs).not.toHaveBeenCalled();
    expect(deps.commitPrepared).toHaveBeenCalledWith('libzci-occurrence-2', 0);
    controller.stop();
  });

  it('drops a superseded fadeout during the drain', async () => {
    const h = harness();
    h.registry.register('req/0', new File(['audio'], 'one.mp3'));
    h.registry.register('req/1', new File(['audio'], 'two.mp3'));
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3');
    h.observation.set(observation(1, 2));
    h.transportTrack.set(coreTrack(1));
    const releases: Array<() => void> = [];
    let drainOpen = true;
    const deps = transitionDeps(h, { mode: 'fadeout', durationSeconds: 0.5 });
    deps.hasPreparedTrack.mockImplementation(() => true);
    deps.commitPrepared.mockImplementation(() => true);
    deps.delayMs.mockImplementation(() => drainOpen
      ? new Promise<void>((resolve) => {
        releases.push(() => resolve());
      })
      : Promise.resolve());
    const controller = startCoreTransportPlayback(deps);
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(deps.fadeOutTransport).toHaveBeenCalledTimes(1);
    // Navigate back before the drain finishes: the first run drops once the
    // drain releases, and only the last selection commits.
    h.currentLoad = loadFor(1, 'req/0', 'one.mp3');
    h.observation.set(observation(1, 2));
    await settle();
    drainOpen = false;
    for (const release of releases) release();
    await settle();
    expect(deps.fadeOutTransport).toHaveBeenCalledTimes(2);
    const committed = deps.commitPrepared.mock.calls.map((call) => call[0]);
    expect(committed).toEqual(['libzci-occurrence-1']);
    expect(h.loadTrack).not.toHaveBeenCalled();
    controller.stop();
  });

  it('loads plainly after a silent transition no-op', async () => {
    const h = harness();
    navigateToTwo(h);
    h.transportTrack.set(coreTrack(1));
    const deps = transitionDeps(h, { mode: 'crossfade', durationSeconds: 0.5 });
    const controller = startCoreTransportPlayback(deps);
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    // transitionTo resolved without holding the occurrence (e.g. an
    // undecodable prepare): the plain load path runs so transport converges
    // instead of keeping stale content past the navigation.
    expect(deps.transitionToTransport).toHaveBeenCalledTimes(1);
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    expect(h.reports).toHaveLength(0);
    controller.stop();
  });

  it('reports loudly when the fallback load fails after a silent no-op', async () => {
    const h = harness();
    navigateToTwo(h);
    h.transportTrack.set(coreTrack(1));
    const deps = transitionDeps(h, { mode: 'crossfade', durationSeconds: 0.5 });
    h.loadTrack.mockRejectedValueOnce(new Error('decode exploded'));
    const controller = startCoreTransportPlayback(deps);
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(deps.transitionToTransport).toHaveBeenCalledTimes(1);
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    expect(h.reports).toHaveLength(1);
    controller.recheck();
    await settle();
    expect(deps.transitionToTransport).toHaveBeenCalledTimes(1);
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    expect(h.reports).toHaveLength(1);
    controller.stop();
  });

  it('reports transition failures and stays without retrying nudges', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const h = harness();
    navigateToTwo(h);
    const deps = transitionDeps(h, { mode: 'crossfade', durationSeconds: 0.5 });
    deps.transitionToTransport.mockRejectedValueOnce(new Error('transition exploded'));
    const controller = startCoreTransportPlayback(deps);
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(deps.transitionToTransport).toHaveBeenCalledTimes(1);
    expect(h.loadTrack).not.toHaveBeenCalled();
    expect(h.reports).toHaveLength(1);
    controller.recheck();
    await settle();
    expect(deps.transitionToTransport).toHaveBeenCalledTimes(1);
    expect(h.reports).toHaveLength(1);
    controller.stop();
  });

  it('bypasses fades for restored positions', async () => {
    const h = harness();
    const file = new File(['audio'], 'two.mp3');
    h.registry.register('req/1', file);
    h.currentLoad = loadFor(2, 'req/1', 'two.mp3', 4);
    h.observation.set(observation(1, 2));
    const deps = transitionDeps(h, { mode: 'crossfade', durationSeconds: 0.5 });
    deps.hasPreparedTrack.mockImplementation(() => true);
    deps.commitPrepared.mockImplementation(() => true);
    const controller = startCoreTransportPlayback(deps);
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(deps.commitPrepared).not.toHaveBeenCalled();
    expect(deps.transitionToTransport).not.toHaveBeenCalled();
    expect(h.loadTrack).toHaveBeenCalledTimes(1);
    controller.stop();
  });

  it('hard-cuts when no transition is configured', async () => {
    const h = harness();
    navigateToTwo(h);
    const deps = transitionDeps(h, { mode: 'none', durationSeconds: 0 });
    deps.hasPreparedTrack.mockImplementation(() => true);
    deps.commitPrepared.mockImplementation(() => true);
    const controller = startCoreTransportPlayback(deps);
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(deps.commitPrepared).toHaveBeenCalledWith('libzci-occurrence-2', 0);
    expect(deps.transitionToTransport).not.toHaveBeenCalled();
    expect(deps.fadeOutTransport).not.toHaveBeenCalled();
    controller.stop();
  });

  it('falls back to the legacy transition when a fadeout commit throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const h = harness();
    navigateToTwo(h);
    h.transportTrack.set(coreTrack(1));
    const deps = transitionDeps(h, { mode: 'fadeout', durationSeconds: 0.5 });
    deps.hasPreparedTrack.mockImplementation(() => true);
    deps.commitPrepared.mockImplementation(() => {
      throw new Error('commit exploded');
    });
    deps.transitionToTransport.mockImplementation(async () => {
      h.transportTrack.set(coreTrack(2));
    });
    const controller = startCoreTransportPlayback(deps);
    await settle();
    h.observation.set(observation(2, 2));
    await settle();
    expect(warn).toHaveBeenCalled();
    expect(deps.transitionToTransport).toHaveBeenCalledTimes(1);
    expect(h.loadTrack).not.toHaveBeenCalled();
    controller.stop();
  });
});
