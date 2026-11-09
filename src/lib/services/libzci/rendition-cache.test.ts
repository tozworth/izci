import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RENDITION_CACHE_BYTES,
  RENDITION_CACHE_ENTRIES,
  SvelteRenditionCache,
  renditionCacheDbName,
  validateRenditionKey,
  type RenditionCachePlanFn
} from './rendition-cache';

const databases = new Map<string, { metadata: Map<string, unknown>; png: Map<string, unknown> }>();

function dbMaps(name: string): { metadata: Map<string, unknown>; png: Map<string, unknown> } {
  let maps = databases.get(name);
  if (!maps) {
    maps = { metadata: new Map(), png: new Map() };
    databases.set(name, maps);
  }
  return maps;
}

function makeRequest<T>(result: T): IDBRequest<T> {
  return { result } as IDBRequest<T>;
}

function makeStore(map: Map<string, unknown>, keyPath = false) {
  return {
    get: (key: string) => makeRequest(map.get(key)),
    put: (value: unknown, key?: string) => {
      const resolved = key ?? (value as { key: string }).key;
      map.set(resolved, value);
      return makeRequest(resolved);
    },
    getAll: (_query?: unknown, limit = 4097) => makeRequest([...map.values()].slice(0, limit)),
    delete: (key: string) => {
      map.delete(key);
      return makeRequest(undefined);
    },
    clear: () => {
      map.clear();
      return makeRequest(undefined);
    },
    indexNames: { contains: () => true },
    createIndex: () => undefined
  } as unknown as IDBObjectStore;
}

function stubIndexedDB(): void {
  vi.stubGlobal('indexedDB', {
    open: (dbName: string) => {
      const maps = dbMaps(dbName);
      const db = {
        transaction: (_stores: string[], _mode: IDBTransactionMode) => {
          const transaction = {
            objectStore: (name: 'metadata' | 'png') => makeStore(maps[name], name === 'metadata'),
            oncomplete: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onabort: null as (() => void) | null,
            error: null
          };
          queueMicrotask(() => transaction.oncomplete?.());
          return transaction;
        },
        objectStoreNames: { contains: () => false },
        createObjectStore: () => makeStore(new Map()),
        close: () => undefined
      };
      const request = {
        result: db,
        error: null,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null
      };
      queueMicrotask(() => {
        request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    }
  });
}

beforeEach(() => {
  databases.clear();
  vi.unstubAllGlobals();
  stubIndexedDB();
});

const storePlan: RenditionCachePlanFn = (_entries, _key, _bytes, _budget) => ({ evict: [], touch: 1, store: true });

describe('rendition cache boundary', () => {
  it('pins budgets and the fresh artwork namespace', () => {
    expect(RENDITION_CACHE_BYTES).toBe(64 * 1024 * 1024);
    expect(RENDITION_CACHE_ENTRIES).toBe(256);
    expect(renditionCacheDbName('default')).toBe('izci-artwork-cache-v1-default');
    expect(renditionCacheDbName('x')).not.toContain('crude');
    expect(() => renditionCacheDbName('')).toThrow();
    expect(() => validateRenditionKey('')).toThrow();
    expect(() => validateRenditionKey('x'.repeat(513))).toThrow();
  });

  it('stores and serves renditions with hit stats', async () => {
    const cache = new SvelteRenditionCache(`test-${crypto.randomUUID()}`, storePlan);
    await expect(cache.get('missing')).resolves.toBeNull();
    expect(cache.stats.misses).toBe(1);
    await cache.put('key-1', { width: 256 }, new Uint8Array([1, 2, 3]));
    const hit = await cache.get('key-1');
    expect(hit?.metadata).toEqual({ width: 256 });
    expect(hit?.png).toBeInstanceOf(Blob);
    expect(hit?.png.size).toBe(3);
    expect(cache.stats.hits).toBe(1);
    await expect(cache.put('key-1', [] as never, new Uint8Array([1]))).rejects.toThrow('metadata');
    await expect(cache.put('key-1', {}, new Uint8Array(0))).rejects.toThrow('bytes');
    await expect(cache.put('', {}, new Uint8Array([1]))).rejects.toThrow();
  });

  it('evicts through the injected plan and drops corrupt hits', async () => {
    const profile = `test-${crypto.randomUUID()}`;
    const evicting: RenditionCachePlanFn = (entries, _key, _bytes, _budget) => ({
      evict: entries.length > 0 ? [entries[0]!.key] : [],
      touch: 2,
      store: true
    });
    const cache = new SvelteRenditionCache(profile, evicting);
    await cache.put('old', { width: 1 }, new Uint8Array([1]));
    await cache.put('new', { width: 2 }, new Uint8Array([2, 3]));
    await expect(cache.get('old')).resolves.toBeNull();
    await expect(cache.get('new')).resolves.not.toBeNull();

    // Corrupt the PNG bytes behind the entry: served as failure, entry dropped.
    const maps = dbMaps(renditionCacheDbName(profile));
    maps.png.set('new', new Blob(['mismatched-bytes-here']));
    await expect(cache.get('new')).resolves.toBeNull();
    expect(cache.stats.failures).toBeGreaterThan(0);
    await expect(cache.get('new')).resolves.toBeNull();

    await cache.remove('new');
    await cache.clear();
  });

  it('skips stores the plan rejects', async () => {
    const cache = new SvelteRenditionCache(`test-${crypto.randomUUID()}`, () => ({ evict: [], touch: 0, store: false }));
    await cache.put('key-9', { width: 9 }, new Uint8Array([9]));
    await expect(cache.get('key-9')).resolves.toBeNull();
  });
});
