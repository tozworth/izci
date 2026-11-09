import {
  buildIngestRequest,
  INGEST_MAX_FILES,
  type CoreIngestRequest
} from './ingest-request';
import type { CoreProfileOutcome } from './owner-client';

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

/**
 * Post one validated ingest request through the owner channel. The future
 * binding passes a post that routes to the worker (owner) or the election
 * forwarder (follower); units pass a stub. Returns the owner outcome.
 */
export type IngestBatchPost = (request: CoreIngestRequest) => Promise<CoreProfileOutcome>;

/**
 * Split a drop and post every batch in order, collecting the owner
 * outcomes. Posting stays sequential (drop order preserved, worker load
 * bounded — mirroring `postDocumentDispatch`); a failing batch rejects
 * after earlier batches landed. Validation is inherited from the splitter,
 * so empty drops and handle mismatches throw before anything posts.
 */
export async function postIngestBatches(
  post: IngestBatchPost,
  files: File[],
  handles: unknown[] = [],
  open = true,
  requestFor?: (batch: number) => string
): Promise<CoreProfileOutcome[]> {
  const batches = splitIngestBatches(files, handles, open, requestFor);
  const outcomes: CoreProfileOutcome[] = [];
  for (const batch of batches) {
    outcomes.push(await post(batch));
  }
  return outcomes;
}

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
