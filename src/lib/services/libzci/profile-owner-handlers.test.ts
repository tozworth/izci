import { describe, expect, it, vi } from 'vitest';
import {
  routeBeginScan,
  routeBookmarks,
  routeCancelScan,
  routeCatalogGroups,
  routeCatalogQuery,
  routeCatalogRequest,
  routeFinishScan,
  routeImageSequence,
  routeQueueRequest,
  routeRestore,
  routeRoots,
  routeSnapshot,
  type OwnerWorkerCore
} from './profile-owner-handlers';

function mockCore(): OwnerWorkerCore & { calls: string[] } {
  const calls: string[] = [];
  const load = {
    occurrence: 1,
    source: { key: 'a', kind: 'ephemeral', locator: 'a', display_path: 'one.mp3' },
    position_seconds: 0,
    subsong: null,
    autoplay: false
  };
  return {
    calls,
    request: vi.fn((command: string) => {
      calls.push(`request:${command}`);
      return JSON.stringify({ duplicate: false, appended: [], revision: 1, load: null, stop: false });
    }) as unknown as OwnerWorkerCore['request'],
    catalog_request: vi.fn((command: string) => {
      calls.push(`catalog:${command}`);
      if (command.includes('finish_scan')) {
        return JSON.stringify({
          duplicate: false,
          revision: 2,
          media: [],
          bookmark: null,
          root: null,
          scan: { root: 3, entries: 1, added: 1, removed: 0 }
        });
      }
      return JSON.stringify({ duplicate: false, revision: 2, media: [], bookmark: null, root: null, scan: null });
    }) as unknown as OwnerWorkerCore['catalog_request'],
    catalog_query: vi.fn(() => JSON.stringify({ revision: 2, rows: [] })) as unknown as OwnerWorkerCore['catalog_query'],
    catalog_groups: vi.fn(() => JSON.stringify({ revision: 2, groups: [] })) as unknown as OwnerWorkerCore['catalog_groups'],
    bookmarks: vi.fn(() => JSON.stringify([])) as unknown as OwnerWorkerCore['bookmarks'],
    image_sequence: vi.fn(() =>
      JSON.stringify({ revision: 1, media: [5] })
    ) as unknown as OwnerWorkerCore['image_sequence'],
    managed_roots: vi.fn(() => JSON.stringify([])) as unknown as OwnerWorkerCore['managed_roots'],
    begin_scan: vi.fn(() =>
      JSON.stringify({
        token: 't',
        root: {
          id: 3,
          revision: 1,
          config: {
            source: { key: 'k', kind: 'browser_handle', locator: 'k', display_path: 'Music' },
            settings: { recursive: true, scan_on_launch: false, verify_unknown: true, probe_concurrency: 2 }
          }
        },
        max_batch: 256,
        max_entries: 100000,
        max_bytes: 134217728,
        max_total_bytes: 268435456
      })
    ) as unknown as OwnerWorkerCore['begin_scan'],
    cancel_scan: vi.fn(() => undefined) as unknown as OwnerWorkerCore['cancel_scan'],
    restore: vi.fn(() => JSON.stringify(load)) as unknown as OwnerWorkerCore['restore'],
    snapshot: vi.fn(() => JSON.stringify({ revision: 1 })) as unknown as OwnerWorkerCore['snapshot']
  };
}

describe('owner worker request routing', () => {
  it('routes queue/catalog mutations with validation', () => {
    const core = mockCore();
    expect(routeQueueRequest(core, { kind: 'clear_up_next' }, 'a/b')).toMatchObject({ revision: 1 });
    expect(routeCatalogRequest(core, { kind: 'favorite', media: 7, subsong: null, favorite: true }, 'a/b')).toMatchObject({
      revision: 2
    });
    expect(() => routeQueueRequest(core, { kind: 'bogus' }, 'a/b')).toThrow();
    expect(() => routeCatalogRequest(core, { kind: 'bogus' }, 'a/b')).toThrow();
  });

  it('routes queries, groups, bookmarks, images, and roots', () => {
    const core = mockCore();
    const query = { collection: 'library', search: '', sort: 'title', descending: false, offset: 0, limit: 10 };
    expect(routeCatalogQuery(core, query)).toMatchObject({ revision: 2 });
    expect(routeCatalogGroups(core, 'artist', query)).toMatchObject({ revision: 2 });
    // The core binding JSON-wraps the selector itself: the worker must pass
    // the bare variant, never a JSON-stringified one (double-encoding made
    // core reject the quoted variant live).
    expect(core.catalog_groups).toHaveBeenCalledWith('artist', expect.any(String));
    expect(routeBookmarks(core, 7, null)).toEqual([]);
    expect(core.bookmarks).toHaveBeenCalledWith(BigInt(7), undefined);
    expect(routeImageSequence(core, query)).toMatchObject({ revision: 1 });
    expect(routeRoots(core)).toEqual([]);
    expect(() => routeBookmarks(core, 0, null)).toThrow();
  });

  it('rejects unknown group-by selectors without touching core', () => {
    const core = mockCore();
    const query = { collection: 'library', search: '', sort: 'title', descending: false, offset: 0, limit: 10 };
    expect(() => routeCatalogGroups(core, 'decade', query)).toThrow('group-by');
    expect(() => routeCatalogGroups(core, 7, query)).toThrow('group-by');
    expect(core.catalog_groups).not.toHaveBeenCalled();
  });

  it('routes scan lifecycle and restore', () => {
    const core = mockCore();
    expect(routeBeginScan(core, 3)).toMatchObject({ token: 't' });
    expect(core.begin_scan).toHaveBeenCalledWith(BigInt(3));
    expect(routeCancelScan(core, 'tok')).toBeNull();
    expect(routeFinishScan(core, 'tok', 'a/b')).toMatchObject({ root: 3 });
    expect(routeRestore(core)).toMatchObject({ occurrence: 1 });
    expect(() => routeBeginScan(core, 0)).toThrow();
    expect(() => routeCancelScan(core, '')).toThrow();
    expect(() => routeFinishScan(core, '', 'a/b')).toThrow();
  });

  it('rejects finish_scan outcomes without a scan summary', () => {
    const core = mockCore();
    core.catalog_request = (vi.fn(() =>
      JSON.stringify({ duplicate: false, revision: 2, media: [], bookmark: null, root: null, scan: null })
    ) as unknown) as OwnerWorkerCore['catalog_request'];
    expect(() => routeFinishScan(core, 'tok', 'a/b')).toThrow('missing scan summary');
  });

  it('passes every route through the core wire encoding unchanged', () => {
    // The catalog_groups double-encoding (worker JSON-stringified a selector
    // the binding already wraps) only surfaced live: the unit mocks accept
    // anything. These assertions pin the exact core-call arguments so no
    // future route can drift the encoding again.
    const core = mockCore();
    const query = { collection: 'library', search: '', sort: 'title', descending: false, offset: 0, limit: 10 };
    const queueCommand = { kind: 'clear_up_next' };
    const catalogCommand = { kind: 'favorite', media: 7, subsong: null, favorite: true };
    routeQueueRequest(core, queueCommand, 'a/b');
    expect(core.request).toHaveBeenCalledWith(JSON.stringify(queueCommand), 'a/b');
    routeCatalogRequest(core, catalogCommand, 'a/b');
    expect(core.catalog_request).toHaveBeenCalledWith(JSON.stringify(catalogCommand), 'a/b');
    routeCatalogQuery(core, query);
    expect(core.catalog_query).toHaveBeenCalledWith(JSON.stringify(query));
    routeImageSequence(core, query);
    expect(core.image_sequence).toHaveBeenCalledWith(JSON.stringify(query));
    routeCancelScan(core, 'tok');
    expect(core.cancel_scan).toHaveBeenCalledWith('tok');
    routeFinishScan(core, 'tok', 'a/b');
    expect(core.catalog_request).toHaveBeenCalledWith(
      JSON.stringify({ kind: 'finish_scan', token: 'tok' }),
      'a/b'
    );
    routeRestore(core);
    expect(core.restore).toHaveBeenCalledWith();
    expect(routeSnapshot(core)).toEqual({ revision: 1 });
    expect(core.snapshot).toHaveBeenCalledWith();
  });
});
