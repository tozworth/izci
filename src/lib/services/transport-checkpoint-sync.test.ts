import { describe, expect, it, vi, afterEach } from 'vitest';
import { readable, writable } from 'svelte/store';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from '$lib/services/libzci/flagged-binding';
import { startTransportCheckpointSync } from './transport-checkpoint-sync';
import type { PlaybackSnapshot, TrackItem } from '$lib/types';

const THROTTLE_MS = 20;
const SETTLE_MS = 60;

function snapshot(overrides: Partial<PlaybackSnapshot> = {}): PlaybackSnapshot {
  return {
    state: 'playing',
    currentTime: 12.5,
    duration: 180,
    volume: 0.8,
    muted: false,
    backend: 'stream',
    ...overrides
  };
}

function track(path: string | undefined, name = 'one.mp3'): TrackItem {
  return { id: 't1', name, path, kind: 'stream' } as TrackItem;
}

function row(displayPath: string, isCurrent: boolean) {
  return {
    occurrenceId: 1,
    title: displayPath,
    displayPath,
    restorable: true,
    subsong: null,
    isCurrent
  };
}

function fakes(coreCurrent: string | null, posted: unknown[]) {
  const client = {
    queue: vi.fn(async (command: unknown) => {
      posted.push(command);
      return { revision: posted.length };
    })
  };
  const store = {
    client,
    observation: readable({
      queue: {
        revision: 3,
        catalogRevision: 2,
        rows: coreCurrent === null ? [] : [row(coreCurrent, true)],
        currentId: coreCurrent === null ? null : 1,
        upNext: [],
        positionSeconds: 0,
        settings: null
      },
      catalog: null,
      access: 'granted',
      scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
    })
  };
  setFlaggedBinding({ store, close: () => undefined } as unknown as FlaggedBinding);
  return {
    snapshot: writable(snapshot()),
    track: writable<TrackItem | null>(track('/music/one.mp3'))
  };
}

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

describe('transport checkpoint sync', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('no-ops while the flag is off', async () => {
    const posted: unknown[] = [];
    const fake = {
      snapshot: writable(snapshot()),
      track: writable<TrackItem | null>(track('/music/one.mp3'))
    };
    const stop = startTransportCheckpointSync(fake, THROTTLE_MS);
    fake.snapshot.set(snapshot({ currentTime: 30 }));
    await settle();
    expect(posted).toHaveLength(0);
    stop();
  });

  it('skips idle snapshots and missing tracks', async () => {
    const posted: unknown[] = [];
    fakes('/music/one.mp3', posted);
    const fake = {
      snapshot: writable(snapshot({ state: 'idle', currentTime: 0 })),
      track: writable<TrackItem | null>(track('/music/one.mp3'))
    };
    const stop = startTransportCheckpointSync(fake, THROTTLE_MS);
    fake.snapshot.set(snapshot({ state: 'loading', currentTime: 1 }));
    await settle();
    expect(posted).toHaveLength(0);
    fake.track.set(null);
    fake.snapshot.set(snapshot({ state: 'playing', currentTime: 5 }));
    await settle();
    expect(posted).toHaveLength(0);
    stop();
  });

  it('skips diverged queues instead of corrupting restore positions', async () => {
    const posted: unknown[] = [];
    fakes('/music/other.mp3', posted);
    const fake = {
      snapshot: writable(snapshot()),
      track: writable<TrackItem | null>(track('/music/one.mp3'))
    };
    const stop = startTransportCheckpointSync(fake, THROTTLE_MS);
    fake.snapshot.set(snapshot({ currentTime: 40 }));
    await settle();
    expect(posted).toHaveLength(0);
    stop();
  });

  it('posts path-matched progress with throttling', async () => {
    const posted: unknown[] = [];
    fakes('/music/one.mp3', posted);
    const fake = {
      snapshot: writable(snapshot({ currentTime: 10 })),
      track: writable<TrackItem | null>(track('/music/one.mp3'))
    };
    const stop = startTransportCheckpointSync(fake, THROTTLE_MS);
    await settle();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ kind: 'checkpoint', position_seconds: 10, subsong: null });
    // A tick past the window posts immediately; a burst inside the window
    // coalesces into one trailing post with the latest position.
    fake.snapshot.set(snapshot({ currentTime: 11 }));
    fake.snapshot.set(snapshot({ currentTime: 12 }));
    await settle();
    expect(posted).toHaveLength(3);
    expect(posted[1]).toMatchObject({ kind: 'checkpoint', position_seconds: 11 });
    expect(posted[2]).toMatchObject({ kind: 'checkpoint', position_seconds: 12 });
    stop();
  });

  it('coalesces a rapid burst into one trailing post', async () => {
    const posted: unknown[] = [];
    fakes('/music/one.mp3', posted);
    const fake = {
      snapshot: writable(snapshot({ currentTime: 10 })),
      track: writable<TrackItem | null>(track('/music/one.mp3'))
    };
    const stop = startTransportCheckpointSync(fake, THROTTLE_MS);
    await settle();
    expect(posted).toHaveLength(1);
    // The first tick lands past the window and posts at once; the two ticks
    // inside the fresh window collapse into one trailing post.
    fake.snapshot.set(snapshot({ currentTime: 11 }));
    fake.snapshot.set(snapshot({ currentTime: 12 }));
    fake.snapshot.set(snapshot({ currentTime: 13 }));
    await settle();
    expect(posted).toHaveLength(3);
    expect(posted[2]).toMatchObject({ kind: 'checkpoint', position_seconds: 13 });
    stop();
  });

  it('passes module subsongs through and drops invalid positions', async () => {
    const posted: unknown[] = [];
    fakes('/music/mod.mod', posted);
    const fake = {
      snapshot: writable(snapshot({ backend: 'module', subsong: 2, currentTime: 3 })),
      track: writable<TrackItem | null>(track('/music/mod.mod'))
    };
    const stop = startTransportCheckpointSync(fake, THROTTLE_MS);
    await settle();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ kind: 'checkpoint', position_seconds: 3, subsong: 2 });
    fake.snapshot.set(snapshot({ backend: 'module', subsong: 2, currentTime: Number.NaN }));
    await settle();
    expect(posted).toHaveLength(1);
    stop();
  });

  it('matches plain file picks by file name when no folder path exists', async () => {
    const posted: unknown[] = [];
    fakes('lyrics.mp3', posted);
    const fake = {
      snapshot: writable(snapshot({ currentTime: 10 })),
      track: writable<TrackItem | null>(track(undefined, 'lyrics.mp3'))
    };
    const stop = startTransportCheckpointSync(fake, THROTTLE_MS);
    await settle();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ kind: 'checkpoint', position_seconds: 10 });
    stop();
  });

  it('bypasses the throttle on same-track seek jumps', async () => {
    const posted: unknown[] = [];
    fakes('/music/one.mp3', posted);
    const fake = {
      snapshot: writable(snapshot({ currentTime: 10 })),
      track: writable<TrackItem | null>(track('/music/one.mp3'))
    };
    const stop = startTransportCheckpointSync(fake, THROTTLE_MS);
    await settle();
    expect(posted).toHaveLength(1);
    // A small step inside the window stays throttled; the synchronous jump
    // past it bypasses the fresh window and posts at once.
    fake.snapshot.set(snapshot({ currentTime: 11 }));
    fake.snapshot.set(snapshot({ currentTime: 60 }));
    await settle();
    expect(posted).toHaveLength(3);
    expect(posted[1]).toMatchObject({ kind: 'checkpoint', position_seconds: 11 });
    expect(posted[2]).toMatchObject({ kind: 'checkpoint', position_seconds: 60 });
    stop();
  });

  it('posts one final checkpoint when the track unloads', async () => {
    const posted: unknown[] = [];
    fakes('/music/one.mp3', posted);
    const fake = {
      snapshot: writable(snapshot({ currentTime: 10 })),
      track: writable<TrackItem | null>(track('/music/one.mp3'))
    };
    const stop = startTransportCheckpointSync(fake, THROTTLE_MS);
    await settle();
    expect(posted).toHaveLength(1);
    fake.snapshot.set(snapshot({ currentTime: 14 }));
    await settle();
    expect(posted).toHaveLength(2);
    // Unload inside a fresh window still reports the last known position
    // once, on the next snapshot; further idle snapshots stay silent.
    fake.track.set(null);
    fake.snapshot.set(snapshot({ state: 'idle', currentTime: 14 }));
    await settle();
    expect(posted).toHaveLength(3);
    expect(posted[2]).toMatchObject({ kind: 'checkpoint', position_seconds: 14 });
    fake.snapshot.set(snapshot({ state: 'idle', currentTime: 14 }));
    await settle();
    expect(posted).toHaveLength(3);
    stop();
  });

  it('posts the outgoing track on switches and skips diverged finals', async () => {
    const posted: unknown[] = [];
    fakes('/music/one.mp3', posted);
    const fake = {
      snapshot: writable(snapshot({ currentTime: 10 })),
      track: writable<TrackItem | null>(track('/music/one.mp3'))
    };
    const stop = startTransportCheckpointSync(fake, 10_000);
    await settle();
    expect(posted).toHaveLength(1);
    // Core still points at the old track: its tail position is reported.
    fake.track.set(track('/music/two.mp3'));
    fake.snapshot.set(snapshot({ currentTime: 1 }));
    await settle();
    expect(posted).toHaveLength(2);
    expect(posted[1]).toMatchObject({ kind: 'checkpoint', position_seconds: 10 });
    // While diverged, nothing posts for the new track.
    fake.snapshot.set(snapshot({ currentTime: 5 }));
    await settle();
    expect(posted).toHaveLength(2);
    stop();
    // A diverged unload reports nothing (no corruption, no spam).
    const postedAfterStop = posted.length;
    expect(postedAfterStop).toBe(2);
  });

  it('drops a pending trailing push on stop', async () => {
    const posted: unknown[] = [];
    fakes('/music/one.mp3', posted);
    const fake = {
      snapshot: writable(snapshot({ currentTime: 10 })),
      track: writable<TrackItem | null>(track('/music/one.mp3'))
    };
    const stop = startTransportCheckpointSync(fake, 10_000);
    await settle();
    expect(posted).toHaveLength(1);
    fake.snapshot.set(snapshot({ currentTime: 11 }));
    stop();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(posted).toHaveLength(1);
  });
});
