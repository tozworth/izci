import { capabilityDbNameForProfile, opfsDirectoryForProfile, validateProfileName } from './profile-names';

/**
 * Svelte profile storage boundary (OPFS/SQLite shapes, no execution yet).
 *
 * The future `profile-owner.worker.ts` owns one `WebProfile` (shared Rust
 * `Profile` over a synchronous SQL bridge) per profile name, backed by the
 * pinned `izci-v1` OPFS directory and `@sqlite.org/sqlite-wasm` SAH pool.
 * This module pins the Svelte-side names, file layout, and SQL-bridge error
 * mapping so the worker, tests, and crude reference share one scheme:
 *
 * - OPFS VFS directory: `/izci-v1/<name>` (never the crude
 *   `/libzci-crude-v3/<name>`);
 * - SAH-pool database file: `/profile.sqlite3` inside that directory;
 * - capability registry: `izci-capabilities-v1-<name>` (separate IndexedDB,
 *   see `profile-capabilities.ts`);
 * - SQL bridge: `(sql, argsJson) => rowsJson` with `busy`/`quota`/`corrupt`/
 *   `io` error codes mirroring the crude owner.
 *
 * Nothing here opens OPFS, SQLite, workers, locks, or channels. Real
 * `openSvelteDatabase`/`openSvelteProfile` land here so there is one import
 * site, but they run only inside the worker.
 */

export const PROFILE_SQLITE_FILE = '/profile.sqlite3';
export const PROFILE_SQLITE_POOL_CAPACITY = 6;

export interface SvelteSqlitePoolOptions {
  readonly directory: string;
  readonly file: string;
  readonly initialCapacity: number;
}

export type SvelteStorageErrorCode = 'init' | 'busy' | 'quota' | 'corrupt' | 'io' | 'schema';

export interface SvelteStorageError extends Error {
  readonly code: SvelteStorageErrorCode;
}

/** OPFS VFS directory for the profile (`/izci-v1/<name>`). */
export function sqliteVfsDirectoryForProfile(name: string): string {
  return opfsDirectoryForProfile(name);
}

/** SAH-pool options for the profile (directory + file + capacity). */
export function sqlitePoolOptionsForProfile(name: string): SvelteSqlitePoolOptions {
  validateProfileName(name);
  return {
    directory: opfsDirectoryForProfile(name),
    file: PROFILE_SQLITE_FILE,
    initialCapacity: PROFILE_SQLITE_POOL_CAPACITY
  };
}

/** Map a raw sqlite-wasm result code to a stable storage error code. */
export function mapSqliteResultCode(resultCode: unknown): 'busy' | 'quota' | 'corrupt' | 'io' {
  if (resultCode === 5 || resultCode === 6) return 'busy';
  if (resultCode === 13) return 'quota';
  if (resultCode === 11 || resultCode === 26) return 'corrupt';
  return 'io';
}

/** Wrap a raw failure into a coded storage error (never throws for unknown shapes). */
export function toStorageError(code: SvelteStorageErrorCode, detail: string): SvelteStorageError {
  const error = new Error(detail) as SvelteStorageError;
  (error as { code?: string }).code = code;
  return error;
}

/**
 * Build the synchronous SQL-bridge statement function around a raw
 * `db.exec` implementation. `exec` receives parsed args and returns result
 * rows; this wrapper owns only the JSON boundary and error-code mapping.
 */
export function makeSqlStatement(
  exec: (sql: string, bind: unknown[]) => unknown[][]
): (sql: string, argsJson: string) => string {
  return (sql: string, argsJson: string) => {
    let bind: unknown[];
    try {
      bind = JSON.parse(argsJson) as unknown[];
    } catch (error) {
      throw toStorageError('io', `SQL bridge received invalid args: ${String(error)}`);
    }
    try {
      return JSON.stringify(exec(sql, bind));
    } catch (error) {
      const raw = error as { resultCode?: unknown; message?: unknown };
      const code = mapSqliteResultCode(raw.resultCode);
      throw toStorageError(code, String(raw.message ?? error));
    }
  };
}

/**
 * Open the profile OPFS/SQLite database inside the owner worker.
 *
 * Dynamic `sqlite-wasm` import + SAH-pool install + single-file open. Callers
 * must run this in a worker with OPFS access; it never touches Svelte stores
 * or the audio graph. The returned `statement` is the `WebProfile` SQL bridge.
 */
export async function openSvelteDatabase(name: string): Promise<{
  db: { close: () => void; exec: (options: unknown) => unknown };
  statement: (sql: string, argsJson: string) => string;
  pool: { OpfsSAHPoolDb: new (file: string) => { close: () => void; exec: (options: unknown) => unknown } };
}> {
  validateProfileName(name);
  const [{ default: sqliteInit }, sqliteWasmUrl] = await Promise.all([
    import('@sqlite.org/sqlite-wasm'),
    import('@sqlite.org/sqlite-wasm/sqlite3.wasm?url')
  ]);
  const sqlite = await (
    sqliteInit as unknown as (options: { locateFile: () => string }) => Promise<{
      installOpfsSAHPoolVfs: (options: {
        directory: string;
        initialCapacity: number;
        clearOnInit: boolean;
        preserveOnInitFailure: boolean;
      }) => Promise<{
        OpfsSAHPoolDb: new (file: string) => { close: () => void; exec: (options: unknown) => unknown };
      }>;
    }>
  )({
    locateFile: () => (sqliteWasmUrl as unknown as { default: string }).default
  });
  const options = sqlitePoolOptionsForProfile(name);
  let pool: Awaited<ReturnType<typeof sqlite.installOpfsSAHPoolVfs>>;
  try {
    pool = await sqlite.installOpfsSAHPoolVfs({
      directory: options.directory,
      initialCapacity: options.initialCapacity,
      clearOnInit: false,
      preserveOnInitFailure: true
    });
  } catch (error) {
    throw toStorageError('init', `OPFS SQLite initialization failed: ${String(error)}`);
  }
  const db = new pool.OpfsSAHPoolDb(options.file);
  const statement = makeSqlStatement((sql, bind) => {
    try {
      return db.exec({ sql, bind, rowMode: 'array', returnValue: 'resultRows' }) as unknown[][];
    } catch (error) {
      const raw = error as { resultCode?: unknown; message?: unknown };
      throw Object.assign(new Error(String(error)), {
        resultCode: raw.resultCode,
        message: String((raw.message as string | undefined) ?? error)
      });
    }
  });
  return { db, statement, pool };
}

/**
 * Open the shared-Rust `WebProfile` over the profile database. The worker owns
 * the returned profile; documents talk to it only through the owner protocol.
 */
export async function openSvelteProfile(name: string): Promise<{
  profile: { free?: () => void };
  closeDatabase: () => void;
}> {
  validateProfileName(name);
  const database = await openSvelteDatabase(name);
  try {
    const { WebProfile } = await import('../../../../libzci/generated/libzci_web.js');
    const profile = new WebProfile(database.statement) as { free?: () => void };
    return {
      profile,
      closeDatabase: () => database.db.close()
    };
  } catch (error) {
    try {
      database.db.close();
    } catch {
      // Best effort: the open failure already carries the cause.
    }
    throw error;
  }
}
