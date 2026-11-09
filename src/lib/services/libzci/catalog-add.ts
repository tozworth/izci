import {
  CATALOG_MAX_ADD_BATCH,
  buildAddMediaCommand,
  serializeCatalogCommand
} from './catalog-commands';
import { executeOwnerCommand } from './owner-command-dispatch';
import type { CoreCatalogOutcome, CoreOwnerClient } from './owner-client';
import {
  buildProbeMediaInput,
  probeKindForFacts,
  validateProbeMediaInput,
  type ProbeFacts,
  type ProbeMediaInput
} from './probe-input';
import type { CoreSourceReference } from './queue-snapshot';

/**
 * Catalog `add` batch splitter for picker Add flows.
 *
 * Scans stage through `stage_scan` (see `scan-staging.ts`); picker Add flows
 * post `catalog` `add` commands directly. Core accepts `1..256` media entries
 * per `add` and at most 4 MiB of JSON per `catalog_request` — oversized adds
 * fail core-side after passing document validation (the same class of drift
 * fixed for `remove` in the eighty-third slice). This module pins the pure
 * input builder (probe facts + normalized metadata → `MediaInput`) and the
 * splitter so larger corpora fail fast into right-sized commands before
 * workers or SQL:
 *
 * - picker entries carry their already-normalized metadata document
 *   (`normalize_metadata`/`image_metadata` run worker-side in generated WASM;
 *   nothing here calls it);
 * - kind derives from probe facts (`org.openmpt.libopenmpt` /
 *   `hivelytracker.replay` → `module`, image facts → `image`, else `audio`,
 *   mirroring `scan-run.ts`);
 * - greedy fill in input order (stable retries keep stable batching);
 * - a batch closes before adding an entry that would exceed 256 entries or
 *   the 4 MiB command envelope;
 * - a single entry whose command exceeds 4 MiB throws (it can never commit);
 * - every emitted batch revalidates through `buildAddMediaCommand`.
 *
 * Nothing here enumerates, probes bytes, opens workers, or writes SQL.
  *
  * The posting step (`postAddMediaBatches`) splits via the existing splitter
  * (inheriting its count + 4 MiB envelope budgets and validation), builds one
  * `add` command per batch, and posts sequentially through
  * `executeOwnerCommand` — input order preserved, worker load bounded,
  * mirroring `postRemoveMediaBatches` / `postAppendBatches` /
  * `postIngestBatches` — collecting the owner outcomes (`add` is
  * catalog-channel per the router). Validation throws before anything posts;
  * a failing batch rejects after earlier batches landed.
 */

export const CATALOG_ADD_MAX_JSON = 4 * 1024 * 1024;

/** One picker file with its probe facts and normalized metadata document. */
export interface AddProbeEntry {
  readonly file: Pick<File, 'size' | 'lastModified'>;
  readonly source: CoreSourceReference;
  readonly facts: ProbeFacts;
  readonly metadata: Record<string, unknown>;
}

/**
 * Build validated `MediaInput` entries from picker probe results.
 * Kind mirrors `scan-run.ts`; metadata must already be the normalized
 * document (worker-side WASM output). Malformed entries throw before workers.
 */
export function buildAddInputs(entries: readonly AddProbeEntry[]): ProbeMediaInput[] {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error('Invalid add batch: expected a non-empty probe array');
  }
  return entries.map((entry) => {
    const kind = entry.facts.kind === 'image' ? 'image' : probeKindForFacts(entry.facts);
    return buildProbeMediaInput(entry.source, entry.file, kind, entry.metadata);
  });
}

/** Split probed inputs into `add` command payloads (count + JSON capped). */
export function splitAddMediaBatches(media: readonly ProbeMediaInput[]): ProbeMediaInput[][] {
  if (!Array.isArray(media) || media.length === 0) {
    throw new Error('Invalid add batch: expected a non-empty media array');
  }
  for (const entry of media) validateProbeMediaInput(entry);
  const batches: ProbeMediaInput[][] = [];
  let current: ProbeMediaInput[] = [];
  let currentJson = 2; // `[` + `]` for the media array
  for (const entry of media) {
    const entryJson = JSON.stringify(entry).length;
    // Single entry must fit its own command envelope.
    if (encodeAddCommandLength([entry]) > CATALOG_ADD_MAX_JSON) {
      throw new Error(`Invalid add batch: single entry exceeds 4 MiB (${entryJson} chars)`);
    }
    const separator = current.length > 0 ? 1 : 0; // `,`
    if (current.length >= CATALOG_MAX_ADD_BATCH || currentJson + separator + entryJson > CATALOG_ADD_MAX_JSON) {
      buildAddMediaCommand(current);
      batches.push(current);
      current = [];
      currentJson = 2;
    }
    current.push(entry);
    currentJson += (current.length > 1 ? 1 : 0) + entryJson;
  }
  if (current.length > 0) {
    buildAddMediaCommand(current);
    // Media-array cap leaves ~25 chars of envelope headroom, but verify the
    // real command envelope before returning.
    if (encodeAddCommandLength(current) > CATALOG_ADD_MAX_JSON) {
      throw new Error('Invalid add batch: encoded command exceeds 4 MiB');
    }
    batches.push(current);
  }
  return batches;
}

/** Encoded length of one `add` command (validates the batch first). */
function encodeAddCommandLength(batch: readonly ProbeMediaInput[]): number {
  return serializeCatalogCommand(buildAddMediaCommand([...batch])).length;
}

/**
 * Split probed inputs and post every batch's `add` command in order through
 * the owner client, collecting the owner outcomes. Posting stays sequential
 * (input order preserved, worker load bounded — mirroring
 * `postRemoveMediaBatches`); a failing batch rejects after earlier batches
 * landed.
 */
export async function postAddMediaBatches(
  client: CoreOwnerClient,
  media: readonly ProbeMediaInput[]
): Promise<CoreCatalogOutcome[]> {
  const batches = splitAddMediaBatches(media);
  const outcomes: CoreCatalogOutcome[] = [];
  for (const batch of batches) {
    outcomes.push((await executeOwnerCommand(client, buildAddMediaCommand([...batch]))) as CoreCatalogOutcome);
  }
  return outcomes;
}

/** Encode one batch to its `catalog` `add` command JSON (revalidates caps). */
export function encodeAddMediaCommand(batch: readonly ProbeMediaInput[]): string {
  const command = buildAddMediaCommand([...batch]);
  const encoded = serializeCatalogCommand(command);
  if (encoded.length > CATALOG_ADD_MAX_JSON) {
    throw new Error(`Invalid add batch: encoded command exceeds 4 MiB (${encoded.length} chars)`);
  }
  return encoded;
}
