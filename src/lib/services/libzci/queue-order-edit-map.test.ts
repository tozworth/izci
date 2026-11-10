import { describe, expect, it } from 'vitest';
import {
  planOrderEditCommand,
  planRandomizeMoves,
  postOrderEditCommand,
  postRandomizeMoves
} from './queue-order-edit-map';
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
