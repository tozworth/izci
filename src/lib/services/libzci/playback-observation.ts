import type { CoreSnapshot } from './protocol';
import { mapCoreSnapshot, mapModulePosition } from './snapshot';
import {
  extractEngineObservation,
  engineGainScheduleKey,
  type CoreEngineObservation
} from './engine-observation';
import { hasPendingPlayCounts, hasSkippedPlayCounts } from './play-counts';

/**
 * Playback-ready observation for the A2 Svelte shell.
 *
 * Stream/module players currently map engine snapshots to the transport
 * facade (`mapCoreSnapshot`) but drop the shared session's effective gain
 * and play-count credit. This module composes that mapping with the
 * validated engine observation so a single pure call yields everything the
 * shell needs for one snapshot:
 *
 * - `playback`: existing transport mapping (state/time/duration/backend);
 * - `position`: live module order/pattern/row (`null` for streams);
 * - `observation`: validated normalization/play-counts (nulls when absent);
 * - `gainKey`: `${generation}/${revision}` gate for worklet `gain-schedule`;
 * - pending/skipped flags for display.
 *
 * Nothing here posts commands, touches stores, or starts audio. Players keep
 * their snapshot/pattern callbacks (`mapCoreSnapshot`); the document tick
 * (`planDocumentTick`) adopts this composer without changing the
 * `PlaybackSnapshot` contract.
 */

export interface PlaybackObservation {
  readonly playback: ReturnType<typeof mapCoreSnapshot>;
  readonly position: ReturnType<typeof mapModulePosition>;
  readonly observation: CoreEngineObservation;
  readonly gainKey: string;
  readonly pendingPlayCounts: boolean;
  readonly skippedPlayCounts: boolean;
}

/**
 * Map one engine snapshot to its playback-ready observation. Malformed
 * present normalization/play-counts throw before they reach facades.
 */
export function mapPlaybackObservation(
  snapshot: CoreSnapshot,
  kind: 'stream' | 'module' = 'stream'
): PlaybackObservation {
  const playback = mapCoreSnapshot(snapshot, kind);
  const position = mapModulePosition(snapshot);
  const observation = extractEngineObservation(snapshot);
  const gainKey = engineGainScheduleKey(snapshot.generation, observation.normalizationRevision);
  return {
    playback,
    position,
    observation,
    gainKey,
    pendingPlayCounts: observation.playCounts ? hasPendingPlayCounts(observation.playCounts) : false,
    skippedPlayCounts: observation.playCounts ? hasSkippedPlayCounts(observation.playCounts) : false
  };
}
