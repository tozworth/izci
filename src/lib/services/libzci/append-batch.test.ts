import { describe, expect, it } from 'vitest';
import type { TrackItem } from '$lib/types';
import type { CoreCatalogCommand } from './catalog-commands';
import {
  postAppendBatches,
  postSourceAppendBatches,
  splitAppendBatches,
  splitSourceAppendBatches
} from './append-batch';
import type { CoreOwnerClient } from './owner-client';
import { CORE_MAX_APPEND_BATCH, type CoreQueueCommand, type CoreSourceReference } from './queue-commands';

function track(id: string): TrackItem {
  return { id, name: `${id}.mp3`, extension: 'mp3', kind: 'stream', size: 100, lastModified: 1 };
}

function source(key: string): CoreSourceReference {
  return { key, kind: 'browser_handle', locator: `fs:${key}`, display_path: `${key}.mp3` };
}

describe('append batch splitter', () => {
  it('passes a small drop through as one validated command', () => {
    const batches = splitAppendBatches([track('a'), track('b')]);
    expect(batches).toHaveLength(1);
    const command = batches[0];
    expect(command?.kind).toBe('append');
    if (command?.kind !== 'append') throw new Error('expected append');
    expect(command.sources.map((source) => source.key)).toEqual(['svelte/a', 'svelte/b']);
  });

  it('scopes staged keys per batch with a string prefix', () => {
    const batches = splitAppendBatches([track('a'), track('b')], 'req');
    expect(batches).toHaveLength(1);
    const command = batches[0];
    if (command?.kind !== 'append') throw new Error('expected append');
    expect(command.sources.map((source) => source.key)).toEqual(['req/0/0', 'req/0/1']);
  });

  it('splits an oversized drop into 10k-capped batches in order', () => {
    const total = CORE_MAX_APPEND_BATCH + 1;
    const tracks: TrackItem[] = [];
    for (let index = 0; index < total; index += 1) tracks.push(track(`t-${index}`));
    const batches = splitAppendBatches(tracks, 'req');
    expect(batches).toHaveLength(2);
    const first = batches[0];
    const second = batches[1];
    if (first?.kind !== 'append' || second?.kind !== 'append') throw new Error('expected append');
    expect(first.sources).toHaveLength(CORE_MAX_APPEND_BATCH);
    expect(second.sources).toHaveLength(1);
    expect(first.sources[0]?.key).toBe('req/0/0');
    expect(first.sources[CORE_MAX_APPEND_BATCH - 1]?.key).toBe(`req/0/${CORE_MAX_APPEND_BATCH - 1}`);
    expect(second.sources[0]?.key).toBe('req/1/0');
  });

  it('honors a prefix factory', () => {
    const batches = splitAppendBatches([track('a')], (batch) => `drop-${batch}`);
    const command = batches[0];
    if (command?.kind !== 'append') throw new Error('expected append');
    expect(command.sources[0]?.key).toBe('drop-0/0');
  });

  it('rejects empty drops', () => {
    expect(() => splitAppendBatches([])).toThrow('1..10000 tracks');
  });
});

/** Stub owner client: records queue commands, returns canned outcomes. */
function stubClient(failOn = -1) {
  const posted: CoreQueueCommand[] = [];
  const client = {
    queue: (command: CoreQueueCommand) => {
      posted.push(command);
      if (posted.length === failOn) return Promise.reject(new Error('owner append failed'));
      return Promise.resolve({ appended: [posted.length], revision: posted.length });
    },
    catalog: (_command: CoreCatalogCommand) => {
      throw new Error('append posts queue-channel only');
    }
  } as unknown as CoreOwnerClient;
  return { client, posted };
}

describe('append batch posting', () => {
  it('posts one batch in order and collects the outcome', async () => {
    const { client, posted } = stubClient();
    const outcomes = await postAppendBatches(client, [track('a'), track('b')], 'req');
    expect(posted).toHaveLength(1);
    const command = posted[0];
    if (command?.kind !== 'append') throw new Error('expected append');
    expect(command.sources.map((source) => source.key)).toEqual(['req/0/0', 'req/0/1']);
    expect(outcomes).toHaveLength(1);
  });

  it('posts oversized drops batch by batch in drop order', async () => {
    const { client, posted } = stubClient();
    const tracks: TrackItem[] = [];
    for (let index = 0; index < CORE_MAX_APPEND_BATCH + 1; index += 1) tracks.push(track(`t-${index}`));
    const outcomes = await postAppendBatches(client, tracks, 'req');
    expect(posted).toHaveLength(2);
    const first = posted[0];
    const second = posted[1];
    if (first?.kind !== 'append' || second?.kind !== 'append') throw new Error('expected append');
    expect(first.sources).toHaveLength(CORE_MAX_APPEND_BATCH);
    expect(second.sources).toHaveLength(1);
    expect(first.sources[0]?.key).toBe('req/0/0');
    expect(second.sources[0]?.key).toBe('req/1/0');
    expect(outcomes).toHaveLength(2);
  });

  it('validates before posting anything', async () => {
    const { client, posted } = stubClient();
    await expect(postAppendBatches(client, [])).rejects.toThrow('1..10000 tracks');
    expect(posted).toEqual([]);
  });

  it('propagates batch failures after earlier batches landed', async () => {
    const { client, posted } = stubClient(2);
    const tracks: TrackItem[] = [];
    for (let index = 0; index < CORE_MAX_APPEND_BATCH + 1; index += 1) tracks.push(track(`t-${index}`));
    await expect(postAppendBatches(client, tracks, 'req')).rejects.toThrow('owner append failed');
    expect(posted).toHaveLength(2);
  });
});

describe('source append batch splitter', () => {
  it('passes catalog keys through verbatim as one validated command', () => {
    const batches = splitSourceAppendBatches([source('a'), source('b')]);
    expect(batches).toHaveLength(1);
    const command = batches[0];
    if (command?.kind !== 'append') throw new Error('expected append');
    expect(command.sources).toEqual([source('a'), source('b')]);
  });

  it('splits oversized selections into 10k-capped batches in order', () => {
    const sources: CoreSourceReference[] = [];
    for (let index = 0; index < CORE_MAX_APPEND_BATCH + 1; index += 1) sources.push(source(`k-${index}`));
    const batches = splitSourceAppendBatches(sources);
    expect(batches).toHaveLength(2);
    const first = batches[0];
    const second = batches[1];
    if (first?.kind !== 'append' || second?.kind !== 'append') throw new Error('expected append');
    expect(first.sources).toHaveLength(CORE_MAX_APPEND_BATCH);
    expect(second.sources).toHaveLength(1);
    expect(second.sources[0]?.key).toBe(`k-${CORE_MAX_APPEND_BATCH}`);
  });

  it('rejects empty and malformed sources before anything posts', () => {
    expect(() => splitSourceAppendBatches([])).toThrow('1..10000 sources');
    expect(() => splitSourceAppendBatches([{ ...source('a'), key: '' }])).toThrow();
  });
});

describe('source append batch posting', () => {
  it('posts catalog sources in order and collects the outcomes', async () => {
    const { client, posted } = stubClient();
    const outcomes = await postSourceAppendBatches(client, [source('a'), source('b')]);
    expect(posted).toHaveLength(1);
    const command = posted[0];
    if (command?.kind !== 'append') throw new Error('expected append');
    expect(command.sources.map((entry) => entry.key)).toEqual(['a', 'b']);
    expect(outcomes).toHaveLength(1);
  });

  it('propagates batch failures after earlier batches landed', async () => {
    const { client, posted } = stubClient(2);
    const sources: CoreSourceReference[] = [];
    for (let index = 0; index < CORE_MAX_APPEND_BATCH + 1; index += 1) sources.push(source(`k-${index}`));
    await expect(postSourceAppendBatches(client, sources)).rejects.toThrow('owner append failed');
    expect(posted).toHaveLength(2);
  });
});
