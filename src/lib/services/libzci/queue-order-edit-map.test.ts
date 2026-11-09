import { describe, expect, it } from 'vitest';
import { planOrderEditCommand, postOrderEditCommand } from './queue-order-edit-map';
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
