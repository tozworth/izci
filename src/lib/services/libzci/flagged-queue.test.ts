import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from './flagged-binding';
import {
  appendFlaggedSources,
  clearFlaggedQueue,
  clearFlaggedQueueAll,
  favoriteFlaggedMedia,
  moveFlaggedOccurrence,
  nextFlaggedTrack,
  playFlaggedOccurrence,
  previousFlaggedTrack,
  queueFlaggedNext,
  queueFlaggedNextBatch,
  rateFlaggedMedia,
  reportFlaggedPosition,
  removeFlaggedOccurrence,
  shuffleFlaggedQueue
} from './flagged-queue';
import type { CoreProfileStore } from './profile-store';

const QUEUE_OUTCOME = { duplicate: false, appended: [], revision: 3, load: null, stop: false };
const CATALOG_OUTCOME = { duplicate: false, revision: 4, media: [], bookmark: null, root: null, scan: null };

function fakeChannels(): { queue: ReturnType<typeof vi.fn>; catalog: ReturnType<typeof vi.fn> } {
  return {
    queue: vi.fn(async (..._args: unknown[]) => ({ ...QUEUE_OUTCOME })),
    catalog: vi.fn(async (..._args: unknown[]) => ({ ...CATALOG_OUTCOME }))
  };
}

function publishFake(channels: { queue: unknown; catalog: unknown }): void {
  const store = { client: channels } as unknown as CoreProfileStore;
  setFlaggedBinding({ store, close: () => undefined } as unknown as FlaggedBinding);
}

describe('flagged queue + user-facts actions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('rejects while the flag is off', async () => {
    await expect(playFlaggedOccurrence(1)).rejects.toThrow('?libzci-profile=1');
    await expect(nextFlaggedTrack()).rejects.toThrow('?libzci-profile=1');
    await expect(previousFlaggedTrack()).rejects.toThrow('?libzci-profile=1');
    await expect(removeFlaggedOccurrence(1)).rejects.toThrow('?libzci-profile=1');
    await expect(moveFlaggedOccurrence(1, 0)).rejects.toThrow('?libzci-profile=1');
    await expect(reportFlaggedPosition(1, null)).rejects.toThrow('?libzci-profile=1');
    await expect(clearFlaggedQueueAll([1])).rejects.toThrow('?libzci-profile=1');
    await expect(shuffleFlaggedQueue([1, 2])).rejects.toThrow('?libzci-profile=1');
    await expect(queueFlaggedNext(1)).rejects.toThrow('?libzci-profile=1');
    await expect(queueFlaggedNextBatch([1, 2])).rejects.toThrow('?libzci-profile=1');
    await expect(clearFlaggedQueue()).rejects.toThrow('?libzci-profile=1');
    await expect(appendFlaggedSources([])).rejects.toThrow('?libzci-profile=1');
    await expect(favoriteFlaggedMedia(7, true)).rejects.toThrow('?libzci-profile=1');
    await expect(rateFlaggedMedia(7, 5)).rejects.toThrow('?libzci-profile=1');
  });

  it('plays, steps, and removes through the queue channel', async () => {
    const channels = fakeChannels();
    publishFake(channels as unknown as { queue: unknown; catalog: unknown });
    await expect(playFlaggedOccurrence(2)).resolves.toMatchObject({ revision: 3 });
    expect(channels.queue).toHaveBeenCalledTimes(1);
    expect(channels.queue.mock.calls[0]?.[0]).toMatchObject({ kind: 'play', id: 2 });
    await nextFlaggedTrack();
    expect(channels.queue.mock.calls[1]?.[0]).toMatchObject({ kind: 'next', ended: false });
    await previousFlaggedTrack(12);
    expect(channels.queue.mock.calls[2]?.[0]).toMatchObject({ kind: 'previous' });
    await removeFlaggedOccurrence(2);
    expect(channels.queue.mock.calls[3]?.[0]).toMatchObject({ kind: 'remove', id: 2 });
    await expect(playFlaggedOccurrence(0)).rejects.toThrow();
    expect(channels.queue).toHaveBeenCalledTimes(4);
  });

  it('moves one occurrence through the queue channel', async () => {
    const channels = fakeChannels();
    publishFake(channels as unknown as { queue: unknown; catalog: unknown });
    await expect(moveFlaggedOccurrence(2, 0)).resolves.toMatchObject({ revision: 3 });
    expect(channels.queue).toHaveBeenCalledTimes(1);
    expect(channels.queue.mock.calls[0]?.[0]).toMatchObject({ kind: 'move', id: 2, index: 0 });
    await expect(moveFlaggedOccurrence(0, 0)).rejects.toThrow();
    await expect(moveFlaggedOccurrence(2, -1)).rejects.toThrow();
    expect(channels.queue).toHaveBeenCalledTimes(1);
  });

  it('shuffles through the pinned composer without touching empty queues', async () => {
    const channels = fakeChannels();
    publishFake(channels as unknown as { queue: unknown; catalog: unknown });
    const before = channels.queue.mock.calls.length;
    await expect(shuffleFlaggedQueue([])).resolves.toEqual([]);
    await expect(shuffleFlaggedQueue([9])).resolves.toEqual([]);
    expect(channels.queue.mock.calls.length).toBe(before);
    const outcomes = await shuffleFlaggedQueue([1, 2, 3], () => 0);
    expect(outcomes.length).toBeGreaterThan(0);
    for (const call of channels.queue.mock.calls.slice(before)) {
      expect(call[0]).toMatchObject({ kind: 'move' });
    }
  });

  it('appends catalog sources verbatim through the queue channel', async () => {
    const channels = fakeChannels();
    publishFake(channels as unknown as { queue: unknown; catalog: unknown });
    const sources = [
      { key: 'a', kind: 'browser_handle', locator: 'fs:a', display_path: 'a.mp3' },
      { key: 'b', kind: 'native_path', locator: 'native:///b', display_path: 'b.flac' }
    ] as const;
    const outcomes = await appendFlaggedSources([...sources]);
    expect(outcomes).toHaveLength(1);
    expect(channels.queue).toHaveBeenCalledTimes(1);
    expect(channels.queue.mock.calls[0]?.[0]).toEqual({ kind: 'append', sources: [...sources] });
    await expect(appendFlaggedSources([])).rejects.toThrow('1..10000 sources');
    await expect(
      appendFlaggedSources([{ key: '', kind: 'browser_handle', locator: 'fs:a', display_path: 'a.mp3' }])
    ).rejects.toThrow();
    expect(channels.queue).toHaveBeenCalledTimes(1);
  });

  it('queues play-next entries and clears them through the queue channel', async () => {
    const channels = fakeChannels();
    publishFake(channels as unknown as { queue: unknown; catalog: unknown });
    await expect(queueFlaggedNext(2)).resolves.toMatchObject({ revision: 3 });
    expect(channels.queue.mock.calls[0]?.[0]).toMatchObject({ kind: 'up_next', id: 2 });
    const outcomes = await queueFlaggedNextBatch([3, 4]);
    expect(outcomes).toHaveLength(2);
    expect(channels.queue.mock.calls[1]?.[0]).toMatchObject({ kind: 'up_next', id: 3 });
    expect(channels.queue.mock.calls[2]?.[0]).toMatchObject({ kind: 'up_next', id: 4 });
    await clearFlaggedQueue();
    expect(channels.queue.mock.calls[3]?.[0]).toMatchObject({ kind: 'clear_up_next' });
    await expect(queueFlaggedNext(0)).rejects.toThrow();
    await expect(queueFlaggedNextBatch([])).rejects.toThrow();
    expect(channels.queue).toHaveBeenCalledTimes(4);
  });

  it('reports event-edge checkpoints and clears the queue by replacement', async () => {
    const channels = fakeChannels();
    publishFake(channels as unknown as { queue: unknown; catalog: unknown });
    await expect(reportFlaggedPosition(12.5, null)).resolves.toMatchObject({ revision: 3 });
    expect(channels.queue.mock.calls[0]?.[0]).toMatchObject({ kind: 'checkpoint', position_seconds: 12.5 });
    await expect(reportFlaggedPosition(Number.NaN, null)).rejects.toThrow('position_seconds');
    await expect(reportFlaggedPosition(-1, null)).rejects.toThrow('position_seconds');
    expect(channels.queue).toHaveBeenCalledTimes(1);
    const cleared = await clearFlaggedQueueAll([1, 2]);
    expect(cleared).toHaveLength(2);
    expect(channels.queue.mock.calls[1]?.[0]).toMatchObject({ kind: 'remove', id: 1 });
    expect(channels.queue.mock.calls[2]?.[0]).toMatchObject({ kind: 'remove', id: 2 });
    // Empty queue plus empty tracks plans to nothing and posts nothing.
    await expect(clearFlaggedQueueAll([])).resolves.toEqual([]);
    expect(channels.queue).toHaveBeenCalledTimes(3);
    await expect(clearFlaggedQueueAll([0])).rejects.toThrow();
  });

  it('favorites and rates through the catalog channel', async () => {
    const channels = fakeChannels();
    publishFake(channels as unknown as { queue: unknown; catalog: unknown });
    await expect(favoriteFlaggedMedia(7, true)).resolves.toMatchObject({ revision: 4 });
    expect(channels.catalog.mock.calls[0]?.[0]).toMatchObject({ kind: 'favorite', media: 7, favorite: true });
    await expect(rateFlaggedMedia(7, 4.5)).resolves.toMatchObject({ revision: 4 });
    expect(channels.catalog.mock.calls[1]?.[0]).toMatchObject({ kind: 'rate', media: 7, rating: 9 });
    await expect(rateFlaggedMedia(7, undefined)).resolves.toMatchObject({ revision: 4 });
    expect(channels.catalog.mock.calls[2]?.[0]).toMatchObject({ kind: 'rate', media: 7, rating: 0 });
    await expect(favoriteFlaggedMedia(0, true)).rejects.toThrow();
    expect(channels.catalog).toHaveBeenCalledTimes(3);
  });
});
