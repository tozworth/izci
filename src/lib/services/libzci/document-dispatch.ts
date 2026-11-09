import type { CoreQueueCommand } from './queue-commands';
import type { ResolvedQueuePlayback } from './queue-playback';
import type { DocumentTickResult } from './document-tick';
import type { RestorePlan } from './restore-flow';
import {
  buildTrackItemForPlayback,
  type QueueTrackAdapterOptions,
  type QueueTrackLoad
} from './queue-track-adapter';

/**
 * Document dispatch composer for the A2 Svelte adoption.
 *
 * One document tick already yields everything from the same snapshot/load
 * (`planDocumentTick` via `DocumentTickLoop`): playback observation, the
 * restore plan, the progress checkpoint (Ended-suppressed), and the
 * once-per-generation Ended advance. The resolved live `File` comes from the
 * same load through `resolveQueuePlayback`, and the `TrackItem` DTO comes
 * from `buildTrackItemForPlayback`. Without a pinned call-site agreement,
 * future loop wiring could post checkpoints in one order, advance in
 * another, and load a stale or missing file.
 *
 * This module pins that dispatch without owning policy:
 *
 * - `commands` carries the tick checkpoint first, then the Ended `next`
 *   advance (mirroring the crude output `finished` path: final checkpoint +
 *   `next(ended:true)` once per generation);
 * - `load` is present only when the restore plan says `play` with a resolved
 *   playable load; `play` without a resolved load throws (caller bug — the
 *   tick and the resolution disagreed on the same load);
 * - adapter validation still rejects unplayable kinds that slipped past the
 *   restore plan; all other restore actions yield no load.
 *
 * Pure: no posting, no storage, no URLs, no audio. The caller posts
 * `commands` through the owner client and loads `load` through the
 * transport. Not wired into production yet.
 */

export interface DocumentDispatchInput {
  readonly tick: DocumentTickResult;
  readonly resolved: ResolvedQueuePlayback | null;
  readonly adapterOptions?: QueueTrackAdapterOptions;
}

export interface DocumentDispatch {
  readonly commands: CoreQueueCommand[];
  readonly load: QueueTrackLoad | null;
  readonly restoreAction: RestorePlan['action'];
}

export function planDocumentDispatch(input: DocumentDispatchInput): DocumentDispatch {
  const commands: CoreQueueCommand[] = [];
  if (input.tick.checkpoint !== null) commands.push(input.tick.checkpoint);
  if (input.tick.endedAdvance.next !== null) commands.push(input.tick.endedAdvance.next);

  const restore = input.tick.restore;
  if (restore.action !== 'play') {
    return { commands, load: null, restoreAction: restore.action };
  }
  if (!input.resolved) {
    throw new Error('Inconsistent document tick: restore says play without a resolved load');
  }
  return {
    commands,
    load: buildTrackItemForPlayback(input.resolved, input.adapterOptions),
    restoreAction: restore.action
  };
}
