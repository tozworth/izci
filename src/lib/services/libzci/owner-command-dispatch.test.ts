import { describe, expect, it } from 'vitest';
import type { CoreCatalogCommand } from './catalog-commands';
import type { CoreOwnerClient } from './owner-client';
import type { CoreQueueCommand } from './queue-commands';
import { executeOwnerCommand, routeOwnerCommand, type OwnerCommand } from './owner-command-dispatch';

/** Stub owner client: records channeled commands, returns canned outcomes. */
function stubClient() {
  const calls: { channel: string; command: unknown }[] = [];
  const client = {
    queue: (command: CoreQueueCommand) => {
      calls.push({ channel: 'queue', command });
      return Promise.resolve({ duplicate: false, appended: [], revision: 1, load: null, stop: false });
    },
    catalog: (command: CoreCatalogCommand) => {
      calls.push({ channel: 'catalog', command });
      return Promise.resolve({ duplicate: false, revision: 1, media: [], bookmark: null, root: null, scan: null });
    }
  } as unknown as CoreOwnerClient;
  return { client, calls };
}

describe('owner-command router', () => {
  it('routes queue-channel commands, including catalog-sounding ones', () => {
    expect(routeOwnerCommand({ kind: 'play', id: 1 })).toBe('queue');
    expect(routeOwnerCommand({ kind: 'next', ended: false })).toBe('queue');
    expect(routeOwnerCommand({ kind: 'settings', settings: undefined as never })).toBe('queue');
    expect(routeOwnerCommand({ kind: 'checkpoint', position_seconds: 1, subsong: null })).toBe('queue');
    expect(routeOwnerCommand({ kind: 'volume', volume: 0.5 })).toBe('queue');
    expect(routeOwnerCommand({ kind: 'mute', mute: true })).toBe('queue');
  });

  it('routes the remove collision by shape, never by kind alone', () => {
    expect(routeOwnerCommand({ kind: 'remove', id: 4 })).toBe('queue');
    expect(routeOwnerCommand({ kind: 'remove', media: [4] })).toBe('catalog');
  });

  it('routes catalog-channel commands', () => {
    expect(routeOwnerCommand({ kind: 'favorite', media: 7, subsong: null, favorite: true })).toBe('catalog');
    expect(routeOwnerCommand({ kind: 'rate', media: 7, subsong: null, rating: 8 })).toBe('catalog');
    expect(routeOwnerCommand({ kind: 'root', root: undefined as never })).toBe('catalog');
  });

  it('refuses worker-owned and unknown shapes', () => {
    expect(() => routeOwnerCommand({ kind: 'finish_scan', token: 't' })).toThrow('finishScan helper');
    expect(() => routeOwnerCommand({ kind: 'reorder' } as never as OwnerCommand)).toThrow('Invalid owner command');
  });
});

describe('owner-command executor', () => {
  it('posts each command to its routed channel', async () => {
    const { client, calls } = stubClient();
    const play = { kind: 'play', id: 2 } as CoreQueueCommand;
    const favorite = { kind: 'favorite', media: 7, subsong: null, favorite: false } as CoreCatalogCommand;
    await executeOwnerCommand(client, play);
    await executeOwnerCommand(client, favorite);
    expect(calls).toEqual([
      { channel: 'queue', command: play },
      { channel: 'catalog', command: favorite }
    ]);
  });

  it('rejects worker-owned commands without touching the client', async () => {
    const { client, calls } = stubClient();
    await expect(executeOwnerCommand(client, { kind: 'finish_scan', token: 't' })).rejects.toThrow(
      'finishScan helper'
    );
    expect(calls).toEqual([]);
  });
});
