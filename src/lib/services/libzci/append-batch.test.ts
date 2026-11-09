import { describe, expect, it } from 'vitest';
import type { TrackItem } from '$lib/types';
import { CORE_MAX_APPEND_BATCH } from './queue-commands';
import { splitAppendBatches } from './append-batch';

function track(id: string): TrackItem {
  return { id, name: `${id}.mp3`, extension: 'mp3', kind: 'stream', size: 100, lastModified: 1 };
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
