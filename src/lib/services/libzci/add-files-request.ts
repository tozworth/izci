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
  validateAddFilesUpload(input.files, input.handles, input.verifyUnknown);
  if (input.files.length > ADD_FILES_MAX_FILES) {
    throw new Error(`Invalid add_files files: expected 1..${ADD_FILES_MAX_FILES} files`);
  }
  validateQueueRequestId(input.request);
}

/**
 * Validate an `add_files` file set without the per-request file cap, so
 * multi-request uploads fail fast before the first post instead of
 * half-adding. Message shapes mirror `validateAddFilesRequest`.
 */
export function validateAddFilesUpload(files: File[], handles: unknown[], verifyUnknown: boolean): void {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error(`Invalid add_files files: expected 1..${ADD_FILES_MAX_FILES} files`);
  }
  for (const file of files) {
    if (!isFile(file)) throw new Error('Invalid add_files file: expected a genuine File');
    if ((file as File).size > ADD_FILES_MAX_FILE_BYTES) {
      throw new Error(`Invalid add_files file size: ${(file as File).name} exceeds 1 GiB`);
    }
  }
  if (!Array.isArray(handles) || (handles.length !== 0 && handles.length !== files.length)) {
    throw new Error('Invalid add_files handles: expected empty or one per file');
  }
  for (const handle of handles) validateFileHandle(handle);
  if (typeof verifyUnknown !== 'boolean') {
    throw new Error('Invalid add_files verifyUnknown: expected boolean');
  }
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
