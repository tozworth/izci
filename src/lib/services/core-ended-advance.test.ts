import { describe, expect, it, vi, afterEach } from 'vitest';
import { writable } from 'svelte/store';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from '$lib/services/libzci/flagged-binding';
import type { CoreOwnerClient } from '$lib/services/libzci/owner-client';
import type { CoreProfileObservation } from '$lib/services/libzci/profile-observation';
import type { QueueSnapshotRow } from '$lib/services/libzci/queue-snapshot';
import type { PlaybackSnapshot, TrackItem } from '$lib/types';
import { startCoreEndedAdvance } from './core-ended-advance';

const SETTLE_MS = 60;

function snapshot(overrides: Partial<PlaybackSnapshot> = {}): PlaybackSnapshot {
  return {
    state: 'ended',
    currentTime: 2,
    duration: 2,
    volume: 0.8,
    muted: false,
    backend: 'stream',
    ...overrides
  };
}

function track(id: string, path: string | undefined, name = 'one.mp3'): TrackItem {
  return { id, name, path, kind: 'stream' } as TrackItem;
}

function row(occurrenceId: number, displayPath: string, isCurrent: boolean): QueueSnapshotRow {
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

function observationFor(current: number | null, displayPath: string): CoreProfileObservation {
  return {
    queue: {
      revision: 7,
      catalogRevision: 3,
      rows: current === null ? [] : [row(current, displayPath, true)],
      currentId: current,
      upNext: [],
      positionSeconds: 2,
      settings: null
    },
    catalog: null,
    access: 'granted',
    scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
  };
}

function loadOutcome(occurrence: number | null) {
  return {
    duplicate: false,
    appended: [] as number[],
    revision: 9,
    load:
      occurrence === null
        ? null
        : {
            occurrence,
            source: { key: 'req/0', kind: 'ephemeral', locator: 'req/0', display_path: 'one.mp3' },
            position_seconds: 0,
            subsong: null,
            autoplay: true
          },
    stop: false
  };
}

interface Harness {
  snapshot: ReturnType<typeof writable<PlaybackSnapshot>>;
  track: ReturnType<typeof writable<TrackItem | null>>;
  posted: unknown[];
  actions: string[];
  stopAfter: boolean;
  stopCleared: boolean;
  loop: number | null;
  queue: ReturnType<typeof vi.fn>;
  setLoad: (occurrence: number | null) => void;
}

function harness(rowDisplayPath = 'one.mp3'): Harness {
  const posted: unknown[] = [];
  let load: number | null = 2;
  const queue = vi.fn(async (command: unknown) => {
    posted.push(command);
    return loadOutcome(load);
  });
  const h: Harness = {
    // Baseline idle: subscribing never fires (only `ended` acts).
    snapshot: writable(snapshot({ state: 'playing', currentTime: 0 })),
    track: writable<TrackItem | null>(track('libzci-occurrence-1', 'one.mp3')),
    posted,
    actions: [],
    stopAfter: false,
    stopCleared: false,
    loop: null,
    queue,
    setLoad: (occurrence: number | null) => {
      load = occurrence;
    }
  };
  const client = { queue };
  const observation = writable(observationFor(1, rowDisplayPath));
  const store = {
    client,
    observation: { subscribe: observation.subscribe }
  };
  setFlaggedBinding({ store, close: () => undefined } as unknown as FlaggedBinding);
  return { ...h, observation } as unknown as Harness & { observation: typeof observation };
}

function start(
  h: Harness,
  sources?: { snapshot: typeof h.snapshot; track: typeof h.track },
  deps?: { advanceTimeoutMs?: number }
) {
  return startCoreEndedAdvance(
    sources ?? { snapshot: h.snapshot, track: h.track },
    {
      seek: (seconds: number) => {
        h.actions.push(`seek:${seconds}`);
      },
      play: () => {
        h.actions.push('play');
      },
      pause: () => {
        h.actions.push('pause');
      },
      stopAfter: () => h.stopAfter,
      clearStopAfter: () => {
        h.stopCleared = true;
        h.stopAfter = false;
      },
      loopStart: () => h.loop,
      ...deps
    }
  );
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

describe('core ended advance', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('no-ops while the flag is off', async () => {
    const stop = startCoreEndedAdvance(
      {
        snapshot: writable(snapshot()),
        track: writable<TrackItem | null>(track('libzci-occurrence-1', 'one.mp3'))
      },
      {
        seek: vi.fn(),
        play: vi.fn(),
        pause: vi.fn()
      }
    );
    await settle();
    stop();
  });

  it('ignores non-ended states and legacy tracks', async () => {
    const h = harness();
    const stop = start(h);
    await settle();
    expect(h.posted).toHaveLength(0);
    h.track.set(track('legacy-track-9', 'nine.mp3'));
    h.snapshot.set(snapshot());
    await settle();
    expect(h.posted).toHaveLength(0);
    expect(h.actions).toEqual([]);
    stop();
  });

  it('advances once per occurrence on matched ended snapshots', async () => {
    const h = harness();
    const stop = start(h);
    await settle();
    expect(h.posted).toHaveLength(0);
    h.snapshot.set(snapshot());
    await settle();
    expect(h.posted).toEqual([{ kind: 'next', ended: true }]);
    // Duplicate ended emissions do not double-advance.
    h.snapshot.set(snapshot({ currentTime: 2 }));
    await settle();
    expect(h.posted).toHaveLength(1);
    expect(h.actions).toEqual([]);
    stop();
  });

  it('stays silent on diverged queues', async () => {
    const h = harness('other.mp3');
    const stop = start(h);
    await settle();
    h.snapshot.set(snapshot());
    await settle();
    expect(h.posted).toHaveLength(0);
    stop();
  });

  it('wraps the A-B loop without advancing', async () => {
    const h = harness();
    h.loop = 12;
    const stop = start(h);
    await settle();
    h.snapshot.set(snapshot());
    await settle();
    expect(h.posted).toHaveLength(0);
    expect(h.actions).toEqual(['seek:12', 'play']);
    stop();
  });

  it('honors stop-after-current without advancing', async () => {
    const h = harness();
    h.stopAfter = true;
    const stop = start(h);
    await settle();
    h.snapshot.set(snapshot());
    await settle();
    expect(h.posted).toHaveLength(0);
    expect(h.stopCleared).toBe(true);
    expect(h.actions).toEqual(['pause', 'seek:0']);
    stop();
  });

  it('replays repeat-one advances on the same occurrence', async () => {
    const h = harness();
    h.setLoad(1);
    const stop = start(h);
    await settle();
    h.snapshot.set(snapshot());
    await settle();
    expect(h.posted).toHaveLength(1);
    expect(h.actions).toEqual(['seek:0', 'play']);
    // Leaving `ended` re-arms: the replayed pass advances again at its end.
    h.snapshot.set(snapshot({ state: 'playing', currentTime: 0 }));
    await settle();
    h.snapshot.set(snapshot());
    await settle();
    expect(h.posted).toHaveLength(2);
    expect(h.actions).toEqual(['seek:0', 'play', 'seek:0', 'play']);
    stop();
  });

  it('leaves exhausted queues ended without replaying', async () => {
    const h = harness();
    h.setLoad(null);
    const stop = start(h);
    await settle();
    h.snapshot.set(snapshot());
    await settle();
    expect(h.posted).toHaveLength(1);
    expect(h.actions).toEqual([]);
    stop();
  });

  it('releases hung advance posts after the timeout', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const h = harness();
    h.queue.mockImplementationOnce(() => new Promise(() => undefined));
    const stop = start(h, undefined, { advanceTimeoutMs: 20 });
    await settle();
    h.snapshot.set(snapshot());
    await settle();
    await settle();
    expect(h.queue).toHaveBeenCalledTimes(1);
    expect(h.posted).toHaveLength(0);
    expect(warn).toHaveBeenCalled();
    // The tail is free for the next cycle instead of wedged behind the hang.
    h.snapshot.set(snapshot({ state: 'playing', currentTime: 0 }));
    await settle();
    h.snapshot.set(snapshot());
    await settle();
    expect(h.posted).toHaveLength(1);
    stop();
  });
});
