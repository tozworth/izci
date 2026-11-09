import { describe, expect, it } from 'vitest';
import { CATALOG_MAX_REMOVE_BATCH, type CoreCatalogCommand } from './catalog-commands';
import { postRemoveMediaBatches, splitRemoveMediaBatches } from './remove-batch';
import type { CoreOwnerClient } from './owner-client';
import type { CoreQueueCommand } from './queue-commands';

describe('remove batch splitter', () => {
  it('passes a small delete through as one validated command', () => {
    expect(splitRemoveMediaBatches([3, 1, 2])).toEqual([{ kind: 'remove', media: [3, 1, 2] }]);
  });

  it('splits an oversized delete into 256-capped batches in order', () => {
    const total = CATALOG_MAX_REMOVE_BATCH + 1;
    const ids = Array.from({ length: total }, (_, index) => index + 1);
    const batches = splitRemoveMediaBatches(ids);
    expect(batches).toHaveLength(2);
    expect(batches[0]).toEqual({
      kind: 'remove',
      media: Array.from({ length: CATALOG_MAX_REMOVE_BATCH }, (_, index) => index + 1)
    });
    expect(batches[1]).toEqual({ kind: 'remove', media: [total] });
  });

  it('rejects empty deletes and invalid ids', () => {
    expect(() => splitRemoveMediaBatches([])).toThrow('1..256');
    expect(() => splitRemoveMediaBatches([1, 0])).toThrow('media id');
    expect(() => splitRemoveMediaBatches([1, -4])).toThrow('media id');
  });
});

/** Stub owner client: records catalog commands, refuses the queue channel. */
function stubClient(failOn = -1) {
  const posted: CoreCatalogCommand[] = [];
  const client = {
    queue: (_command: CoreQueueCommand) => {
      throw new Error('remove posts catalog-channel only');
    },
    catalog: (command: CoreCatalogCommand) => {
      posted.push(command);
      if (posted.length === failOn) return Promise.reject(new Error('owner remove failed'));
      return Promise.resolve({ removed: posted.length, revision: posted.length });
    }
  } as unknown as CoreOwnerClient;
  return { client, posted };
}

describe('remove batch posting', () => {
  it('posts one batch to the catalog channel and collects the outcome', async () => {
    const { client, posted } = stubClient();
    const outcomes = await postRemoveMediaBatches(client, [3, 1, 2]);
    expect(posted).toEqual([{ kind: 'remove', media: [3, 1, 2] }]);
    expect(outcomes).toHaveLength(1);
  });

  it('posts oversized deletes batch by batch in selection order', async () => {
    const { client, posted } = stubClient();
    const total = CATALOG_MAX_REMOVE_BATCH + 1;
    const ids = Array.from({ length: total }, (_, index) => index + 1);
    const outcomes = await postRemoveMediaBatches(client, ids);
    expect(posted).toHaveLength(2);
    expect(posted[0]).toEqual({
      kind: 'remove',
      media: Array.from({ length: CATALOG_MAX_REMOVE_BATCH }, (_, index) => index + 1)
    });
    expect(posted[1]).toEqual({ kind: 'remove', media: [total] });
    expect(outcomes).toHaveLength(2);
  });

  it('validates before posting anything', async () => {
    const { client, posted } = stubClient();
    await expect(postRemoveMediaBatches(client, [])).rejects.toThrow('1..256');
    await expect(postRemoveMediaBatches(client, [1, 0])).rejects.toThrow('media id');
    expect(posted).toEqual([]);
  });

  it('propagates batch failures after earlier batches landed', async () => {
    const { client, posted } = stubClient(2);
    const total = CATALOG_MAX_REMOVE_BATCH + 1;
    const ids = Array.from({ length: total }, (_, index) => index + 1);
    await expect(postRemoveMediaBatches(client, ids)).rejects.toThrow('owner remove failed');
    expect(posted).toHaveLength(2);
  });
});
