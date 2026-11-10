import { validateQueueRequestId } from './queue-commands';

/**
 * Document-side boundary for the file-carrying catalog `add` upload.
 *
 * JSON `catalog` `add` commands already pin probed media inputs, but a
 * Svelte document cannot probe bytes or normalize metadata: probing runs
 * through pooled facts-only workers and normalization through generated WASM,
 * both owned worker-side (the same split the managed-scan execution uses).
 * The crude avoids this by probing + normalizing worker-side
 * (`browser-catalog.ts` `addFiles`) before issuing the core `add` command.
 * This module pins the same contract for the Svelte owner worker without
 * probing bytes, staging handles, or writing SQL:
 *
 * - `validateFileHandle` duck-types a genuine file handle
 *   (`kind === 'file'`, non-empty `name`, `isSameEntry` function) so plain
 *   objects fail fast before touching the channel;
 * - `validateAddFilesRequest` validates one upload (`files` + parallel or
 *   empty `handles` + `verifyUnknown` flag + durable request id);
 * - `buildAddFilesRequest` builds the validated `add_files` upload.
 *
 * Batch budgets mirror the crude (`1..256` files) and the ingest size guard
 * (1 GiB per file). Nothing here probes, stages, posts, or touches storage;
 * the worker owns probing/normalization/staging/completion and the owner
 * client owns posting.
 */

export interface CoreAddFilesRequest {
  readonly files: File[];
  /** Parallel to `files` when the picker provided handles, else empty (ephemeral sources). */
  readonly handles: unknown[];
  readonly verifyUnknown: boolean;
  readonly request: string;
}

export const ADD_FILES_MAX_FILES = 256;
export const ADD_FILES_MAX_FILE_BYTES = 1_073_741_824;

function isFile(value: unknown): value is File {
  return (
    typeof File !== 'undefined' &&
    value instanceof File &&
    typeof (value as File).name === 'string'
  );
}

function isFileHandle(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const handle = value as { kind?: unknown; name?: unknown; isSameEntry?: unknown };
  return (
    handle.kind === 'file' &&
    typeof handle.name === 'string' &&
    handle.name.length > 0 &&
    typeof handle.isSameEntry === 'function'
  );
}

/** Fail fast unless `handle` looks like a genuine file handle. */
export function validateFileHandle(handle: unknown): void {
  if (!isFileHandle(handle)) {
    throw new Error('Invalid file handle: expected a genuine FileSystemFileHandle');
  }
}

/** Validate one `add_files` upload before it reaches the channel. */
export function validateAddFilesRequest(input: CoreAddFilesRequest): void {
  if (!Array.isArray(input.files) || input.files.length === 0 || input.files.length > ADD_FILES_MAX_FILES) {
    throw new Error(`Invalid add_files files: expected 1..${ADD_FILES_MAX_FILES} files`);
  }
  for (const file of input.files) {
    if (!isFile(file)) throw new Error('Invalid add_files file: expected a genuine File');
    if (file.size > ADD_FILES_MAX_FILE_BYTES) {
      throw new Error(`Invalid add_files file size: ${file.name} exceeds 1 GiB`);
    }
  }
  if (!Array.isArray(input.handles) || (input.handles.length !== 0 && input.handles.length !== input.files.length)) {
    throw new Error('Invalid add_files handles: expected empty or one per file');
  }
  for (const handle of input.handles) validateFileHandle(handle);
  if (typeof input.verifyUnknown !== 'boolean') {
    throw new Error('Invalid add_files verifyUnknown: expected boolean');
  }
  validateQueueRequestId(input.request);
}

/** Build a validated `add_files` upload (handles kept, request kept). */
export function buildAddFilesRequest(
  files: File[],
  handles: unknown[] = [],
  verifyUnknown = true,
  request: string
): CoreAddFilesRequest {
  const built: CoreAddFilesRequest = { files: [...files], handles: [...handles], verifyUnknown, request };
  validateAddFilesRequest(built);
  return built;
}
