import type { OwnerIncomingMessage } from './owner-client';
import { validateQueueSnapshot, type CoreProfileQueueState } from './queue-snapshot';
import { validateScanObservation, type CoreScanObservation } from './scan-observation';

/**
 * Owner-to-follower snapshot relay for the A2 Svelte adoption.
 *
 * The election channel already carries sequenced `snapshot`/`ack` traffic
 * with one snapshot in flight per client (`election-client.ts`), and
 * `OwnerChannel.publish`/`onObservation` expose it — but nothing fed worker
 * snapshots in or applied them on arrival, so followers observed roles plus
 * their own forwarded results while their queue/access/scan facades stayed
 * idle. This module pins the relay payload contract without owning channels,
 * workers, or timers:
 *
 * - `toRelayObservation` projects one worker profile snapshot to the
 *   channel payload (unknown keys dropped so worker-internal fields never
 *   cross documents);
 * - `fromRelayObservation` validates a received payload back into an owner
 *   snapshot message, or `null` when malformed (extra keys such as the
 *   owner-loss `ownership` note are ignored, missing/invalid core fields
 *   reject). Callers feed non-null results to `CoreOwnerClient.handleMessage`,
 *   whose revision guards keep late/duplicate deliveries harmless.
 *
 * Nothing here posts messages, opens workers, or touches storage.
 */

export interface RelaySnapshotObservation {
  profile: CoreProfileQueueState;
  access?: string;
  scan?: CoreScanObservation;
}

export interface RelaySnapshotInput {
  profile: CoreProfileQueueState;
  access?: string;
  scan?: CoreScanObservation;
}

/** Project one worker snapshot to the election payload. Pure. */
export function toRelayObservation(snapshot: RelaySnapshotInput): RelaySnapshotObservation {
  return { profile: snapshot.profile, access: snapshot.access, scan: snapshot.scan };
}

/**
 * Validate one election payload back into an owner snapshot message.
 * Returns `null` for malformed traffic (non-objects, missing/invalid
 * profile, non-string access, invalid scan) so callers can ignore it like
 * any other malformed channel message.
 */
export function fromRelayObservation(observation: unknown): OwnerIncomingMessage | null {
  if (typeof observation !== 'object' || observation === null) return null;
  const { profile, access, scan } = observation as Record<string, unknown>;
  try {
    validateQueueSnapshot(profile as CoreProfileQueueState);
  } catch {
    return null;
  }
  if (access !== undefined && typeof access !== 'string') return null;
  if (scan !== undefined) {
    try {
      validateScanObservation(scan as CoreScanObservation);
    } catch {
      return null;
    }
  }
  return {
    type: 'snapshot',
    profile: profile as CoreProfileQueueState,
    ...(access === undefined ? {} : { access }),
    ...(scan === undefined ? {} : { scan: scan as CoreScanObservation })
  };
}
