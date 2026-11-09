import {
  buildIngestRequest,
  INGEST_MAX_FILES,
  type CoreIngestRequest
} from './ingest-request';

/**
 * Ingest batch splitter for oversized picker drops.
 *
 * The owner `ingest` channel accepts `1..10_000` files per request with
 * parallel handles empty or one per file (`ingest-request.ts`); larger drops
 * fail worker-side after passing document validation. This module pins the
 * pure splitter so huge folder drops fail fast into right-sized validated
 * requests before workers or SQL:
 *
 * - greedy fill in drop order (stable retries keep stable batching);
 * - handle pairing travels with its file (parallel slices, never re-paired);
 * - every emitted batch revalidates through `buildIngestRequest` (per-file
 *   1 GiB cap, handle objects, request ids).
 *
 * Nothing here reads bytes, opens pickers/workers, or writes SQL.
 */

/** Split files (+ parallel handles) into validated ingest requests. */
export function splitIngestBatches(
  files: File[],
  handles: unknown[] = [],
  open = true,
  requestFor?: (batch: number) => string
): CoreIngestRequest[] {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('Invalid ingest batch: expected a non-empty files array');
  }
  if (!Array.isArray(handles) || (handles.length !== 0 && handles.length !== files.length)) {
    throw new Error('Invalid ingest handles: expected empty or one per file');
  }
  if (typeof open !== 'boolean') {
    throw new Error('Invalid ingest open: expected boolean');
  }
  const batches: CoreIngestRequest[] = [];
  for (let offset = 0; offset < files.length; offset += INGEST_MAX_FILES) {
    const batchFiles = files.slice(offset, offset + INGEST_MAX_FILES);
    const batchHandles = handles.length === 0 ? [] : handles.slice(offset, offset + INGEST_MAX_FILES);
    batches.push(
      buildIngestRequest(batchFiles, batchHandles, open, requestFor?.(batches.length))
    );
  }
  return batches;
}
