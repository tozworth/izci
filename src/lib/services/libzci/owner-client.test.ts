import { describe, expect, it, vi } from 'vitest';
import { CATALOG_ALL_MAX_PAGES, CoreOwnerClient, OWNER_MAX_IN_FLIGHT, type OwnerOutgoingMessage } from './owner-client';
import { createCoreCatalogFacade } from './catalog-facade';
import { createCoreQueueFacade } from './queue-facade';
import { get } from 'svelte/store';
import type { CoreCatalogPage } from './catalog-snapshot';
import type { CoreProfileQueueState } from './queue-snapshot';

function profile(revision: number): CoreProfileQueueState {
  return {
    revision,
    catalog_revision: revision,
    sources: [{ key: 'a', kind: 'browser_handle', locator: 'fs:a', display_path: '/music/one.mp3' }],
    queue: { items: [{ id: 1, source_key: 'a', subsong: null }], current: 1, up_next: [] },
    position_seconds: 0
  };
}

describe('core owner client', () => {
  it('tracks access and scan observations from snapshots', () => {
    const scans: unknown[] = [];
    const scanClient = new CoreOwnerClient({ post: () => undefined, onScan: (scan) => scans.push(scan) });
    expect(scanClient.scan).toBeNull();
    scanClient.handleMessage({ type: 'snapshot', profile: profile(1) });
    expect(scanClient.scan).toBeNull();
    expect(scans).toHaveLength(0);
    const observation = { state: 'scanning' as const, root: 3, visited: 10, accepted: 2, ignored: 1, detail: 'run' };
    scanClient.handleMessage({ type: 'snapshot', profile: profile(2), scan: observation });
    expect(scanClient.scan).toEqual(observation);
    expect(scans).toEqual([observation]);
    expect(() =>
      scanClient.handleMessage({ type: 'snapshot', profile: profile(3), scan: { ...observation, state: 'bogus' as never } })
    ).toThrow();
  });

  it('prefixes request ids with the observed revision once snapshots arrive', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const facade = createCoreQueueFacade();
    const client = new CoreOwnerClient({
      post: (message) => posted.push(message),
      queueFacade: facade
    });
    const before = client.queue({ kind: 'clear_up_next' }, 'before');
    const beforeRequest = (posted[0] as { request: string }).request;
    expect(beforeRequest.includes(':')).toBe(false);
    client.handleMessage({ type: 'result', request: beforeRequest, value: { duplicate: false, appended: [], revision: 1, load: null, stop: false } });
    await expect(before).resolves.toBeDefined();

    client.handleMessage({ type: 'snapshot', profile: profile(4) });
    const after = client.queue({ kind: 'clear_up_next' }, 'after');
    const afterRequest = (posted[1] as { request: string }).request;
    expect(afterRequest.startsWith('4:')).toBe(true);
    expect(afterRequest.endsWith('/after')).toBe(true);
    client.handleMessage({ type: 'result', request: afterRequest, value: { duplicate: false, appended: [], revision: 5, load: null, stop: false } });
    await expect(after).resolves.toBeDefined();
  });

  it('tracks access strings from snapshots', () => {
    const accesses: string[] = [];
    const client = new CoreOwnerClient({
      post: () => undefined,
      onAccess: (access) => accesses.push(access)
    });
    expect(client.access).toBe('');
    client.handleMessage({ type: 'snapshot', profile: profile(1) });
    expect(client.access).toBe('');
    expect(accesses).toHaveLength(0);
    client.handleMessage({ type: 'snapshot', profile: profile(2), access: 'checking' });
    expect(client.access).toBe('checking');
    client.handleMessage({ type: 'snapshot', profile: profile(3), access: 'granted' });
    expect(client.access).toBe('granted');
    expect(accesses).toEqual(['checking', 'granted']);
  });

  it('multiplexes queue results and feeds the facade from snapshots', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const facade = createCoreQueueFacade();
    const errors: Error[] = [];
    const client = new CoreOwnerClient({
      post: (message) => posted.push(message),
      queueFacade: facade,
      onError: (error) => errors.push(error)
    });

    const pending = client.queue({ kind: 'clear_up_next' }, 'test');
    expect(posted).toHaveLength(1);
    expect(posted[0].type).toBe('queue');
    expect((posted[0] as { request: string }).request.endsWith('/test')).toBe(true);
    expect(client.pending).toBe(1);

    // Snapshots apply through the facade revision guard.
    client.handleMessage({ type: 'snapshot', profile: profile(4) });
    expect(get(facade.revision)).toBe(4);
    client.handleMessage({ type: 'snapshot', profile: profile(3) });
    expect(get(facade.revision)).toBe(4);

    // Unknown result ids stay harmless; the pending request is unaffected.
    client.handleMessage({ type: 'result', request: 'stale', value: null });
    expect(client.pending).toBe(1);

    client.handleMessage({
      type: 'result',
      request: (posted[0] as { request: string }).request,
      value: { duplicate: false, appended: [], revision: 5, load: null, stop: false }
    });
    await expect(pending).resolves.toEqual({
      duplicate: false,
      appended: [],
      revision: 5,
      load: null,
      stop: false
    });
    expect(client.pending).toBe(0);

    client.handleMessage({ type: 'error', detail: 'owner hiccup' });
    expect(errors).toHaveLength(1);
  });

  it('rejects results with errors and enforces the in-flight budget', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const failing = client.queue({ kind: 'clear_up_next' }, 'fail');
    client.handleMessage({ type: 'result', request: (posted[0] as { request: string }).request, error: 'queue full' });
    await expect(failing).rejects.toThrow('queue full');

    // Fill the budget with never-resolved requests, then overflow once.
    const pendings: Array<Promise<unknown>> = [];
    for (let index = 0; index < OWNER_MAX_IN_FLIGHT; index += 1) {
      pendings.push(client.queue({ kind: 'clear_up_next' }, `fill-${index}`).catch(() => null));
    }
    expect(client.pending).toBe(OWNER_MAX_IN_FLIGHT);
    expect(() => client.queue({ kind: 'clear_up_next' }, 'overflow')).toThrow(
      'Owner request budget exhausted'
    );
    client.close('owner lost');
    await Promise.all(pendings);
    expect(client.pending).toBe(0);
  });

  it('rejects all outstanding requests on close', async () => {    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const first = client.queue({ kind: 'clear_up_next' }, 'a');
    const second = client.queue({ kind: 'clear_up_next' }, 'b');
    expect(client.pending).toBe(2);
    client.close('owner lost');
    await expect(first).rejects.toThrow('owner lost');
    await expect(second).rejects.toThrow('owner lost');
    expect(client.pending).toBe(0);
    expect(vi.fn()).toBeDefined();
  });

  it('rejects malformed worker outcomes before they reach callers', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const facade = createCoreCatalogFacade();
    const client = new CoreOwnerClient({
      post: (message) => posted.push(message),
      catalogFacade: facade
    });
    const badQueue = client.queue({ kind: 'clear_up_next' }, 'bad-queue');
    client.handleMessage({
      type: 'result',
      request: (posted[0] as { request: string }).request,
      value: { duplicate: false, appended: [0], revision: 5, load: null, stop: false }
    });
    await expect(badQueue).rejects.toThrow('appended');

    const badCatalog = client.catalog({ kind: 'favorite', media: 7, subsong: null, favorite: true }, 'bad-catalog');
    client.handleMessage({
      type: 'result',
      request: (posted[1] as { request: string }).request,
      value: { duplicate: false, revision: 9, media: [0], bookmark: null, root: null, scan: null }
    });
    await expect(badCatalog).rejects.toThrow('media');

    const badIngest = client.ingest([new File(['audio'], 'one.mp3')], [], false, 'bad-ingest');
    client.handleMessage({
      type: 'result',
      request: (posted[2] as { request: string }).request,
      value: { duplicate: false, appended: [], revision: -1, load: null, stop: false }
    });
    await expect(badIngest).rejects.toThrow('revision');

    const badPage = client.queryCatalog(
      { collection: 'library', search: '', sort: 'title', descending: false, offset: 0, limit: 10 },
      'bad-page'
    );
    client.handleMessage({
      type: 'result',
      request: (posted[3] as { request: string }).request,
      value: { revision: 2, total: 1, rows: [{ id: 0 }] }
    });
    await expect(badPage).rejects.toThrow('row id');
    expect(get(facade.view)).toBeNull();
  });

  it('reads lyric documents through the lyrics channel', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const document = { raw: '[00:01.00] hi', plain: 'hi', lines: [{ time_ms: 1000, text: 'hi' }], offset_ms: 0 };
    const pending = client.queryLyrics(7, 'lyrics');
    expect(posted[0]).toMatchObject({ type: 'lyrics', media: 7 });
    client.handleMessage({
      type: 'result',
      request: (posted[0] as { request: string }).request,
      value: document
    });
    await expect(pending).resolves.toEqual(document);

    const missing = client.queryLyrics(9, 'lyrics-missing');
    client.handleMessage({
      type: 'result',
      request: (posted[1] as { request: string }).request,
      value: null
    });
    await expect(missing).resolves.toBeNull();

    const bad = client.queryLyrics(11, 'lyrics-bad');
    client.handleMessage({
      type: 'result',
      request: (posted[2] as { request: string }).request,
      value: { raw: 1 }
    });
    await expect(bad).rejects.toThrow();
    await expect(client.queryLyrics(0, 'lyrics-zero')).rejects.toThrow('Invalid lyric media');
  });

  it('reads encoded artwork through the artwork channel', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const cover = { info: { mime: 'image/png', picture_type: 3, bytes: 3 }, bytes: new Uint8Array([1, 2, 3]) };
    const pending = client.queryArtwork(7, 'artwork');
    expect(posted[0]).toMatchObject({ type: 'artwork', media: 7 });
    client.handleMessage({
      type: 'result',
      request: (posted[0] as { request: string }).request,
      value: cover
    });
    await expect(pending).resolves.toMatchObject({ info: { mime: 'image/png' } });

    const missing = client.queryArtwork(9, 'artwork-missing');
    client.handleMessage({
      type: 'result',
      request: (posted[1] as { request: string }).request,
      value: null
    });
    await expect(missing).resolves.toBeNull();

    const bad = client.queryArtwork(11, 'artwork-bad');
    client.handleMessage({
      type: 'result',
      request: (posted[2] as { request: string }).request,
      value: { info: { mime: '', picture_type: 3, bytes: 3 }, bytes: new Uint8Array([1, 2, 3]) }
    });
    await expect(bad).rejects.toThrow('mime');
    await expect(client.queryArtwork(0, 'artwork-zero')).rejects.toThrow('Invalid artwork media');
  });

  it('renders bounded PNG renditions through the rendition channel', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const rendition = {
      facts: null,
      rendition: { width: 256, height: 128, mime: 'image/png', bytes: 3 },
      metadata: null,
      png: new Uint8Array([1, 2, 3])
    };
    const pending = client.queryRendition(7, 'artwork', 512, 'rendition');
    expect(posted[0]).toMatchObject({ type: 'rendition', media: 7, kind: 'artwork', max_edge: 512 });
    client.handleMessage({
      type: 'result',
      request: (posted[0] as { request: string }).request,
      value: rendition
    });
    await expect(pending).resolves.toMatchObject({ rendition: { width: 256 } });

    const bad = client.queryRendition(11, 'artwork', 512, 'rendition-bad');
    client.handleMessage({
      type: 'result',
      request: (posted[1] as { request: string }).request,
      value: { ...rendition, png: 'x' }
    });
    await expect(bad).rejects.toThrow('bytes');
    await expect(client.queryRendition(0, 'artwork', 512, 'rendition-zero')).rejects.toThrow('Invalid rendition media');
    await expect(client.queryRendition(7, 'tape' as never, 512, 'rendition-kind')).rejects.toThrow();
    await expect(client.queryRendition(7, 'artwork', 0, 'rendition-edge')).rejects.toThrow();
  });

  it('rejects malformed snapshot profiles before facades update', () => {
    const facade = createCoreQueueFacade();
    const client = new CoreOwnerClient({ post: () => undefined, queueFacade: facade });
    client.handleMessage({ type: 'snapshot', profile: profile(4) });
    expect(get(facade.revision)).toBe(4);
    expect(() =>
      client.handleMessage({ type: 'snapshot', profile: { ...profile(5), revision: -1 } })
    ).toThrow('revision');
    expect(get(facade.revision)).toBe(4);
  });

  it('multiplexes catalog mutations through the shared budget', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const pending = client.catalog({ kind: 'favorite', media: 7, subsong: null, favorite: true }, 'fav');
    expect(posted).toHaveLength(1);
    expect(posted[0].type).toBe('catalog');
    expect((posted[0] as { request: string }).request.endsWith('/fav')).toBe(true);
    expect(client.pending).toBe(1);

    client.handleMessage({
      type: 'result',
      request: (posted[0] as { request: string }).request,
      value: { duplicate: false, revision: 9, media: [7], bookmark: null, root: null, scan: null }
    });
    await expect(pending).resolves.toEqual({
      duplicate: false,
      revision: 9,
      media: [7],
      bookmark: null,
      root: null,
      scan: null
    });

    // Queue and catalog share the 32-request budget.
    const pendings: Array<Promise<unknown>> = [];
    for (let index = 0; index < OWNER_MAX_IN_FLIGHT; index += 1) {
      const command =
        index % 2 === 0
          ? client.queue({ kind: 'clear_up_next' }, `q-${index}`)
          : client.catalog({ kind: 'remove', media: [index + 1] }, `c-${index}`);
      pendings.push(command.catch(() => null));
    }
    expect(client.pending).toBe(OWNER_MAX_IN_FLIGHT);
    expect(() => client.catalog({ kind: 'remove', media: [1] }, 'overflow')).toThrow(
      'Owner request budget exhausted'
    );
    client.close('owner lost');
    await Promise.all(pendings);
    expect(client.pending).toBe(0);
  });

  it('queries catalog pages into the catalog facade', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const catalogFacade = createCoreCatalogFacade();
    const client = new CoreOwnerClient({
      post: (message) => posted.push(message),
      catalogFacade
    });
    const page: CoreCatalogPage = {
      revision: 21,
      total: 1,
      rows: [
        {
          id: 1,
          kind: 'audio',
          in_library: true,
          source: { key: 'a', kind: 'browser_handle', locator: 'fs:a', display_path: '/music/one.mp3' },
          metadata: { title: 'One', artist: 'Artist', album: 'Album', duration_seconds: 180 },
          facts: { favorite: true, rating: 8, play_count: 2, last_played_ms: null }
        }
      ]
    };
    const pending = client.queryCatalog({ collection: 'library', search: '', sort: 'title', descending: false, offset: 0, limit: 100 }, 'lib');
    expect(posted).toHaveLength(1);
    expect(posted[0].type).toBe('catalog_query');
    client.handleMessage({ type: 'result', request: (posted[0] as { request: string }).request, value: page });
    await expect(pending).resolves.toEqual(page);
    expect(get(catalogFacade.revision)).toBe(21);
    expect(get(catalogFacade.view)?.rows[0].rating).toBe(4);

    // Late pages with stale revisions stay harmless through the facade guard.
    const stale = client.queryCatalog({ collection: 'library', search: '', sort: 'title', descending: false, offset: 0, limit: 100 }, 'stale');
    client.handleMessage({ type: 'result', request: (posted[1] as { request: string }).request, value: { ...page, revision: 20, total: 99 } });
    await stale;
    expect(get(catalogFacade.revision)).toBe(21);
    expect(get(catalogFacade.view)?.total).toBe(1);
  });

  describe('paged catalog reads', () => {
    function catalogRow(id: number): CoreCatalogPage['rows'][number] {
      return {
        id,
        kind: 'audio',
        in_library: true,
        source: { key: `k-${id}`, kind: 'browser_handle', locator: `fs:k-${id}`, display_path: `/music/${id}.mp3` },
        metadata: { title: `Track ${id}`, artist: 'Artist', album: '', duration_seconds: null },
        facts: { favorite: false, rating: 0, play_count: 0, last_played_ms: null }
      };
    }

    function page(revision: number, total: number, ids: number[]): CoreCatalogPage {
      return { revision, total, rows: ids.map(catalogRow) };
    }

    function requestOf(posted: OwnerOutgoingMessage[], index: number): string {
      return (posted[index] as unknown as { request: string }).request;
    }

    /** Answer the latest posted request, then yield so the client posts the next page. */
    async function answerLatest(
      client: CoreOwnerClient,
      posted: OwnerOutgoingMessage[],
      value: CoreCatalogPage | { error: string }
    ): Promise<void> {
      const request = requestOf(posted, posted.length - 1);
      if ('error' in value) {
        client.handleMessage({ type: 'result', request, error: value.error });
      } else {
        client.handleMessage({ type: 'result', request, value });
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    function baseQuery(limit: number) {
      return { collection: 'library' as const, search: '', sort: 'title' as const, descending: false, offset: 0, limit };
    }

    it('walks offsets with the revision pinned and pushes one merged page', async () => {
      const posted: OwnerOutgoingMessage[] = [];
      const catalogFacade = createCoreCatalogFacade();
      const client = new CoreOwnerClient({ post: (message) => posted.push(message), catalogFacade });
      const pending = client.queryCatalogAll(baseQuery(2), 9, 'all');
      await answerLatest(client, posted, page(9, 5, [1, 2]));
      await answerLatest(client, posted, page(9, 5, [3, 4]));
      await answerLatest(client, posted, page(9, 5, [5]));
      const merged = await pending;
      expect(merged.revision).toBe(9);
      expect(merged.total).toBe(5);
      expect(merged.rows.map((row) => row.id)).toEqual([1, 2, 3, 4, 5]);
      expect(posted).toHaveLength(3);
      expect(posted.map((message) => (message as unknown as { query: { offset: number; revision: number } }).query)).toEqual([
        { offset: 0, revision: 9 },
        { offset: 2, revision: 9 },
        { offset: 4, revision: 9 }
      ].map((expected) => expect.objectContaining(expected)));
      // One facade push for the merged collection, not one per page.
      expect(get(catalogFacade.revision)).toBe(9);
      expect(get(catalogFacade.view)?.rows.map((row) => row.mediaId)).toEqual([1, 2, 3, 4, 5]);
      expect(get(catalogFacade.view)?.total).toBe(5);
    });

    it('stops on a short page and on an exact total', async () => {
      const posted: OwnerOutgoingMessage[] = [];
      const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
      const short = client.queryCatalogAll(baseQuery(5), 3, 'short');
      await answerLatest(client, posted, page(3, 99, [1, 2, 3, 4, 5]));
      await answerLatest(client, posted, page(3, 99, [6, 7]));
      const mergedShort = await short;
      expect(mergedShort.rows.map((row) => row.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      expect(posted).toHaveLength(2);

      const postedExact: OwnerOutgoingMessage[] = [];
      const exactClient = new CoreOwnerClient({ post: (message) => postedExact.push(message) });
      const exact = exactClient.queryCatalogAll(baseQuery(2), 4, 'exact');
      await answerLatest(exactClient, postedExact, page(4, 4, [1, 2]));
      await answerLatest(exactClient, postedExact, page(4, 4, [3, 4]));
      const mergedExact = await exact;
      expect(mergedExact.total).toBe(4);
      expect(mergedExact.rows.map((row) => row.id)).toEqual([1, 2, 3, 4]);
      expect(postedExact).toHaveLength(2);
    });

    it('aborts without touching the facade when a later page fails', async () => {
      const posted: OwnerOutgoingMessage[] = [];
      const catalogFacade = createCoreCatalogFacade();
      const client = new CoreOwnerClient({ post: (message) => posted.push(message), catalogFacade });
      const pending = client.queryCatalogAll(baseQuery(2), 9, 'abort');
      const assertion = expect(pending).rejects.toThrow('stale-query');
      await answerLatest(client, posted, page(9, 5, [1, 2]));
      await answerLatest(client, posted, { error: 'stale-query: catalog changed; restart pagination' });
      await assertion;
      expect(get(catalogFacade.revision)).toBeNull();
      expect(get(catalogFacade.view)).toBeNull();
    });

    it('rejects a mid-read revision move instead of mixing pages', async () => {
      const posted: OwnerOutgoingMessage[] = [];
      const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
      const pending = client.queryCatalogAll(baseQuery(2), 9, 'moved');
      const assertion = expect(pending).rejects.toThrow('revision moved');
      await answerLatest(client, posted, page(10, 5, [1, 2]));
      await assertion;
    });

    it('rejects invalid revisions without posting', async () => {
      const posted: OwnerOutgoingMessage[] = [];
      const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
      await expect(client.queryCatalogAll(baseQuery(2), -1, 'bad')).rejects.toThrow('revision');
      expect(posted).toHaveLength(0);
    });

    it('caps runaway totals', async () => {
      const posted: OwnerOutgoingMessage[] = [];
      const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
      const pending = client.queryCatalogAll(baseQuery(2), 9, 'capped');
      for (let index = 0; index < CATALOG_ALL_MAX_PAGES; index += 1) {
        await answerLatest(client, posted, page(9, Number.MAX_SAFE_INTEGER, [index * 2 + 1, index * 2 + 2]));
      }
      const merged = await pending;
      expect(posted).toHaveLength(CATALOG_ALL_MAX_PAGES);
      expect(merged.rows).toHaveLength(CATALOG_ALL_MAX_PAGES * 2);
    });
  });

  it('queries catalog groups with validation', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const pending = client.queryGroups(
      'artist',
      { collection: 'library', search: '', sort: 'title', descending: false, offset: 0, limit: 100 },
      'groups'
    );
    expect(posted).toHaveLength(1);
    expect(posted[0].type).toBe('catalog_groups');
    expect((posted[0] as { by: unknown }).by).toBe('artist');
    const page = { revision: 41, total: 1, groups: [{ key: ['Artist A'], count: 12 }] };
    client.handleMessage({ type: 'result', request: (posted[0] as { request: string }).request, value: page });
    await expect(pending).resolves.toEqual(page);
    await expect(
      client.queryGroups(
        'decade' as never,
        { collection: 'library', search: '', sort: 'title', descending: false, offset: 0, limit: 100 },
        'bad-by'
      )
    ).rejects.toThrow('group-by');
    expect(posted).toHaveLength(1);

    const invalid = client.queryGroups(
      'album',
      { collection: 'library', search: '', sort: 'title', descending: false, offset: 0, limit: 100 },
      'bad'
    );
    client.handleMessage({
      type: 'result',
      request: (posted[1] as { request: string }).request,
      value: { revision: -1, total: 0, groups: [] }
    });
    await expect(invalid).rejects.toThrow();
  });

  it('queries bookmarks with validation and core ordering', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const pending = client.queryBookmarks(7, null, 'marks');
    expect(posted).toHaveLength(1);
    expect(posted[0].type).toBe('bookmarks');
    client.handleMessage({
      type: 'result',
      request: (posted[0] as { request: string }).request,
      value: [
        { id: 9, media: 7, subsong: null, position_seconds: 20, label: 'B' },
        { id: 8, media: 7, subsong: null, position_seconds: 5, label: 'A' }
      ]
    });
    await expect(pending).resolves.toEqual([
      { id: 8, media: 7, subsong: null, position_seconds: 5, label: 'A' },
      { id: 9, media: 7, subsong: null, position_seconds: 20, label: 'B' }
    ]);

    await expect(client.queryBookmarks(0, null, 'bad')).rejects.toThrow();
    const invalid = client.queryBookmarks(7, null, 'invalid-rows');
    client.handleMessage({
      type: 'result',
      request: (posted[1] as { request: string }).request,
      value: [{ id: 0, media: 7, subsong: null, position_seconds: 1, label: 'x' }]
    });
    await expect(invalid).rejects.toThrow();
  });

  it('queries image sequences with validation', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const query = { collection: 'all' as const, search: '', sort: 'title' as const, descending: false, offset: 0, limit: 100 };
    const pending = client.queryImageSequence(query, 'images');
    expect(posted).toHaveLength(1);
    expect(posted[0].type).toBe('image_sequence');
    const sequence = { revision: 55, media: [5, 6, 7] };
    client.handleMessage({ type: 'result', request: (posted[0] as { request: string }).request, value: sequence });
    await expect(pending).resolves.toEqual(sequence);

    const invalid = client.queryImageSequence(query, 'bad-images');
    client.handleMessage({ type: 'result', request: (posted[1] as { request: string }).request, value: { revision: 1, media: [] } });
    await expect(invalid).rejects.toThrow();
  });

  it('queries roots and begins scans with validation', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const source = { key: 'cap/root', kind: 'browser_handle' as const, locator: 'cap/root', display_path: 'Music' };
    const root = {
      id: 3,
      revision: 5,
      config: {
        source,
        settings: { recursive: true, scan_on_launch: false, verify_unknown: true, probe_concurrency: 2 }
      }
    };
    const roots = client.queryRoots('list');
    expect(posted).toHaveLength(1);
    expect(posted[0].type).toBe('roots');
    client.handleMessage({ type: 'result', request: (posted[0] as { request: string }).request, value: [root] });
    await expect(roots).resolves.toEqual([root]);

    const plan = {
      token: 'scan-1-abc',
      root,
      max_batch: 256,
      max_entries: 100_000,
      max_bytes: 128 * 1024 * 1024,
      max_total_bytes: 256 * 1024 * 1024
    };
    const begun = client.beginScan(3, 'start');
    expect(posted[1].type).toBe('begin_scan');
    client.handleMessage({ type: 'result', request: (posted[1] as { request: string }).request, value: plan });
    await expect(begun).resolves.toEqual(plan);

    await expect(client.beginScan(0, 'bad')).rejects.toThrow();
    const invalid = client.beginScan(3, 'invalid-plan');
    client.handleMessage({ type: 'result', request: (posted[2] as { request: string }).request, value: { ...plan, token: '' } });
    await expect(invalid).rejects.toThrow();
  });

  it('cancels and finishes scans with validation', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const cancelled = client.cancelScan('scan-1-abc', 'cancel');
    expect(posted).toHaveLength(1);
    expect(posted[0].type).toBe('cancel_scan');
    client.handleMessage({ type: 'result', request: (posted[0] as { request: string }).request, value: null });
    await expect(cancelled).resolves.toBeUndefined();

    const summary = { root: 3, entries: 10, added: 4, removed: 1 };
    const finished = client.finishScan('scan-1-abc', 'finish');
    expect(posted[1].type).toBe('finish_scan');
    client.handleMessage({ type: 'result', request: (posted[1] as { request: string }).request, value: summary });
    await expect(finished).resolves.toEqual(summary);

    await expect(client.cancelScan('', 'bad')).rejects.toThrow();
    const invalid = client.finishScan('scan-1-abc', 'invalid-summary');
    client.handleMessage({ type: 'result', request: (posted[2] as { request: string }).request, value: { ...summary, root: 0 } });
    await expect(invalid).rejects.toThrow();
  });

  it('stages directory handles as managed roots through add_root', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const handle = { kind: 'directory', name: 'music', isSameEntry: async () => true };
    const pending = client.addRoot(handle, { scan_on_launch: true, verify_unknown: false }, 'pick-root');
    expect(posted).toHaveLength(1);
    expect(posted[0].type).toBe('add_root');
    const outcome = { duplicate: false, revision: 7, media: [], bookmark: null, root: 3, scan: null };
    client.handleMessage({ type: 'result', request: (posted[0] as { request: string }).request, value: outcome });
    await expect(pending).resolves.toEqual(outcome);
    await expect(client.addRoot(null, {}, 'bad-handle')).rejects.toThrow('directory handle');
    await expect(client.addRoot(handle, { probe_concurrency: 99 }, 'bad-settings')).rejects.toThrow();
  });

  it('probes picked files as catalog entries through add_files', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const files = [new File(['audio'], 'one.opus'), new File(['audio'], 'two.wav')];
    const pending = client.addFiles(files, [], true, 'pick-files');
    expect(posted).toHaveLength(1);
    expect(posted[0].type).toBe('add_files');
    const outcome = { duplicate: false, revision: 8, media: [3, 4], bookmark: null, root: null, scan: null };
    client.handleMessage({ type: 'result', request: (posted[0] as { request: string }).request, value: outcome });
    await expect(pending).resolves.toEqual(outcome);
    await expect(client.addFiles([], [], true, 'empty')).rejects.toThrow('1..256');
    const handle = { kind: 'file', name: 'one.opus', isSameEntry: async () => true };
    await expect(client.addFiles(files, [handle], true, 'mismatch')).rejects.toThrow('one per file');
  });

  it('ingests files through structured-clone posts', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const files = [new File(['audio'], 'one.mp3')];
    const pending = client.ingest(files, [], true, 'pick');
    expect(posted).toHaveLength(1);
    expect(posted[0].type).toBe('ingest');
    const outcome = { duplicate: false, appended: [1], revision: 6, load: null, stop: false };
    client.handleMessage({ type: 'result', request: (posted[0] as { request: string }).request, value: outcome });
    await expect(pending).resolves.toEqual({
      outcome,
      request: (posted[0] as { request: string }).request
    });

    await expect(client.ingest([], [], true, 'empty')).rejects.toThrow('1..10000');
  });

  it('restores the current queue load with validation', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const load = {
      occurrence: 4,
      source: { key: 'svelte/a', kind: 'ephemeral' as const, locator: 'svelte/a', display_path: 'one.mp3' },
      position_seconds: 3,
      subsong: null,
      autoplay: false
    };
    const pending = client.restore('boot');
    expect(posted).toHaveLength(1);
    expect(posted[0].type).toBe('restore');
    client.handleMessage({ type: 'result', request: (posted[0] as { request: string }).request, value: load });
    await expect(pending).resolves.toEqual(load);

    const empty = client.restore('empty-boot');
    client.handleMessage({ type: 'result', request: (posted[1] as { request: string }).request, value: null });
    await expect(empty).resolves.toBeNull();

    const invalid = client.restore('bad-boot');
    client.handleMessage({
      type: 'result',
      request: (posted[2] as { request: string }).request,
      value: { ...load, occurrence: 0 }
    });
    await expect(invalid).rejects.toThrow();
  });

  it('attaches output and forwards context state', () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const control = {};
    const decode = {};
    client.attach(control, decode, 48000, 128);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toEqual({ type: 'attach', control, decode, rate: 48000, latency: 128 });
    client.notifyContextState('suspended');
    expect(posted).toHaveLength(2);
    expect(posted[1]).toEqual({ type: 'context', state: 'suspended' });

    expect(() => client.attach(null, decode, 48000, 0)).toThrow();
    expect(() => client.attach(control, decode, 0, 0)).toThrow();
    expect(() => client.notifyContextState('bogus' as never)).toThrow();
  });

  it('acknowledges snapshots and reports output errors', () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    client.acknowledge();
    expect(posted).toEqual([{ type: 'ack' }]);
    client.reportOutputError('processor failed');
    expect(posted).toEqual([{ type: 'ack' }, { type: 'output-error', detail: 'processor failed' }]);
    expect(() => client.reportOutputError('')).toThrow();
  });

  it('notifies the worker on close before rejecting locally', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const pending = client.queue({ kind: 'clear_up_next' }, 'live');
    expect(client.pending).toBe(1);
    client.close('owner lost');
    expect(posted).toEqual([{ type: 'queue', command: { kind: 'clear_up_next' }, request: (posted[0] as { request: string }).request }, { type: 'close' }]);
    await expect(pending).rejects.toThrow('owner lost');
    expect(client.pending).toBe(0);
  });

  it('forwards follower messages with the follower request id', async () => {
    const posted: OwnerOutgoingMessage[] = [];
    const client = new CoreOwnerClient({ post: (message) => posted.push(message) });
    const pending = client.forward({
      type: 'queue',
      command: { kind: 'clear_up_next' },
      request: '9/follower'
    });
    expect(posted).toEqual([
      { type: 'queue', command: { kind: 'clear_up_next' }, request: '9/follower' }
    ]);
    expect(client.pending).toBe(1);
    client.handleMessage({
      type: 'result',
      request: '9/follower',
      value: { duplicate: false, appended: [], revision: 9, load: null, stop: false }
    });
    await expect(pending).resolves.toEqual({ duplicate: false, appended: [], revision: 9, load: null, stop: false });
    expect(client.pending).toBe(0);
    expect(() => client.forward({ type: 'queue', command: { kind: 'clear_up_next' } } as never)).toThrow(
      'missing request id'
    );
  });

  it('leaves no orphan when the transport throws on forward', () => {
    const client = new CoreOwnerClient({
      post: () => {
        throw new Error('channel closed');
      }
    });
    expect(() =>
      client.forward({ type: 'queue', command: { kind: 'clear_up_next' }, request: '9/orphan' })
    ).toThrow('channel closed');
    expect(client.pending).toBe(0);
  });
});
