import {
  buildAppendCommand,
  CORE_MAX_APPEND_BATCH,
  type CoreQueueCommand
} from './queue-commands';
import { executeOwnerCommand } from './owner-command-dispatch';
import type { CoreOwnerClient, CoreProfileOutcome } from './owner-client';
import type { TrackItem } from '$lib/types';

/**
 * Append batch splitter for oversized queue drops.
 *
 * Core accepts `1..10_000` sources per `append` command; larger drops fail
 * worker-side after passing document validation — the same drift class
 * fixed for ingest (hundred-ninth slice) and catalog `add`/`remove`. This
 * module pins the pure splitter so huge multi-select drops fail fast into
 * right-sized validated commands before workers or SQL:
 *
 * - greedy fill in drop order (stable retries keep stable batching);
 * - staged keys stay unique across batches: a string prefix becomes
 *   `<prefix>/<batch>` per batch (entries `<prefix>/<batch>/<index>`), a
 *   factory owns its scheme, and no prefix keeps the default
 *   `svelte/<track.id>` keys;
 * - every emitted batch revalidates through `buildAppendCommand`.
 *
 * Nothing here reads files, opens workers, or writes SQL.
 *
 * The posting step (`postAppendBatches`) splits via the existing splitter
 * (inheriting its budgets and validation) and posts sequentially through
 * `executeOwnerCommand` — drop order preserved, worker load bounded,
 * mirroring `postIngestBatches` / `postDocumentDispatch` — collecting the
 * owner outcomes. Validation throws before anything posts; a failing batch
 * rejects after earlier batches landed.
 */

/**
 * Split tracks and post every batch in order through the owner client,
 * collecting the owner outcomes. Posting stays sequential (drop order
 * preserved, worker load bounded — mirroring `postIngestBatches`); a
 * failing batch rejects after earlier batches landed.
 */
export async function postAppendBatches(
  client: CoreOwnerClient,
  tracks: TrackItem[],
  keyPrefix?: string | ((batch: number) => string)
): Promise<CoreProfileOutcome[]> {
  const batches = splitAppendBatches(tracks, keyPrefix);
  const outcomes: CoreProfileOutcome[] = [];
  for (const batch of batches) {
    outcomes.push((await executeOwnerCommand(client, batch)) as CoreProfileOutcome);
  }
  return outcomes;
}

/** Split tracks into validated `append` commands (count-capped, in order). */
export function splitAppendBatches(
  tracks: TrackItem[],
  keyPrefix?: string | ((batch: number) => string)
): CoreQueueCommand[] {
  if (!Array.isArray(tracks) || tracks.length === 0) {
    throw new Error(`Invalid append batch: expected 1..${CORE_MAX_APPEND_BATCH} tracks`);
  }
  const prefixFor =
    typeof keyPrefix === 'function'
      ? keyPrefix
      : typeof keyPrefix === 'string'
        ? (batch: number): string => `${keyPrefix}/${batch}`
        : undefined;
  const batches: CoreQueueCommand[] = [];
  for (let offset = 0; offset < tracks.length; offset += CORE_MAX_APPEND_BATCH) {
    const batch = tracks.slice(offset, offset + CORE_MAX_APPEND_BATCH);
    batches.push(buildAppendCommand(batch, prefixFor?.(batches.length)));
  }
  return batches;
}
