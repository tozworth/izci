import { describe, expect, it, vi, afterEach } from 'vitest';
import { get, readable, writable } from 'svelte/store';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from '$lib/services/libzci/flagged-binding';
import { CoreSourceRegistry } from '$lib/services/libzci/source-registry';
import type { CoreOwnerClient } from '$lib/services/libzci/owner-client';
import type { CoreProfileObservation } from '$lib/services/libzci/profile-observation';
import type { QueueSnapshotRow, QueueSnapshotView } from '$lib/services/libzci/queue-snapshot';
import { coreQueueSettingsForInput } from '$lib/services/libzci/queue-commands';
import type { TrackItem } from '$lib/types';
import { resolveNextOccurrenceId, startCoreTransportPrep } from './core-transport-prep';

function sourceFor(occurrenceId: number) {
  return { key: `svelte/${occurrenceId}`, kind: 'ephemeral' as const, locator: `svelte/${occurrenceId}`, display_path: `track-${occurrenceId}.mp3` };
}

function row(occurrenceId: number, isCurrent: boolean): QueueSnapshotRow {
  const displayPath = `track-${occurrenceId}.mp3`;
  return {
    occurrenceId,
    title: displayPath,
    displayPath,
    restorable: false,
    source: sourceFor(occurrenceId),
    subsong: null,
    isCurrent
  };
}

function viewOf(current: number | null, count: number, overrides: Partial<QueueSnapshotView> = {}): QueueSnapshotView {
  const rows: QueueSnapshotRow[] = [];
  for (let id = 1; id <= count; id += 1) rows.push(row(id, id === current));
  return {
    revision: 7,
    catalogRevision: 3,
    rows,
    currentId: current,
    upNext: [],
    positionSeconds: 0,
    settings: null,
    ...overrides
  };
}

function observationOf(view: QueueSnapshotView): CoreProfileObservation {
  return {
    queue: view,
    catalog: null,
    access: 'granted',
    scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
  };
}

function repeatSettings(repeat: 'off' | 'all' | 'one') {
  return coreQueueSettingsForInput({
    shuffle: false,
    repeatMode: repeat,
    previousRestartSeconds: 3,
    volume: 0.8,
    mute: false,
    replayGainMode: 'track',
    replayGainPreampDb: 0,
    playCountEnabled: true,
    playCountThresholdSeconds: 15
  });
}

describe('next-occurrence resolution', () => {
  it('prefers the first live up-next entry over the linear successor', () => {
    expect(resolveNextOccurrenceId(viewOf(1, 3, { upNext: [3, 2] }))).toBe(3);
  });

  it('falls back to the linear successor when up-next is empty or stale', () => {
    expect(resolveNextOccurrenceId(viewOf(1, 3))).toBe(2);
    expect(resolveNextOccurrenceId(viewOf(1, 3, { upNext: [99] }))).toBe(2);
  });

  it('returns null at the exhausted tail unless repeat-all wraps', () => {
    expect(resolveNextOccurrenceId(viewOf(3, 3))).toBeNull();
    expect(resolveNextOccurrenceId(viewOf(3, 3, { settings: repeatSettings('one') }))).toBeNull();
    expect(resolveNextOccurrenceId(viewOf(3, 3, { settings: repeatSettings('all') }))).toBe(1);
  });

  it('returns null without rows or without a live current', () => {
    expect(resolveNextOccurrenceId(viewOf(null, 0))).toBeNull();
    expect(resolveNextOccurrenceId(viewOf(null, 3))).toBeNull();
    expect(resolveNextOccurrenceId(viewOf(99, 3))).toBeNull();
  });
});

describe('core transport preparation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  function harness() {
    const observation = writable(observationOf(viewOf(null, 0)));
    const registry = new CoreSourceRegistry();
    const prepared: TrackItem[] = [];
    const transportTrack = writable<TrackItem | null>(null);
    const store = {
      client: {} as unknown as CoreOwnerClient,
      registry,
      access: readable('granted'),
      observation: { subscribe: observation.subscribe }
    };
    setFlaggedBinding({ store, close: () => undefined } as unknown as FlaggedBinding);
    return {
      observation,
      registry,
      prepared,
      transportTrack,
      deps: {
        transportTrackOf: () => get(transportTrack),
        prepareTrack: vi.fn(async (track: TrackItem) => {
          prepared.push(track);
          return true;
        })
      }
    };
  }

  function coreTrack(occurrence: number): TrackItem {
    return {
      id: `libzci-occurrence-${occurrence}`,
      name: `track-${occurrence}.mp3`,
      extension: 'mp3',
      kind: 'stream',
      size: 10,
      lastModified: 1
    };
  }

  function registerFiles(h: ReturnType<typeof harness>, ids: number[]): void {
    for (const id of ids) {
      h.registry.register(`svelte/${id}`, new File([`audio-${id}`], `track-${id}.mp3`));
    }
  }

  it('stays silent while the transport holds legacy content', () => {
    const h = harness();
    registerFiles(h, [2]);
    h.transportTrack.set({ ...coreTrack(1), id: 'legacy-track' });
    const prep = startCoreTransportPrep(h.deps);
    h.observation.set(observationOf(viewOf(1, 2)));
    expect(h.deps.prepareTrack).not.toHaveBeenCalled();
    prep.stop();
  });

  it('prepares the linear successor once the executor holds a core track', () => {
    const h = harness();
    registerFiles(h, [2]);
    h.transportTrack.set(coreTrack(1));
    const prep = startCoreTransportPrep(h.deps);
    h.observation.set(observationOf(viewOf(1, 2)));
    expect(h.deps.prepareTrack).toHaveBeenCalledTimes(1);
    const track = h.prepared[0];
    expect(track.id).toBe('libzci-occurrence-2');
    expect(track.name).toBe('track-2.mp3');
    prep.stop();
  });

  it('reuses the ready bundle instead of re-preparing on checkpoint publishes', () => {
    const h = harness();
    registerFiles(h, [2]);
    h.transportTrack.set(coreTrack(1));
    const prep = startCoreTransportPrep(h.deps);
    h.observation.set(observationOf(viewOf(1, 2)));
    const moved = viewOf(1, 2);
    moved.positionSeconds = 1.5;
    h.observation.set(observationOf(moved));
    expect(h.deps.prepareTrack).toHaveBeenCalledTimes(1);
    prep.stop();
  });

  it('re-prepares after navigation and on order changes', () => {
    const h = harness();
    registerFiles(h, [1, 2, 3]);
    h.transportTrack.set(coreTrack(1));
    const prep = startCoreTransportPrep(h.deps);
    h.observation.set(observationOf(viewOf(1, 3)));
    expect(h.prepared.at(-1)?.id).toBe('libzci-occurrence-2');
    h.transportTrack.set(coreTrack(2));
    h.observation.set(observationOf(viewOf(2, 3)));
    expect(h.prepared.at(-1)?.id).toBe('libzci-occurrence-3');
    // Same membership, flipped order: the next occurrence changes.
    const reordered = viewOf(2, 3);
    reordered.rows = [row(2, true), row(1, false), row(3, false)];
    h.observation.set(observationOf(reordered));
    expect(h.prepared.at(-1)?.id).toBe('libzci-occurrence-1');
    prep.stop();
  });

  it('skips preparation without a next occurrence or a local file', () => {
    const h = harness();
    h.transportTrack.set(coreTrack(3));
    const prep = startCoreTransportPrep(h.deps);
    // Tail with repeat off: nothing follows.
    h.observation.set(observationOf(viewOf(3, 3)));
    // Missing registry file for the successor.
    h.observation.set(observationOf(viewOf(1, 2)));
    expect(h.deps.prepareTrack).not.toHaveBeenCalled();
    prep.stop();
  });

  it('skips unclassified and unknown sources without touching transport', () => {
    const h = harness();
    registerFiles(h, [2]);
    h.transportTrack.set(coreTrack(1));
    const prep = startCoreTransportPrep(h.deps);
    const view = viewOf(1, 2);
    view.rows[1] = { ...row(2, false), displayPath: 'mystery-file', source: sourceFor(2) };
    h.observation.set(observationOf(view));
    const unknown = viewOf(1, 2);
    unknown.rows[1] = { ...row(2, false), source: null };
    h.observation.set(observationOf(unknown));
    expect(h.deps.prepareTrack).not.toHaveBeenCalled();
    prep.stop();
  });

  it('retries after the ingest-share nudge lands the file', () => {
    const h = harness();
    h.transportTrack.set(coreTrack(1));
    const prep = startCoreTransportPrep(h.deps);
    h.observation.set(observationOf(viewOf(1, 2)));
    expect(h.deps.prepareTrack).not.toHaveBeenCalled();
    registerFiles(h, [2]);
    prep.recheck();
    expect(h.deps.prepareTrack).toHaveBeenCalledTimes(1);
    expect(h.prepared[0].id).toBe('libzci-occurrence-2');
    prep.stop();
  });

  it('stops preparing after unsubscribe', () => {
    const h = harness();
    registerFiles(h, [2]);
    h.transportTrack.set(coreTrack(1));
    const prep = startCoreTransportPrep(h.deps);
    prep.stop();
    h.observation.set(observationOf(viewOf(1, 2)));
    expect(h.deps.prepareTrack).not.toHaveBeenCalled();
  });
});
