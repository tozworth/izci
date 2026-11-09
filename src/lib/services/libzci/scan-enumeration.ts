/**
 * Scan enumeration boundary for managed-root scans.
 *
 * Adapters walk one staged directory handle and yield `{handle, path}` file
 * entries with paths relative to the root (mirrors the crude
 * `BrowserCatalog.enumerate`). Probing, extension filtering, staging, and
 * reconciliation belong to later slices; this module pins the walk so
 * runaway trees fail fast before workers or SQL:
 *
 * - recursion follows `settings.recursive` (flat roots yield top-level files
 *   only);
 * - depth cap 64 (nested roots deeper than that fail instead of recursing
 *   forever);
 * - visited-entry budget 1,000,000 (files + directories);
 * - cancellation via `check()` (throws to abort, e.g. superseded scans).
 *
 * Nothing here probes bytes, stages media, touches handles beyond `values()`,
 * or writes SQL.
 */

export interface ScanEnumFileHandle {
  readonly kind: 'file';
  readonly name: string;
}

export interface ScanEnumDirectoryHandle {
  readonly kind: 'directory';
  readonly name: string;
  values(): AsyncIterable<ScanEnumFileHandle | ScanEnumDirectoryHandle>;
}

export interface ScanEnumeratedFile {
  readonly handle: ScanEnumFileHandle;
  readonly path: string;
}

export interface ScanEnumerationOptions {
  /** Follow subdirectories (core `settings.recursive`). Defaults true. */
  readonly recursive?: boolean;
  /** Throw to abort the walk (superseded/cancelled scans). */
  readonly check?: () => void;
  /** Override for tests; production uses the pinned caps. */
  readonly maxDepth?: number;
  /** Override for tests; production uses the pinned budget. */
  readonly maxVisited?: number;
}

export const SCAN_ENUM_MAX_DEPTH = 64;
export const SCAN_ENUM_MAX_VISITED = 1_000_000;

function checkHandle(handle: ScanEnumFileHandle | ScanEnumDirectoryHandle, what: string): void {
  if (!handle || typeof handle !== 'object') throw new Error(`Invalid scan ${what}: expected a handle object`);
  if (handle.kind !== 'file' && handle.kind !== 'directory') {
    throw new Error(`Invalid scan ${what} kind: ${String((handle as { kind?: unknown }).kind)}`);
  }
  if (typeof handle.name !== 'string' || handle.name.length === 0 || handle.name.includes('/') || handle.name.includes('\0')) {
    throw new Error(`Invalid scan ${what} name: expected a plain file name`);
  }
  if (handle.kind === 'directory' && typeof (handle as ScanEnumDirectoryHandle).values !== 'function') {
    throw new Error('Invalid scan directory: missing values()');
  }
}

/** Walk one root directory, yielding files with root-relative paths. */
export async function* enumerateScanDirectory(
  directory: ScanEnumDirectoryHandle,
  options: ScanEnumerationOptions = {}
): AsyncGenerator<ScanEnumeratedFile> {
  checkHandle(directory, 'root');
  if (directory.kind !== 'directory') throw new Error('Invalid scan root: expected a directory handle');
  const recursive = options.recursive ?? true;
  const check = options.check ?? (() => undefined);
  const maxDepth = options.maxDepth ?? SCAN_ENUM_MAX_DEPTH;
  const maxVisited = options.maxVisited ?? SCAN_ENUM_MAX_VISITED;
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 0) throw new Error(`Invalid scan max depth: ${String(maxDepth)}`);
  if (!Number.isSafeInteger(maxVisited) || maxVisited < 0) throw new Error(`Invalid scan max visited: ${String(maxVisited)}`);
  const state = { visited: 0 };
  yield* walk(directory, '', 0, { recursive, check, maxDepth, maxVisited, state });
}

interface WalkOptions {
  readonly recursive: boolean;
  readonly check: () => void;
  readonly maxDepth: number;
  readonly maxVisited: number;
  readonly state: { visited: number };
}

async function* walk(
  directory: ScanEnumDirectoryHandle,
  prefix: string,
  depth: number,
  options: WalkOptions
): AsyncGenerator<ScanEnumeratedFile> {
  if (depth >= options.maxDepth) throw new Error(`Scan directory depth exceeds ${options.maxDepth}`);
  for await (const handle of directory.values()) {
    options.check();
    options.state.visited += 1;
    if (options.state.visited > options.maxVisited) {
      throw new Error(`Scan visited-entry budget exceeded (${options.maxVisited})`);
    }
    checkHandle(handle, 'entry');
    const relative = prefix ? `${prefix}/${handle.name}` : handle.name;
    if (handle.kind === 'file') {
      yield { handle, path: relative };
    } else if (options.recursive) {
      yield* walk(handle as ScanEnumDirectoryHandle, relative, depth + 1, options);
    }
  }
}
