import { get } from 'svelte/store';
import {
  getFlaggedProfileStore,
  onFlaggedBindingChange
} from '$lib/services/libzci/flagged-binding';
import { runRestoreFlow } from '$lib/services/libzci/restore-flow';
import { buildTrackItemForPlayback } from '$lib/services/libzci/queue-track-adapter';
import type { CoreProfileStore } from '$lib/services/libzci/profile-store';
import type { CoreProfileObservation } from '$lib/services/libzci/profile-observation';
import { playerController } from '$lib/services/player-controller';
import type { TrackItem } from '$lib/types';

/**
 * Core→transport playback executor (A2f transport cutover, play half).
 *
 * Restore plans are computed (`flagged-restore`) but nothing acts on them:
 * the inspector queue is a readout with a core-side current marker while
 * audio still follows the legacy queue. This module closes that half of the
 * loop without touching legacy behavior: while a flag-gated profile binding
 * is live, explicit core navigation (Play/Next/Previous from any realm)
 * materializes the new current occurrence into the main-window transport
 * through the pinned restore→adapter chain (`runRestoreFlow` then
 * `buildTrackItemForPlayback` into `playerController.load` with autoplay).
 *
 * Follow rules (deliberate, review before changing):
 * - no boot blast: subscribing baselines the current occurrence and row
 *   count; only later changes act (same principle as the settings bridge);
 * - navigation-only: the executor fires when the current occurrence changes
 *   with the row count unchanged (explicit Play/Next/Previous, including
 *   repeat-all wraps). Selection changes that accompany membership changes
 *   stay silent — ingest auto-select (append + select together), removal of
 *   the current occurrence, and queue clears must not hijack or stop the
 *   transport (legacy still owns stop/Ended advance);
 * - unresolvable stays silent: `wait`/`re-add`/`grant-and-retry`/
 *   `select-track` plans and restore failures warn-and-skip instead of
 *   touching transport; a later share-listener nudge (`recheck`) retries
 *   the baselined current once its files land;
 * - one flight at a time: overlapping navigations serialize and a
 *   superseded run drops before loading, so rapid Next/Next/Previous ends
 *   on the last selection.
 *
 * Lives outside `libzci/` on purpose: the boundary gate keeps legacy
 * transport imports out of the seams. Wired in the main realm only — the
 * options realm owns no transport.
 */

export interface CoreTransportPlaybackDeps {
  readonly storeOf?: () => CoreProfileStore | null;
  readonly loadTrack?: (
    track: TrackItem,
    options: { autoPlay: boolean; initialPosition: number }
  ) => Promise<unknown>;
}

interface TransportBaseline {
  readonly current: number | null;
  readonly count: number;
}

function currentOf(observation: CoreProfileObservation): TransportBaseline {
  const rows = observation.queue?.rows ?? [];
  return {
    current: rows.find((row) => row.isCurrent)?.occurrenceId ?? null,
    count: rows.length
  };
}

export interface CoreTransportPlayback {
  /** Stop following (drops a pending flight, keeps transport as-is). */
  stop(): void;
  /** Retry the baselined current (ingest-share nudge once files land). */
  recheck(): void;
}

/**
 * Start executing explicit core navigation into the main transport.
 * No-ops while the flag is off. Only the main realm starts this.
 */
export function startCoreTransportPlayback(deps: CoreTransportPlaybackDeps = {}): CoreTransportPlayback {
  const storeOf = deps.storeOf ?? getFlaggedProfileStore;
  const loadTrack =
    deps.loadTrack ?? ((track, options) => playerController.load(track, options));
  let stopped = false;
  let baseline: TransportBaseline | null = null;
  let lastExecuted: number | null = null;
  let wanted: number | null = null;
  let tail: Promise<void> = Promise.resolve();
  let innerUnsubscribe: (() => void) | null = null;

  const execute = (occurrence: number): void => {
    wanted = occurrence;
    tail = tail
      .then(async () => {
        if (stopped || wanted !== occurrence) return;
        const store = storeOf();
        if (!store) return;
        let plan;
        try {
          plan = await runRestoreFlow(store.client, store.registry, get(store.access));
        } catch (error) {
          console.warn('[core-transport-playback] restore failed', String(error));
          return;
        }
        if (stopped || wanted !== occurrence) return;
        if (!plan || plan.action !== 'play') return;
        if (plan.occurrence !== occurrence) return;
        let load;
        try {
          load = buildTrackItemForPlayback({
            file: plan.file,
            occurrence: plan.occurrence,
            positionSeconds: plan.positionSeconds,
            subsong: plan.subsong,
            autoplay: true,
            displayPath: plan.displayPath,
            extension: plan.extension,
            kind: plan.kind
          });
        } catch (error) {
          console.warn('[core-transport-playback] track build failed', String(error));
          return;
        }
        if (stopped || wanted !== occurrence) return;
        try {
          await loadTrack(load.track, { autoPlay: true, initialPosition: load.initialPosition });
        } catch (error) {
          console.warn('[core-transport-playback] transport load failed', String(error));
          return;
        }
        if (!stopped && wanted === occurrence) lastExecuted = occurrence;
      })
      .catch((error: unknown) => {
        console.warn('[core-transport-playback] execution failed', String(error));
      });
  };

  const evaluate = (observation: CoreProfileObservation): void => {
    if (stopped) return;
    const seen = currentOf(observation);
    if (baseline === null) {
      baseline = seen;
      return;
    }
    const navigated =
      seen.current !== null && seen.current !== baseline.current && seen.count === baseline.count;
    baseline = seen;
    if (!navigated || seen.current === lastExecuted) return;
    execute(seen.current as number);
  };

  const recheck = (): void => {
    if (stopped || !baseline || baseline.current === null || baseline.current === lastExecuted) {
      return;
    }
    execute(baseline.current);
  };

  const attach = (): void => {
    if (innerUnsubscribe) {
      innerUnsubscribe();
      innerUnsubscribe = null;
    }
    if (stopped) return;
    const store = storeOf();
    if (!store) {
      baseline = null;
      return;
    }
    baseline = null;
    lastExecuted = null;
    innerUnsubscribe = store.observation.subscribe(evaluate);
  };

  attach();
  const detachBinding = onFlaggedBindingChange(() => {
    if (!stopped) attach();
  });

  return {
    stop: () => {
      stopped = true;
      wanted = null;
      if (innerUnsubscribe) {
        innerUnsubscribe();
        innerUnsubscribe = null;
      }
      detachBinding();
    },
    recheck
  };
}
