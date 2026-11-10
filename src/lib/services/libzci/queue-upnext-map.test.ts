import { describe, expect, it } from 'vitest';
import { planUpNextBatch, planUpNextCommand, postUpNextBatch, postUpNextCommand } from './queue-upnext-map';
import type { CoreCatalogCommand } from './catalog-commands';
import type { CoreOwnerClient } from './owner-client';
import type { CoreQueueCommand } from './queue-commands';

describe('up-next queueing intent map', () => {
  it('maps queueNext to an up_next command', () => {
    expect(planUpNextCommand({ action: 'queueNext', occurrence: 7 })).toEqual({ kind: 'up_next', id: 7 });
  });

  it('maps clearQueued to clear_up_next', () => {
    expect(planUpNextCommand({ action: 'clearQueued' })).toEqual({ kind: 'clear_up_next' });
  });

  it('maps a batch to one command per occurrence in order', () => {
    expect(planUpNextBatch([3, 1, 2])).toEqual([
      { kind: 'up_next', id: 3 },
      { kind: 'up_next', id: 1 },
      { kind: 'up_next', id: 2 }
    ]);
  });

  it('rejects invalid occurrences and empty batches', () => {
    expect(() => planUpNextCommand({ action: 'queueNext', occurrence: 0 })).toThrow('occurrence');
    expect(() => planUpNextCommand({ action: 'queueNext', occurrence: -5 })).toThrow('occurrence');
    expect(() => planUpNextBatch([])).toThrow('non-empty');
    expect(() => planUpNextBatch([1, 0])).toThrow('occurrence');
  });

  it('rejects unknown intents', () => {
    expect(() => planUpNextCommand({ action: 'shuffle' } as never)).toThrow('up-next intent');
  });
});

/** Stub owner client: records queue commands, refuses the catalog channel. */
function stubClient(failOn = -1) {
  const posted: CoreQueueCommand[] = [];
  const client = {
    queue: (command: CoreQueueCommand) => {
      posted.push(command);
      if (posted.length === failOn) return Promise.reject(new Error('owner queue failed'));
      return Promise.resolve({ revision: posted.length });
    },
    catalog: (_command: CoreCatalogCommand) => {
      throw new Error('up-next posts queue-channel only');
    }
  } as unknown as CoreOwnerClient;
  return { client, posted };
}

describe('up-next queueing posting steps', () => {
  it('posts single intents to the queue channel and returns the outcome', async () => {
    const { client, posted } = stubClient();
    const queueOutcome = await postUpNextCommand(client, { action: 'queueNext', occurrence: 7 });
    const clearOutcome = await postUpNextCommand(client, { action: 'clearQueued' });
    expect(posted).toEqual([{ kind: 'up_next', id: 7 }, { kind: 'clear_up_next' }]);
    expect(queueOutcome).toEqual({ revision: 1 });
    expect(clearOutcome).toEqual({ revision: 2 });
  });

  it('posts multi-add batches one command per occurrence in add order', async () => {
    const { client, posted } = stubClient();
    const outcomes = await postUpNextBatch(client, [3, 1, 2]);
    expect(posted).toEqual([
      { kind: 'up_next', id: 3 },
      { kind: 'up_next', id: 1 },
      { kind: 'up_next', id: 2 }
    ]);
    expect(outcomes).toEqual([{ revision: 1 }, { revision: 2 }, { revision: 3 }]);
  });

  it('validates before posting anything', async () => {
    const { client, posted } = stubClient();
    await expect(postUpNextCommand(client, { action: 'queueNext', occurrence: 0 })).rejects.toThrow('occurrence');
    await expect(postUpNextCommand(client, { action: 'shuffle' } as never)).rejects.toThrow('up-next intent');
    await expect(postUpNextBatch(client, [])).rejects.toThrow('non-empty');
    expect(posted).toEqual([]);
  });

  it('propagates batch failures after earlier entries landed', async () => {
    const { client, posted } = stubClient(2);
    await expect(postUpNextBatch(client, [3, 1, 2])).rejects.toThrow('owner queue failed');
    expect(posted).toHaveLength(2);
  });
});
