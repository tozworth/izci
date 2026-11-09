import { validateScanObservation, type CoreScanObservation } from './scan-observation';

/**
 * Shared liveness payload for election snapshots.
 *
 * The owner document publishes its profile liveness on the election channel
 * (`owner-channel.ts` `publish`); attached documents observe it to render
 * access/scan state and detect owner loss (see `tickElection`’s
 * `ownership: 'owner lost; reopening paused'` fallback, mirroring the crude
 * `BrowserRuntime` `ownership` field). Full queue/catalog pages stay on the
 * owner worker’s `snapshot`/`catalog_query` channels; this payload carries
 * only what liveness needs:
 *
 * - `access`: owner access string (`''` before the first snapshot);
 * - `scan`: validated scan observation;
 * - `revision`: queue revision (`null` before the first snapshot);
 * - `ownership`: `'owner'` from the publisher, `'attached'` after a client
 *   rebroadcasts (mirrors the crude `ownership` marker).
 *
 * Nothing here opens channels, workers, or storage.
 */

export type SharedOwnership = 'owner' | 'attached';

export interface SharedLiveness {
  readonly access: string;
  readonly scan: CoreScanObservation;
  readonly revision: number | null;
  readonly ownership: SharedOwnership;
}

const SHARED_MAX_REVISION = 9_007_199_254_740_991;

/** Build a validated liveness payload for channel publication. */
export function buildSharedLiveness(
  access: string,
  scan: CoreScanObservation,
  revision: number | null,
  ownership: SharedOwnership = 'owner'
): SharedLiveness {
  if (typeof access !== 'string') throw new Error('Invalid shared liveness access: expected string');
  validateScanObservation(scan);
  if (revision !== null) {
    if (!Number.isSafeInteger(revision) || revision < 0 || revision > SHARED_MAX_REVISION) {
      throw new Error(`Invalid shared liveness revision: ${String(revision)}`);
    }
  }
  if (ownership !== 'owner' && ownership !== 'attached') {
    throw new Error(`Invalid shared ownership: ${String(ownership)}`);
  }
  return { access, scan, revision, ownership };
}

/** Validate a received liveness payload before it reaches stores. */
export function validateSharedLiveness(value: unknown): asserts value is SharedLiveness {
  const payload = value as Partial<SharedLiveness> | null;
  if (typeof payload !== 'object' || payload === null) {
    throw new Error('Invalid shared liveness: expected an object');
  }
  if (typeof payload.access !== 'string') {
    throw new Error('Invalid shared liveness access: expected string');
  }
  validateScanObservation(payload.scan as CoreScanObservation);
  if (payload.revision !== null && payload.revision !== undefined) {
    if (!Number.isSafeInteger(payload.revision) || (payload.revision as number) < 0 || (payload.revision as number) > SHARED_MAX_REVISION) {
      throw new Error(`Invalid shared liveness revision: ${String(payload.revision)}`);
    }
  }
  if (payload.ownership !== 'owner' && payload.ownership !== 'attached') {
    throw new Error(`Invalid shared ownership: ${String(payload.ownership)}`);
  }
}

/** True when the payload announces an attached (non-owner) document. */
export function isAttachedLiveness(payload: SharedLiveness): boolean {
  return payload.ownership === 'attached';
}
