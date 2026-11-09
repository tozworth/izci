import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SvelteCapabilities, SvelteCapabilityStaging } from './profile-capabilities';
import type { SvelteDirectoryHandle, SvelteFileHandle } from './profile-capabilities';

interface StoredEntry {
  key: string;
  name: string;
  handle: SvelteFileHandle | SvelteDirectoryHandle;
  pending: boolean;
}

type KeyRangeQuery =
  | { kind: 'lower'; lower: string; open: boolean }
  | { kind: 'bound'; name: string; after: string };

const databases = new Map<string, Map<string, StoredEntry>>();

function dbMap(name: string): Map<string, StoredEntry> {
  let map = databases.get(name);
  if (!map) {
    map = new Map();
    databases.set(name, map);
  }
  return map;
}

function makeRequest<T>(result: T): IDBRequest<T> {
  return { result } as IDBRequest<T>;
}

function makeStore(map: Map<string, StoredEntry>, indexed = false) {
  const sorted = () => [...map.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const sortedByName = () =>
    [...map.values()].sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0
    );
  const store = {
    put(entry: StoredEntry) {
      map.set(entry.key, entry);
      return makeRequest(entry.key);
    },
    get(key: string) {
      return makeRequest(map.get(key));
    },
    delete(key: string) {
      map.delete(key);
      return makeRequest(undefined);
    },
    getAll(query?: unknown, limit = 128) {
      if (indexed) {
        const range = query as KeyRangeQuery | undefined;
        let rows = sortedByName();
        if (range?.kind === 'bound') {
          rows = rows.filter((row) => row.name === range.name && row.key > range.after);
        }
        return makeRequest(rows.slice(0, limit));
      }
      const range = query as KeyRangeQuery | undefined;
      let rows = sorted();
      if (range?.kind === 'lower') {
        rows = rows.filter((row) => (range.open ? row.key > range.lower : row.key >= range.lower));
      }
      return makeRequest(rows.slice(0, limit));
    },
    index(_name: string) {
      return makeStore(map, true);
    },
    indexNames: { contains: () => true },
    createIndex: () => undefined
  };
  return store as unknown as IDBObjectStore;
}

function stubIndexedDB(): void {
  const factory = {
    open(dbName: string) {
      const map = dbMap(dbName);
      const db = {
        transaction: (_stores: string, _mode: IDBTransactionMode) => {
          const transaction = {
            objectStore: () => makeStore(map),
            oncomplete: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onabort: null as (() => void) | null,
            error: null
          };
          // Resolve `run()` on the next microtask, after the caller assigns
          // `oncomplete` and captures the request result.
          queueMicrotask(() => transaction.oncomplete?.());
          return transaction;
        },
        objectStoreNames: { contains: () => true },
        createObjectStore: () => makeStore(map)
      };
      const request = {
        result: db,
        error: null,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        transaction: { objectStore: () => makeStore(map) }
      };
      queueMicrotask(() => {
        request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    }
  };
  vi.stubGlobal('indexedDB', factory);
  vi.stubGlobal('IDBKeyRange', {
    lowerBound: (lower: string, open = false): KeyRangeQuery => ({ kind: 'lower', lower, open }),
    bound: (lower: [string, string]): KeyRangeQuery => ({ kind: 'bound', name: lower[0], after: lower[1] })
  });
}

beforeEach(() => {
  databases.clear();
  vi.unstubAllGlobals();
  stubIndexedDB();
});

function makeFile(name: string, content: string): SvelteFileHandle {
  const file = new File([content], name);
  const handle = {
    kind: 'file',
    name,
    queryPermission: async () => 'granted',
    requestPermission: async () => 'granted',
    getFile: async () => file
  } as unknown as SvelteFileHandle & { isSameEntry: (other: unknown) => Promise<boolean> };
  handle.isSameEntry = async (other: unknown) => other === handle;
  return handle;
}

function makeFileHandle(name: string, content: string): SvelteFileHandle {
  return makeFile(name, content);
}

describe('svelte capability staging', () => {
  it('reference-counts staged keys across batches', () => {
    const staging = new SvelteCapabilityStaging();
    const first = new Set<string>();
    const second = new Set<string>();
    staging.protect('req/0', first);
    staging.protect('req/0', second);
    expect(staging.has('req/0')).toBe(true);
    staging.release(first);
    expect(staging.has('req/0')).toBe(true);
    staging.release(second);
    expect(staging.has('req/0')).toBe(false);
    expect(() => staging.protect('', new Set())).toThrow();
  });
});

describe('svelte capabilities registry', () => {
  it('rejects non-handle staging', async () => {
    const registry = new SvelteCapabilities(`test-${crypto.randomUUID()}`);
    await expect(registry.stage('nope' as never)).rejects.toThrow('genuine');
    await expect(registry.resolve('missing/key')).rejects.toMatchObject({ kind: 'unavailable' });
    await expect(registry.directory('missing/key')).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it('stages, completes, resolves, and recovers handles', async () => {
    const registry = new SvelteCapabilities(`test-${crypto.randomUUID()}`);
    const handle = makeFileHandle('one.mp3', 'audio');
    const key = await registry.stage(handle, 'req/0');
    expect(key).toBe('req/0');
    // Same entry reuses the existing key even under a fresh request key.
    const reused = await registry.stage(handle, 'other/0');
    expect(reused).toBe('req/0');
    await registry.complete('req/0');
    const file = await registry.resolve('req/0');
    expect(file.name).toBe('one.mp3');

    // Unreferenced keys are dropped; referenced pending keys complete.
    const secondFile = new File(['b'], 'two.mp3');
    const second = {
      kind: 'file',
      name: 'two.mp3',
      queryPermission: async () => 'granted',
      requestPermission: async () => 'granted',
      getFile: async () => secondFile
    } as unknown as SvelteFileHandle & { isSameEntry: (other: unknown) => Promise<boolean> };
    second.isSameEntry = async (other: unknown) => other === second;
    await registry.stage(second, 'req/1');
    await registry.recoverReferenced((live) => live === 'req/0');
    expect(await registry.get('req/1')).toBeUndefined();
    expect((await registry.get('req/0'))?.pending).toBe(false);

    // Staged keys are protected from recovery.
    const staging = new SvelteCapabilityStaging();
    const operation = new Set<string>();
    staging.protect('req/2', operation);
    const thirdFile = new File(['c'], 'three.mp3');
    const third = {
      kind: 'file',
      name: 'three.mp3',
      queryPermission: async () => 'granted',
      requestPermission: async () => 'granted',
      getFile: async () => thirdFile
    } as unknown as SvelteFileHandle & { isSameEntry: (other: unknown) => Promise<boolean> };
    third.isSameEntry = async (other: unknown) => other === third;
    await registry.stage(third, 'req/2');
    await registry.recoverReferenced(() => false, staging);
    expect(await registry.get('req/2')).toBeDefined();
    staging.release(operation);
  });

  it('requires grants before resolving when permission is missing', async () => {
    const registry = new SvelteCapabilities(`test-${crypto.randomUUID()}`);
    const deniedFile = new File(['d'], 'denied.mp3');
    const denied = {
      kind: 'file',
      name: 'denied.mp3',
      queryPermission: async () => 'denied',
      requestPermission: async () => 'denied',
      getFile: async () => deniedFile
    } as unknown as SvelteFileHandle & { isSameEntry: (other: unknown) => Promise<boolean> };
    denied.isSameEntry = async (other: unknown) => other === denied;
    await registry.stage(denied, 'req/denied');
    await expect(registry.resolve('req/denied')).rejects.toMatchObject({ kind: 'access-required' });
    await expect(registry.grant('req/denied')).rejects.toThrow('Access denied');
    const directory = {
      kind: 'directory',
      name: 'music',
      queryPermission: async () => 'granted',
      requestPermission: async () => 'granted',
      values: async function* (): AsyncGenerator<SvelteFileHandle | SvelteDirectoryHandle> {}
    } as unknown as SvelteDirectoryHandle & { isSameEntry: (other: unknown) => Promise<boolean> };
    directory.isSameEntry = async (other: unknown) => other === directory;
    await registry.stage(directory, 'dir/0');
    await expect(registry.directory('dir/0')).resolves.toBe(directory);
  });
});
