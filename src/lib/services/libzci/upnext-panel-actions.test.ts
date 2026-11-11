import { afterEach, describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';
import {
  tryCoreUpNextActivate,
  tryCoreUpNextClear,
  tryCoreUpNextContextAction
} from './upnext-panel-actions';
import { closeFlaggedBinding, setFlaggedBinding, type FlaggedBinding } from './flagged-binding';
import type { CoreProfileObservation } from './profile-observation';
import type { QueueSnapshotRow } from './queue-snapshot';

const channels = vi.hoisted(() => ({
  clear: vi.fn(async () => ({})),
  nextBatch: vi.fn(async (_occurrences: number[]) => []),
  play: vi.fn(async (_occurrence: number) => ({}))
}));

vi.mock('./flagged-queue', () => ({
  clearFlaggedQueue: channels.clear,
  queueFlaggedNextBatch: channels.nextBatch,
  playFlaggedOccurrence: channels.play
}));

function row(occurrenceId: number): QueueSnapshotRow {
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

function observe(rows: QueueSnapshotRow[], upNext: number[]): void {
  const observation: CoreProfileObservation = {
    queue: {
      revision: 7,
      catalogRevision: 3,
      rows,
      currentId: null,
      upNext,
      positionSeconds: 0,
      settings: null
    },
    catalog: null,
    access: 'granted',
    scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
  };
  setFlaggedBinding({ store: { observation: writable(observation) } } as unknown as FlaggedBinding);
}

afterEach(() => {
  vi.clearAllMocks();
  closeFlaggedBinding('test teardown');
});

describe('core up-next panel actions', () => {
  it('removes single queued ids by clearing and re-adding survivors in order', async () => {
    observe([row(1), row(2), row(3)], [1, 2, 3]);
    expect(tryCoreUpNextContextAction('remove-from-up-next', ['libzci-occurrence-2'])).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.clear).toHaveBeenCalledTimes(1);
    expect(channels.nextBatch).toHaveBeenCalledTimes(1);
    expect(channels.nextBatch).toHaveBeenCalledWith([1, 3]);
  });

  it('clears the whole queued list and passes non-up-next actions through', async () => {
    observe([row(1)], [1]);
    expect(tryCoreUpNextClear()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.clear).toHaveBeenCalledTimes(1);
    expect(tryCoreUpNextContextAction('toggle-favorite', ['libzci-occurrence-1'])).toBe(false);
    expect(tryCoreUpNextContextAction('remove-from-up-next', ['legacy-9'])).toBe(false);
  });

  it('activates by dropping the occurrence from the queued list then playing it', async () => {
    observe([row(1), row(2)], [1, 2]);
    expect(tryCoreUpNextActivate('libzci-occurrence-1')).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(channels.clear).toHaveBeenCalledTimes(1);
    expect(channels.nextBatch).toHaveBeenCalledWith([2]);
    expect(channels.play).toHaveBeenCalledWith(1);
    expect(tryCoreUpNextActivate('legacy-9')).toBe(false);
  });

  it('passes everything through without a live binding', () => {
    expect(tryCoreUpNextContextAction('remove-from-up-next', ['libzci-occurrence-1'])).toBe(false);
    expect(tryCoreUpNextClear()).toBe(false);
    expect(tryCoreUpNextActivate('libzci-occurrence-1')).toBe(false);
  });
});
