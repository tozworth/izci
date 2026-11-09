import { capabilityDbNameForProfile, validateProfileName } from './profile-names';
import { validateCapabilityKey } from './capability-keys';

/**
 * Svelte capability registry (genuine handles only, separate IndexedDB).
 *
 * Domain rows persist only `{key,kind,locator,display_path}`; live handles
 * stay in this registry under the pinned `izci-capabilities-v1-<name>` IDB
 * (never the crude `libzci-crude-capabilities-v3-*`). Identity is real
 * `isSameEntry`, never file bytes. Staging maps a picked handle to a key
 * before the SQL commit and completes it after; orphan recovery drops keys no
 * longer referenced by core while protecting in-flight staged keys.
 *
 * Handle shape is duck-typed (`kind` + `name` + `isSameEntry`) so unit tests
 * can use mocks and future native/SAF handles can share the scheme; browser
 * resolution still requires genuine FSA methods (`queryPermission`,
 * `requestPermission`, `getFile`, directory `values`). Nothing here touches
 * OPFS/SQLite, workers, or audio.
 */

export interface SvelteFileHandle {
  readonly kind: 'file';
  readonly name: string;
  isSameEntry(other: unknown): Promise<boolean>;
  queryPermission?(options?: { mode?: string }): Promise<string>;
  requestPermission?(options?: { mode?: string }): Promise<string>;
  getFile(): Promise<File>;
}

export interface SvelteDirectoryHandle {
  readonly kind: 'directory';
  readonly name: string;
  isSameEntry(other: unknown): Promise<boolean>;
  queryPermission?(options?: { mode?: string }): Promise<string>;
  requestPermission?(options?: { mode?: string }): Promise<string>;
  values(): AsyncIterable<SvelteFileHandle | SvelteDirectoryHandle>;
}

export type SvelteCapabilityHandle = SvelteFileHandle | SvelteDirectoryHandle;

interface CapabilityEntry {
  key: string;
  name: string;
  handle: SvelteCapabilityHandle;
  pending: boolean;
}

/** Reference-counted staging protection for in-flight scan/ingest batches. */
export class SvelteCapabilityStaging {
  private readonly counts = new Map<string, number>();

  protect(key: string, operation: Set<string>): void {
    validateCapabilityKey(key);
    if (operation.has(key)) return;
    operation.add(key);
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
  }

  release(operation: Set<string>): void {
    for (const key of operation) {
      const count = this.counts.get(key) ?? 0;
      if (count <= 1) this.counts.delete(key);
      else this.counts.set(key, count - 1);
    }
    operation.clear();
  }

  has(key: string): boolean {
    return this.counts.has(key);
  }
}

function isCapabilityHandle(value: unknown): value is SvelteCapabilityHandle {
  const handle = value as SvelteCapabilityHandle | null;
  if (typeof handle !== 'object' || handle === null) return false;
  if (handle.kind !== 'file' && handle.kind !== 'directory') return false;
  if (typeof handle.name !== 'string' || handle.name.length === 0) return false;
  return typeof handle.isSameEntry === 'function';
}

function assertCapabilityHandle(handle: unknown): asserts handle is SvelteCapabilityHandle {
  if (!isCapabilityHandle(handle)) {
    throw new Error('A genuine file or directory handle is required');
  }
}

export class SvelteCapabilities {
  private readonly db: Promise<IDBDatabase>;
  private identity = Promise.resolve();

  constructor(readonly profile: string) {
    validateProfileName(profile);
    const dbName = capabilityDbNameForProfile(profile);
    this.db = new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => {
        const store = request.result.objectStoreNames.contains('handles')
          ? request.transaction!.objectStore('handles')
          : request.result.createObjectStore('handles', { keyPath: 'key' });
        if (!store.indexNames.contains('by-name')) {
          store.createIndex('by-name', ['name', 'key'], { unique: true });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  private async run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.db;
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('handles', mode);
      const request = action(transaction.objectStore('handles'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error ?? new Error('Capability transaction aborted'));
    });
  }

  private async *entries(name?: string): AsyncGenerator<CapabilityEntry> {
    let after = '';
    for (;;) {
      const batch: CapabilityEntry[] = await this.run('readonly', (store) =>
        name === undefined
          ? store.getAll(after ? IDBKeyRange.lowerBound(after, true) : undefined, 128)
          : store.index('by-name').getAll(IDBKeyRange.bound([name, after], [name, []], true, true), 128)
      );
      if (!batch.length) return;
      for (const entry of batch) yield entry;
      after = batch[batch.length - 1]!.key;
    }
  }

  /**
   * Stage a genuine handle under `key` (default random). Existing identical
   * entries (via `isSameEntry`) are reused; identity collisions fail.
   */
  async stage(
    handle: SvelteCapabilityHandle,
    key: string = crypto.randomUUID(),
    protect: (key: string) => void = () => undefined
  ): Promise<string> {
    assertCapabilityHandle(handle);
    validateCapabilityKey(key);
    const operation = this.identity.then(async () => {
      const existing = await this.get(key);
      if (existing) {
        if (!(await existing.handle.isSameEntry(handle))) {
          throw new Error('Capability identity collision');
        }
        protect(key);
        return key;
      }
      for await (const entry of this.entries(handle.name)) {
        if (entry.handle.kind === handle.kind && (await entry.handle.isSameEntry(handle))) {
          protect(entry.key);
          return entry.key;
        }
      }
      protect(key);
      await this.run('readwrite', (store) => store.put({ key, name: handle.name, handle, pending: true } satisfies CapabilityEntry));
      return key;
    });
    this.identity = operation.then(
      () => undefined,
      () => undefined
    );
    return operation;
  }

  async complete(key: string): Promise<void> {
    validateCapabilityKey(key);
    const entry = await this.get(key);
    if (!entry) throw new Error('Capability missing after SQL commit');
    await this.run('readwrite', (store) => store.put({ ...entry, pending: false }));
  }

  get(key: string): Promise<CapabilityEntry | undefined> {
    validateCapabilityKey(key);
    return this.run('readonly', (store) => store.get(key));
  }

  async recoverReferenced(
    live: (key: string) => boolean,
    staging: { has: (key: string) => boolean } = new Set<string>()
  ): Promise<void> {
    const operation = this.identity.then(async () => {
      for await (const entry of this.entries()) {
        if (staging.has(entry.key)) continue;
        if (!live(entry.key)) {
          await this.run('readwrite', (store) => store.delete(entry.key));
        } else if (entry.pending) {
          await this.complete(entry.key);
        }
      }
    });
    this.identity = operation.then(
      () => undefined,
      () => undefined
    );
    return operation;
  }

  /** Resolve a staged file handle to a live `File` (permission-checked). */
  async resolve(key: string): Promise<File> {
    const entry = await this.get(key);
    if (!entry || entry.handle.kind !== 'file') {
      throw Object.assign(new Error('File handle is missing; choose the file again'), { kind: 'unavailable' });
    }
    const handle = entry.handle as SvelteFileHandle;
    if (typeof handle.queryPermission === 'function') {
      if ((await handle.queryPermission({ mode: 'read' })) !== 'granted') {
        throw Object.assign(new Error('Access required; use Grant access and retry'), { kind: 'access-required' });
      }
    }
    try {
      return await handle.getFile();
    } catch (error) {
      throw Object.assign(new Error(String(error)), {
        kind: (error as DOMException | undefined)?.name === 'NotAllowedError' ? 'access-required' : 'unavailable'
      });
    }
  }

  /** Resolve a staged directory handle (permission-checked). */
  async directory(key: string): Promise<SvelteDirectoryHandle> {
    const entry = await this.get(key);
    if (!entry || entry.handle.kind !== 'directory') {
      throw Object.assign(new Error('Directory handle is missing; choose it again'), { kind: 'unavailable' });
    }
    const handle = entry.handle as SvelteDirectoryHandle;
    if (typeof handle.queryPermission === 'function') {
      if ((await handle.queryPermission({ mode: 'read' })) !== 'granted') {
        throw Object.assign(new Error('Directory access required; grant it explicitly and retry'), {
          kind: 'access-required'
        });
      }
    }
    return handle;
  }

  /** Request a read grant for a staged handle; preserves state on denial. */
  async grant(key: string): Promise<void> {
    const entry = await this.get(key);
    if (!entry) throw new Error('File or directory handle is missing');
    const handle = entry.handle as { requestPermission?: (options?: { mode?: string }) => Promise<string> };
    if (typeof handle.requestPermission !== 'function') return;
    if ((await handle.requestPermission({ mode: 'read' })) !== 'granted') {
      throw new Error('Access denied; saved state and handle preserved');
    }
  }
}
