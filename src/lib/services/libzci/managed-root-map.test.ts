import { describe, expect, it } from 'vitest';
import type { CoreSourceReference } from './queue-snapshot';
import { planRootCommand, postRootCommand } from './managed-root-map';
import type { CoreCatalogCommand } from './catalog-commands';
import type { CoreOwnerClient } from './owner-client';
import type { CoreQueueCommand } from './queue-commands';

function source(overrides: Partial<CoreSourceReference> = {}): CoreSourceReference {
  return {
    key: 'cap/abc',
    kind: 'browser_handle',
    locator: 'cap/abc',
    display_path: '/music',
    ...overrides
  };
}

describe('managed-root intent dispatcher', () => {
  it('maps addRoot with launch mode opting into startup scans', () => {
    const command = planRootCommand({
      action: 'addRoot',
      input: { source: source(), libraryMode: 'launch', verifyAddedFiles: true }
    });
    expect(command.kind).toBe('root');
    if (command.kind !== 'root') throw new Error('expected root');
    expect(command.root.settings.scan_on_launch).toBe(true);
    expect(command.root.settings.verify_unknown).toBe(true);
    expect(command.root.source).toEqual(source());
  });

  it('maps addRoot with manual mode staying out of startup scans', () => {
    const command = planRootCommand({
      action: 'addRoot',
      input: { source: source(), libraryMode: 'manual', verifyAddedFiles: false }
    });
    if (command.kind !== 'root') throw new Error('expected root');
    expect(command.root.settings.scan_on_launch).toBe(false);
    expect(command.root.settings.verify_unknown).toBe(false);
  });

  it('maps removeRoot to remove_root', () => {
    expect(planRootCommand({ action: 'removeRoot', rootId: 12 })).toEqual({ kind: 'remove_root', root: 12 });
  });

  it('rejects invalid roots', () => {
    expect(() =>
      planRootCommand({ action: 'addRoot', input: { source: source({ key: '' }), libraryMode: null, verifyAddedFiles: false } })
    ).toThrow();
    expect(() => planRootCommand({ action: 'removeRoot', rootId: 0 })).toThrow('managed root id');
  });

  it('rejects unknown intents', () => {
    expect(() => planRootCommand({ action: 'rescan' } as never)).toThrow('managed-root intent');
  });
});

/** Stub owner client: records catalog commands, refuses the queue channel. */
function stubClient() {
  const posted: CoreCatalogCommand[] = [];
  const client = {
    queue: (_command: CoreQueueCommand) => {
      throw new Error('roots post catalog-channel only');
    },
    catalog: (command: CoreCatalogCommand) => {
      posted.push(command);
      return Promise.resolve({ revision: posted.length });
    }
  } as unknown as CoreOwnerClient;
  return { client, posted };
}

describe('managed-root posting step', () => {
  it('posts addRoot and removeRoot to the catalog channel', async () => {
    const { client, posted } = stubClient();
    const addOutcome = await postRootCommand(client, {
      action: 'addRoot',
      input: { source: source(), libraryMode: 'launch', verifyAddedFiles: true }
    });
    const removeOutcome = await postRootCommand(client, { action: 'removeRoot', rootId: 12 });
    expect(posted).toHaveLength(2);
    expect(posted[0]?.kind).toBe('root');
    expect(posted[1]).toEqual({ kind: 'remove_root', root: 12 });
    expect(addOutcome).toEqual({ revision: 1 });
    expect(removeOutcome).toEqual({ revision: 2 });
  });

  it('validates before posting anything', async () => {
    const { client, posted } = stubClient();
    await expect(postRootCommand(client, { action: 'removeRoot', rootId: 0 })).rejects.toThrow('managed root id');
    await expect(postRootCommand(client, { action: 'rescan' } as never)).rejects.toThrow('managed-root intent');
    expect(posted).toEqual([]);
  });
});
