import { validateProfileName } from './profile-names';

/**
 * Bounded rendition cache boundary for artwork/image jobs (separate IDB).
 *
 * Visual renditions cache by revision-keyed request (`image_cache_key`
 * worker-side) in their own rebuildable IndexedDB — never in domain SQL,
 * never through the music transport. This module pins the worker-side
 * mechanics every job agrees on before any image decodes:
 *
 * - store names (`izci-artwork-cache-v1-<profile>`, never the crude
 *   `libzci-artwork-cache-v1-*`), budgets (64 MiB / 256 entries mirroring
 *   the crude cache), and per-blob integrity (Blob instance, size match,
 *   8 MiB cap — oversized/corrupt hits are dropped, not served);
 * - eviction policy stays injected (`planEntries`): production passes the
 *   shared-Rust `image_cache_plan`, tests pass a stub, so TS never forks
 *   the policy;
 * - hit/miss/failure stats for diagnostics; failures never throw out of
 *   `get` (cache misses are normal).
 *
 * Nothing here decodes images, computes keys, opens workers, or writes SQL.
 */

export const RENDITION_CACHE_BYTES = 64 * 1024 * 1024;
export const RENDITION_CACHE_ENTRIES = 256;
export const RENDITION_CACHE_KEY_MAX = 512;
export const RENDITION_CACHE_MAX_PNG_BYTES = 8 * 1024 * 1024;

export interface RenditionCacheBudget {
  bytes: number;
  entries: number;
}

export interface RenditionCacheEntry {
  key: string;
  bytes: number;
  touched: number;
  metadata: Record<string, unknown>;
}

export interface RenditionCachePlan {
  evict: string[];
  touch: number;
  store: boolean;
}

export type RenditionCachePlanFn = (
  entries: { key: string; bytes: number; touched: number }[],
  key: string,
  bytes: number,
  budget: RenditionCacheBudget
) => RenditionCachePlan;

/** IndexedDB name for the profile rendition cache (separate rebuildable store). */
export function renditionCacheDbName(profile: string): string {
  validateProfileName(profile);
  return `izci-artwork-cache-v1-${profile}`;
}

/** Validate a revision-keyed cache key before any store touch. */
export function validateRenditionKey(key: string): void {
  if (typeof key !== 'string' || key.length === 0 || key.length > RENDITION_CACHE_KEY_MAX || key.includes('\0')) {
    throw new Error(`Invalid rendition key: expected 1..${RENDITION_CACHE_KEY_MAX} chars without NUL`);
  }
}

function validateMetadata(metadata: Record<string, unknown>): void {
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) {
    throw new Error('Invalid rendition metadata: expected an object document');
  }
}

/** Bounded visual rendition cache (worker-side; one instance per profile). */
export class SvelteRenditionCache {
  private readonly db: Promise<IDBDatabase>;
  readonly stats = { hits: 0, misses: 0, failures: 0 };

  constructor(
    readonly profile: string,
    private readonly plan: RenditionCachePlanFn,
    private readonly budget: RenditionCacheBudget = { bytes: RENDITION_CACHE_BYTES, entries: RENDITION_CACHE_ENTRIES }
  ) {
    validateProfileName(profile);
    const dbName = renditionCacheDbName(profile);
    this.db = new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('metadata')) {
          request.result.createObjectStore('metadata', { keyPath: 'key' });
        }
        if (!request.result.objectStoreNames.contains('png')) {
          request.result.createObjectStore('png');
        }
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
    });
    void this.db.catch(() => undefined);
  }

  private async tx<T>(
    mode: IDBTransactionMode,
    action: (stores: Record<'metadata' | 'png', IDBObjectStore>) => IDBRequest<T> | void
  ): Promise<T | undefined> {
    const db = await this.db;
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(['metadata', 'png'], mode);
      const stores = {
        metadata: transaction.objectStore('metadata'),
        png: transaction.objectStore('png')
      };
      const request = action(stores);
      transaction.oncomplete = () => resolve(request ? request.result : undefined);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error ?? new Error('Rendition cache transaction aborted'));
    });
  }

  /** Look up a cached rendition (misses and corrupt hits resolve `null`). */
  async get(key: string): Promise<{ metadata: Record<string, unknown>; png: Blob } | null> {
    validateRenditionKey(key);
    let entry: RenditionCacheEntry | undefined;
    try {
      entry = await this.tx('readonly', (stores) => stores.metadata.get(key));
    } catch {
      this.stats.failures += 1;
      return null;
    }
    if (!entry) {
      this.stats.misses += 1;
      return null;
    }
    let plan: RenditionCachePlan;
    try {
      const entries = await this.tx('readonly', (stores) => stores.metadata.getAll(undefined, 4097));
      plan = this.plan(
        ((entries ?? []) as RenditionCacheEntry[]).map(({ key, bytes, touched }) => ({ key, bytes, touched })),
        key,
        entry.bytes,
        this.budget
      );
    } catch {
      this.stats.failures += 1;
      return null;
    }
    if (!plan.store) {
      this.stats.misses += 1;
      return null;
    }
    let blob: Blob | undefined;
    try {
      blob = (await this.tx('readonly', (stores) => stores.png.get(key))) as Blob | undefined;
    } catch {
      this.stats.failures += 1;
      return null;
    }
    if (!(blob instanceof Blob) || blob.size !== entry.bytes || entry.bytes > RENDITION_CACHE_MAX_PNG_BYTES) {
      await this.remove(key).catch(() => undefined);
      this.stats.failures += 1;
      return null;
    }
    try {
      validateMetadata(entry.metadata);
      await this.tx('readwrite', (stores) => stores.metadata.put({ ...entry, touched: plan.touch }));
    } catch {
      this.stats.failures += 1;
      return null;
    }
    this.stats.hits += 1;
    return { metadata: entry.metadata, png: blob };
  }

  /** Store a rendition (evicting through the injected plan first). */
  async put(key: string, metadata: Record<string, unknown>, png: Uint8Array): Promise<void> {
    validateRenditionKey(key);
    validateMetadata(metadata);
    if (!(png instanceof Uint8Array) || png.byteLength === 0 || png.byteLength > RENDITION_CACHE_MAX_PNG_BYTES) {
      throw new Error(`Invalid rendition bytes: expected 1..${RENDITION_CACHE_MAX_PNG_BYTES} bytes`);
    }
    const entries = await this.tx('readonly', (stores) => stores.metadata.getAll(undefined, 4097));
    const plan = this.plan(
      ((entries ?? []) as RenditionCacheEntry[]).map(({ key, bytes, touched }) => ({ key, bytes, touched })),
      key,
      png.byteLength,
      this.budget
    );
    for (const victim of plan.evict) {
      validateRenditionKey(victim);
      await this.remove(victim);
    }
    if (!plan.store) return;
    const blob = new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' });
    await this.tx('readwrite', (stores) => {
      stores.metadata.put({ key, bytes: png.byteLength, touched: plan.touch, metadata } satisfies RenditionCacheEntry);
      return stores.png.put(blob, key);
    });
  }

  async remove(key: string): Promise<void> {
    validateRenditionKey(key);
    await this.tx('readwrite', (stores) => {
      stores.metadata.delete(key);
      stores.png.delete(key);
    });
  }

  async clear(): Promise<void> {
    await this.tx('readwrite', (stores) => {
      stores.metadata.clear();
      stores.png.clear();
    });
  }
}
