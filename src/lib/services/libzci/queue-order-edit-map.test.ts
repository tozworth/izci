import { describe, expect, it } from 'vitest';
import {
  planOrderEditCommand,
  planRandomizeMoves,
  planReplaceAllCommands,
  postOrderEditCommand,
  postRandomizeMoves,
  postReplaceAll
} from './queue-order-edit-map';
import type { TrackItem } from '$lib/types';
import type { CoreCatalogCommand } from './catalog-commands';
import type { CoreOwnerClient } from './owner-client';
import type { CoreQueueCommand } from './queue-commands';

describe('queue order-edit intent map', () => {
  it('maps remove to a remove command', () => {
    expect(planOrderEditCommand({ action: 'remove', occurrence: 5 })).toEqual({ kind: 'remove', id: 5 });
  });

  it('maps move to a move command with the target index', () => {
    expect(planOrderEditCommand({ action: 'move', occurrence: 5, index: 0 })).toEqual({
      kind: 'move',
      id: 5,
      index: 0
    });
    expect(planOrderEditCommand({ action: 'move', occurrence: 5, index: 9_999 })).toEqual({
      kind: 'move',
      id: 5,
      index: 9_999
    });
  });

  it('rejects invalid occurrences and indexes', () => {
    expect(() => planOrderEditCommand({ action: 'remove', occurrence: 0 })).toThrow('occurrence');
    expect(() => planOrderEditCommand({ action: 'remove', occurrence: -3 })).toThrow('occurrence');
    expect(() => planOrderEditCommand({ action: 'move', occurrence: 5, index: -1 })).toThrow('move index');
    expect(() => planOrderEditCommand({ action: 'move', occurrence: 5, index: 10_000 })).toThrow('move index');
    expect(() => planOrderEditCommand({ action: 'move', occurrence: 0, index: 0 })).toThrow('occurrence');
  });

  it('rejects unknown intents', () => {
    expect(() => planOrderEditCommand({ action: 'randomize' } as never)).toThrow('order-edit intent');
  });
});

/** Stub owner client: records queue commands, refuses the catalog channel. */
function stubClient() {
  const posted: CoreQueueCommand[] = [];
  const client = {
    queue: (command: CoreQueueCommand) => {
      posted.push(command);
      return Promise.resolve({ revision: posted.length });
    },
    catalog: (_command: CoreCatalogCommand) => {
      throw new Error('order edits post queue-channel only');
    }
  } as unknown as CoreOwnerClient;
  return { client, posted };
}

describe('queue order-edit posting step', () => {
  it('posts remove and move to the queue channel and returns the outcome', async () => {
    const { client, posted } = stubClient();
    const removeOutcome = await postOrderEditCommand(client, { action: 'remove', occurrence: 5 });
    const moveOutcome = await postOrderEditCommand(client, { action: 'move', occurrence: 5, index: 0 });
    // Occurrence-id removes stay queue-channel: no media batch, never the
    // catalog `remove`.
    expect(posted).toEqual([
      { kind: 'remove', id: 5 },
      { kind: 'move', id: 5, index: 0 }
    ]);
    expect(removeOutcome).toEqual({ revision: 1 });
    expect(moveOutcome).toEqual({ revision: 2 });
  });

  it('validates before posting anything', async () => {
    const { client, posted } = stubClient();
    await expect(postOrderEditCommand(client, { action: 'remove', occurrence: 0 })).rejects.toThrow('occurrence');
    await expect(postOrderEditCommand(client, { action: 'randomize' } as never)).rejects.toThrow(
      'order-edit intent'
    );
    expect(posted).toEqual([]);
  });
});

describe('queue randomize composer', () => {
  it('plans Fisher-Yates shuffles as in-order moves', () => {
    const draws = [0, 0];
    const commands = planRandomizeMoves([10, 20, 30], () => draws.shift()!);
    // Draws pin the permutation: [10,20,30] -> swap(2,0) -> swap(1,0) -> [20,30,10].
    expect(commands).toEqual([
      { kind: 'move', id: 20, index: 0 },
      { kind: 'move', id: 30, index: 1 }
    ]);
  });

  it('plans ordered draws, empty, and single-item inputs to no moves', () => {
    expect(planRandomizeMoves([10, 20, 30], () => 0.999999)).toEqual([]);
    expect(planRandomizeMoves([], () => 0)).toEqual([]);
    expect(planRandomizeMoves([7], () => 0)).toEqual([]);
  });

  it('rejects invalid ids, duplicates, and out-of-range draws', () => {
    expect(() => planRandomizeMoves([0], () => 0)).toThrow('randomize occurrence');
    expect(() => planRandomizeMoves([5, -2], () => 0)).toThrow('randomize occurrence');
    expect(() => planRandomizeMoves([5, 5], () => 0)).toThrow('duplicate id');
    expect(() => planRandomizeMoves('nope' as never, () => 0)).toThrow('array');
    expect(() => planRandomizeMoves([10, 20], () => 1.5)).toThrow('randomize draw');
    expect(() => planRandomizeMoves([10, 20], () => Number.NaN)).toThrow('randomize draw');
  });
});

/** Stub owner client with injectable queue failures. */
function failingClient(failOn: number) {
  const posted: CoreQueueCommand[] = [];
  const client = {
    queue: (command: CoreQueueCommand) => {
      posted.push(command);
      if (posted.length === failOn) return Promise.reject(new Error('owner move failed'));
      return Promise.resolve({ revision: posted.length });
    },
    catalog: (_command: CoreCatalogCommand) => {
      throw new Error('order edits post queue-channel only');
    }
  } as unknown as CoreOwnerClient;
  return { client, posted };
}

describe('queue randomize posting step', () => {
  it('posts shuffle moves in target order and collects outcomes', async () => {
    const { client, posted } = stubClient();
    const draws = [0, 0];
    const outcomes = await postRandomizeMoves(client, [10, 20, 30], () => draws.shift()!);
    expect(posted).toEqual([
      { kind: 'move', id: 20, index: 0 },
      { kind: 'move', id: 30, index: 1 }
    ]);
    expect(outcomes).toEqual([{ revision: 1 }, { revision: 2 }]);
  });

  it('resolves no-op shuffles without touching the client', async () => {
    const { client, posted } = stubClient();
    await expect(postRandomizeMoves(client, [], () => 0)).resolves.toEqual([]);
    await expect(postRandomizeMoves(client, [7], () => 0)).resolves.toEqual([]);
    expect(posted).toEqual([]);
  });

  it('propagates move failures after earlier moves landed', async () => {
    const { client, posted } = failingClient(2);
    const draws = [0, 0];
    await expect(postRandomizeMoves(client, [10, 20, 30], () => draws.shift()!)).rejects.toThrow(
      'owner move failed'
    );
    expect(posted).toHaveLength(2);
  });
});

/** Deterministic PRNG for shuffle invariant cases. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Reference Fisher-Yates, independent of the seam under test. */
function referenceShuffle(ids: number[], draws: number[]): number[] {
  const order = [...ids];
  let cursor = 0;
  for (let index = order.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(draws[cursor++]! * (index + 1));
    const upper = order[index]!;
    order[index] = order[swapIndex]!;
    order[swapIndex] = upper;
  }
  return order;
}

/**
 * Core-faithful queue model: remove-then-insert at the target index with
 * the pre-remove length bound (mirrors `profile.rs` `Move`, which the
 * Svelte seam must agree with for shuffles to land).
 */
function applyCoreMove(model: number[], id: number, index: number): void {
  const at = model.indexOf(id);
  if (at === -1) throw new Error(`unknown occurrence ${String(id)}`);
  if (index >= model.length) throw new Error('move index out of range');
  model.splice(at, 1);
  model.splice(index, 0, id);
}

describe('queue randomize model invariants', () => {
  it('lands the Fisher-Yates order through posted moves for many seeds and sizes', async () => {
    for (const seed of [1, 7, 42, 1234, 99999]) {
      for (const size of [0, 1, 2, 3, 5, 10, 40]) {
        const ids = Array.from({ length: size }, (_, index) => index + 1);
        const draws: number[] = [];
        const source = mulberry32(seed);
        for (let draw = 0; draw < Math.max(size, 1); draw += 1) draws.push(source());
        let cursor = 0;
        const posted: CoreQueueCommand[] = [];
        const model = [...ids];
        const client = {
          queue: (command: CoreQueueCommand) => {
            posted.push(command);
            if (command.kind !== 'move') throw new Error('expected only move commands');
            applyCoreMove(model, command.id, command.index);
            return Promise.resolve({ revision: posted.length });
          },
          catalog: (_command: CoreCatalogCommand) => {
            throw new Error('order edits post queue-channel only');
          }
        } as unknown as CoreOwnerClient;
        const outcomes = await postRandomizeMoves(client, ids, () => draws[cursor++]!);
        expect(model).toEqual(referenceShuffle(ids, draws));
        expect(outcomes).toHaveLength(posted.length);
      }
    }
  });
});

function track(id: string): TrackItem {
  return { id, name: `${id}.mp3`, extension: 'mp3', kind: 'stream', size: 100, lastModified: 1 };
}

describe('queue replace-all composer', () => {
  it('plans removes in order then append batches in order', () => {
    const commands = planReplaceAllCommands([3, 1], [track('a'), track('b')], 'req');
    expect(commands).toHaveLength(3);
    expect(commands[0]).toEqual({ kind: 'remove', id: 3 });
    expect(commands[1]).toEqual({ kind: 'remove', id: 1 });
    const append = commands[2];
    if (append?.kind !== 'append') throw new Error('expected append');
    expect(append.sources.map((source) => source.key)).toEqual(['req/0/0', 'req/0/1']);
  });

  it('plans empty tracks to removes only and empty inputs to nothing', () => {
    expect(planReplaceAllCommands([4, 2], [])).toEqual([
      { kind: 'remove', id: 4 },
      { kind: 'remove', id: 2 }
    ]);
    expect(planReplaceAllCommands([], [])).toEqual([]);
  });

  it('rejects invalid occurrences, duplicates, and non-arrays', () => {
    expect(() => planReplaceAllCommands([0], [track('a')])).toThrow('replace-all occurrence');
    expect(() => planReplaceAllCommands([5, 5], [track('a')])).toThrow('duplicate id');
    expect(() => planReplaceAllCommands('nope' as never, [track('a')])).toThrow('expected an array');
    expect(() => planReplaceAllCommands([1], 'nope' as never)).toThrow('expected an array');
  });
});

describe('queue replace-all posting step', () => {
  it('posts removes then appends in order and collects outcomes', async () => {
    const { client, posted } = stubClient();
    const outcomes = await postReplaceAll(client, [3, 1], [track('a'), track('b')], 'req');
    expect(posted).toHaveLength(3);
    expect(posted[0]).toEqual({ kind: 'remove', id: 3 });
    expect(posted[1]).toEqual({ kind: 'remove', id: 1 });
    expect(posted[2]?.kind).toBe('append');
    expect(outcomes).toEqual([{ revision: 1 }, { revision: 2 }, { revision: 3 }]);
  });

  it('resolves empty replacements without touching the client', async () => {
    const { client, posted } = stubClient();
    await expect(postReplaceAll(client, [], [])).resolves.toEqual([]);
    expect(posted).toEqual([]);
  });

  it('propagates failures after earlier commands landed', async () => {
    const { client, posted } = failingClient(1);
    await expect(postReplaceAll(client, [3, 1], [track('a')])).rejects.toThrow('owner move failed');
    expect(posted).toHaveLength(1);
  });
});
