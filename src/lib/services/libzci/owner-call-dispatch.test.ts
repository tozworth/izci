import { describe, expect, it } from 'vitest';
import type { CoreOwnerClient } from './owner-client';
import { executeOwnerCall, type OwnerCall } from './owner-call-dispatch';

/** Stub owner client: records routed calls, returns canned results. */
function stubClient() {
  const calls: { method: string; args: unknown[] }[] = [];
  const record = (method: string, args: unknown[], result: unknown) => {
    calls.push({ method, args });
    return Promise.resolve(result);
  };
  const client = {
    beginScan: (root: number) => record('beginScan', [root], { token: 't', root: { id: root } }),
    cancelScan: (token: string) => record('cancelScan', [token], undefined),
    finishScan: (token: string) => record('finishScan', [token], { root: 1, entries: 0, added: 0, removed: 0 }),
    queryLyrics: (media: number) => record('queryLyrics', [media], null),
    queryArtwork: (media: number) => record('queryArtwork', [media], null),
    queryRendition: (media: number, kind: string, maxEdge: number) =>
      record('queryRendition', [media, kind, maxEdge], { kind }),
    queryCatalog: (query: unknown) => record('queryCatalog', [query], { rows: [] }),
    queryGroups: (by: string, query: unknown) => record('queryGroups', [by, query], { groups: [] }),
    queryBookmarks: (media: number, subsong: number | null) => record('queryBookmarks', [media, subsong], []),
    queryImageSequence: (query: unknown) => record('queryImageSequence', [query], { frames: [] })
  } as unknown as CoreOwnerClient;
  return { client, calls };
}

describe('owner-call executor', () => {
  it('routes scan calls with root and token arguments', async () => {
    const { client, calls } = stubClient();
    await executeOwnerCall(client, { method: 'beginScan', root: 7 });
    await executeOwnerCall(client, { method: 'cancelScan', token: 'tok-1' });
    await executeOwnerCall(client, { method: 'finishScan', token: 'tok-2' });
    expect(calls).toEqual([
      { method: 'beginScan', args: [7] },
      { method: 'cancelScan', args: ['tok-1'] },
      { method: 'finishScan', args: ['tok-2'] }
    ]);
  });

  it('routes details queries with media, kind, and edge arguments', async () => {
    const { client, calls } = stubClient();
    await executeOwnerCall(client, { method: 'queryLyrics', media: 11 });
    await executeOwnerCall(client, { method: 'queryArtwork', media: 12 });
    await executeOwnerCall(client, { method: 'queryRendition', media: 13, kind: 'artwork', maxEdge: 512 });
    expect(calls).toEqual([
      { method: 'queryLyrics', args: [11] },
      { method: 'queryArtwork', args: [12] },
      { method: 'queryRendition', args: [13, 'artwork', 512] }
    ]);
  });

  it('routes browsing and entry reads with query arguments', async () => {
    const { client, calls } = stubClient();
    const page = { collection: 'library' as const, search: '', sort: 'title' as const, descending: false, offset: 0, limit: 10 };
    await executeOwnerCall(client, { method: 'queryCatalog', query: page });
    await executeOwnerCall(client, { method: 'queryGroups', by: 'artist', query: page });
    await executeOwnerCall(client, { method: 'queryBookmarks', media: 21, subsong: 2 });
    await executeOwnerCall(client, { method: 'queryImageSequence', query: page });
    expect(calls).toEqual([
      { method: 'queryCatalog', args: [page] },
      { method: 'queryGroups', args: ['artist', page] },
      { method: 'queryBookmarks', args: [21, 2] },
      { method: 'queryImageSequence', args: [page] }
    ]);
  });

  it('returns the owner result to the caller', async () => {
    const { client } = stubClient();
    await expect(executeOwnerCall(client, { method: 'queryLyrics', media: 11 })).resolves.toBeNull();
    await expect(executeOwnerCall(client, { method: 'beginScan', root: 7 })).resolves.toMatchObject({ token: 't' });
  });

  it('rejects unknown call shapes without touching the client', async () => {
    const { client, calls } = stubClient();
    await expect(executeOwnerCall(client, { method: 'reopen' } as never as OwnerCall)).rejects.toThrow('owner call');
    expect(calls).toEqual([]);
  });
});
