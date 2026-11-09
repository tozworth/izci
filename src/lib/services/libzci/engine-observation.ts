import type { CoreSnapshot } from './protocol';
import { validateCoreNormalization, type CoreNormalization } from './normalization';
import { validatePlayCountSnapshot, type CorePlayCountSnapshot } from './play-counts';

/**
 * Engine normalization/play-count observation boundary for the A2 Svelte adoption.
 *
 * The shared Rust session (`libzci::Normalization`, `PlayCountSnapshot`) publishes
 * effective gain and consumed-media credit on every engine snapshot
 * (`WebEngine.snapshot()` carries `normalization`, `normalization_revision` and
 * `play_counts`; see the crude `protocol.ts` `Snapshot` and
 * `engine-worker.ts` gain-schedule key). The Svelte `CoreSnapshot` transport type
 * historically dropped those fields, so play-count/normalization sync from
 * observations had no typed contract.
 *
 * This module pins the document-side extraction without owning policy:
 *
 * - absent fields (older snapshots/tests) yield `null`, never throw;
 * - present fields are validated with the existing `normalization`/`play-counts`
 *   boundaries before they reach stores or the worklet bridge;
 * - `engineGainScheduleKey` mirrors the crude `${generation}/${revision}` gate
 *   so future worklet `gain-schedule` updates cannot drift the protocol.
 *
 * Nothing here posts commands, touches storage, or starts audio. Engine
 * attachment (`attach`/`context`), checkpoint issue, and profile `sync_playback`
 * remain open A2 work.
 */

export const ENGINE_MAX_REVISION = 9_007_199_254_740_991;

export interface CoreEngineObservation {
  readonly normalization: CoreNormalization | null;
  readonly normalizationRevision: number | null;
  readonly playCounts: CorePlayCountSnapshot | null;
}

/** Validate an engine `normalization_revision` before it gates gain updates. */
export function validateNormalizationRevision(value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > ENGINE_MAX_REVISION) {
    throw new Error(`Invalid normalization revision: ${String(value)}`);
  }
}

/**
 * Extract validated normalization/play-count observation from an engine snapshot.
 * Missing fields stay `null` (backward compatible); malformed present fields
 * throw before they reach facades or the audio bridge.
 */
export function extractEngineObservation(snapshot: CoreSnapshot): CoreEngineObservation {
  let normalization: CoreNormalization | null = null;
  let normalizationRevision: number | null = null;
  let playCounts: CorePlayCountSnapshot | null = null;

  const rawNormalization = (snapshot as { normalization?: unknown }).normalization;
  if (rawNormalization !== undefined && rawNormalization !== null) {
    validateCoreNormalization(rawNormalization as CoreNormalization);
    normalization = rawNormalization as CoreNormalization;
  }

  const rawRevision = (snapshot as { normalization_revision?: unknown }).normalization_revision;
  if (rawRevision !== undefined && rawRevision !== null) {
    validateNormalizationRevision(rawRevision);
    normalizationRevision = rawRevision as number;
  }

  const rawCounts = (snapshot as { play_counts?: unknown }).play_counts;
  if (rawCounts !== undefined && rawCounts !== null) {
    validatePlayCountSnapshot(rawCounts as CorePlayCountSnapshot);
    playCounts = rawCounts as CorePlayCountSnapshot;
  }

  return { normalization, normalizationRevision, playCounts };
}

/**
 * Gain-schedule cache key mirroring the crude engine worker
 * (`${generation}/${normalization_revision}`). Callers keep the last key and
 * only forward `gain-schedule` to the worklet when it changes.
 */
export function engineGainScheduleKey(generation: number, revision: number | null): string {
  if (!Number.isSafeInteger(generation) || generation < 0 || generation > ENGINE_MAX_REVISION) {
    throw new Error(`Invalid engine generation: ${String(generation)}`);
  }
  if (revision !== null) validateNormalizationRevision(revision);
  return `${generation}/${revision ?? 'none'}`;
}
