import { SCAN_BATCH_MAX, validateStageBatch } from './scan-batch';
import { PROBE_MAX_BATCH_JSON, validateProbeMediaInput, type ProbeMediaInput } from './probe-input';

/**
 * Scan staging splitter for `stage_scan` batches.
 *
 * Managed scans reconcile only after a complete run: enumeration yields
 * files, probing builds `MediaInput` entries, and the owner stages them in
 * bounded batches before `finish_scan`. Core accepts `1..256` entries and at
 * most 4 MiB of JSON per `stage_scan` call; oversized stages roll back the
 * whole batch without publishing membership. This module pins the pure
 * splitter so oversized corpora fail fast into right-sized payloads before
 * workers or SQL:
 *
 * - greedy fill in input order (stable rescans keep stable batching);
 * - a batch closes before adding an entry that would exceed 256 entries or
 *   4 MiB of encoded JSON;
 * - a single entry over 4 MiB throws (it can never be staged);
 * - every emitted batch revalidates through the envelope + entry + cap
 *   gates.
 *
 * Nothing here enumerates, probes bytes, opens workers, or writes SQL.
 */

/** Split staged inputs into `stage_scan` payloads (count + JSON capped). */
export function splitStageBatches(media: readonly ProbeMediaInput[], token: string): ProbeMediaInput[][] {
  if (!Array.isArray(media) || media.length === 0) {
    throw new Error('Invalid scan batch: expected a non-empty media array');
  }
  for (const entry of media) validateProbeMediaInput(entry);
  const batches: ProbeMediaInput[][] = [];
  let current: ProbeMediaInput[] = [];
  let currentJson = 2; // `[` + `]`
  for (const entry of media) {
    const entryJson = JSON.stringify(entry).length;
    if (entryJson + 2 > PROBE_MAX_BATCH_JSON) {
      throw new Error(`Invalid scan batch: single entry exceeds 4 MiB (${entryJson} chars)`);
    }
    const separator = current.length > 0 ? 1 : 0; // `,`
    if (current.length >= SCAN_BATCH_MAX || currentJson + separator + entryJson > PROBE_MAX_BATCH_JSON) {
      validateStageBatch(token, current);
      batches.push(current);
      current = [];
      currentJson = 2;
    }
    current.push(entry);
    currentJson += (current.length > 1 ? 1 : 0) + entryJson;
  }
  if (current.length > 0) {
    validateStageBatch(token, current);
    batches.push(current);
  }
  return batches;
}

/** Encode one batch to its `stage_scan` JSON payload (revalidates the cap). */
export function encodeStageBatch(batch: readonly ProbeMediaInput[], token: string): string {
  validateStageBatch(token, batch);
  for (const entry of batch) validateProbeMediaInput(entry);
  const encoded = JSON.stringify(batch);
  if (encoded.length > PROBE_MAX_BATCH_JSON) {
    throw new Error(`Invalid scan batch: encoded media exceeds 4 MiB (${encoded.length} chars)`);
  }
  return encoded;
}
