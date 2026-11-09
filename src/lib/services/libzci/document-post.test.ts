import { describe, expect, it } from 'vitest';
import type { CoreCatalogCommand } from './catalog-commands';
import type { DocumentDispatch } from './document-dispatch';
import { postDocumentDispatch } from './document-post';
import type { CoreOwnerClient } from './owner-client';
import type { CoreQueueCommand } from './queue-commands';

/** Stub owner client: records posted commands, returns canned outcomes. */
function stubClient(failOn = -1) {
  const posted: unknown[] = [];
  const client = {
    queue: (command: CoreQueueCommand) => {
      posted.push(command);
      if (posted.length === failOn) return Promise.reject(new Error('owner write failed'));
      return Promise.resolve({ channel: 'queue' });
    },
    catalog: (command: CoreCatalogCommand) => {
      posted.push(command);
      if (posted.length === failOn) return Promise.reject(new Error('owner write failed'));
      return Promise.resolve({ channel: 'catalog' });
    }
  } as unknown as CoreOwnerClient;
  return { client, posted };
}

const checkpoint = { kind: 'checkpoint', position_seconds: 12.5, subsong: null } as CoreQueueCommand;
const advance = { kind: 'next', ended: true } as CoreQueueCommand;

function dispatchWith(commands: CoreQueueCommand[]): DocumentDispatch {
  return { commands, load: null, restoreAction: 'wait' };
}

describe('document-dispatch posting step', () => {
  it('posts commands in dispatch order and returns outcomes', async () => {
    const { client, posted } = stubClient();
    const outcomes = await postDocumentDispatch(client, dispatchWith([checkpoint, advance]));
    expect(posted).toEqual([checkpoint, advance]);
    expect(outcomes).toEqual([{ channel: 'queue' }, { channel: 'queue' }]);
  });

  it('resolves immediately for empty dispatches without touching the client', async () => {
    const { client, posted } = stubClient();
    await expect(postDocumentDispatch(client, dispatchWith([]))).resolves.toEqual([]);
    expect(posted).toEqual([]);
  });

  it('never posts the transport load to the owner channel', async () => {
    const { client, posted } = stubClient();
    const withLoad: DocumentDispatch = {
      commands: [checkpoint],
      load: { id: 'track-1', file: null, occurrence: 1 } as never,
      restoreAction: 'play'
    };
    await postDocumentDispatch(client, withLoad);
    expect(posted).toEqual([checkpoint]);
  });

  it('propagates owner failures after earlier posts landed', async () => {
    const { client, posted } = stubClient(2);
    await expect(postDocumentDispatch(client, dispatchWith([checkpoint, advance]))).rejects.toThrow(
      'owner write failed'
    );
    expect(posted).toEqual([checkpoint, advance]);
  });
});
