import { get } from 'svelte/store';
import {
  getFlaggedProfileStore,
  onFlaggedBindingChange
} from '$lib/services/libzci/flagged-binding';
import { runRestoreFlow } from '$lib/services/libzci/restore-flow';
import {
  buildTrackItemForPlayback,
  CORE_DRIVEN_TRACK_ID_PREFIX
} from '$lib/services/libzci/queue-track-adapter';
import type { CoreProfileStore } from '$lib/services/libzci/profile-store';
import type { CoreProfileObservation } from '$lib/services/libzci/profile-observation';
import { playerController } from '$lib/services/player-controller';
import { playbackSettings } from '$lib/stores/playback-settings';
import { withTimeout } from '$lib/utils/async';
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
 *   repeat-all wraps). Ingest auto-selects (append + select together) stay
 *   silent;
 * - removal unloads: when queued occurrences disappear and the executed (or
 *   in-flight) occurrence is among them while the transport still holds its
 *   core-driven track, the transport unloads (mirroring legacy removal of the
 *   playing track). In-flight loads for removed occurrences drop before
 *   touching transport; removals that leave transport on other content stay
 *   silent;
 * - position intents follow: a core reset to ~zero on the executed occurrence
 *   (Previous policy restarts, manual checkpoints to zero, restore-at-zero)
 *   seeks the transport there when it still holds that track, and larger
 *   forward jumps seek it too (manual checkpoints away from zero). Echoes
 *   from checkpoint-sync land within threshold of live transport and stay silent, so the two directions converge;
 * - unresolvable stays silent: `wait`/`re-add`/`grant-and-retry`/
 *   `select-track` plans warn-and-skip instead of touching transport; a later
 *   share-listener nudge (`recheck`) retries the baselined current once its
 *   files land (failed loads retry only on explicit navigation);
 * - failure reports and stays: restore/build/load failures (including hung
 *   loads past the timeout) report through the transport error channel and
 *   leave transport and core where they are — never auto-advance past the
 *   failure and never unload. A later navigation retries; share-nudges skip
 *   failed occurrences so the visible error survives until explicit retry;
 * - transitions fade: zero-position loads honor the configured manual
 *   transition (fadeout drains the outgoing bundle first, crossfade overlaps
 *   through the staged bundle, unstaged loads delegate to the legacy
 *   transition); restores and seeks never fade. True end-of-track pre-End
 *   overlap timing stays future work.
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
  readonly unloadTransport?: () => void;
  readonly transportTrackOf?: () => TrackItem | null;
  readonly reportTransportError?: (message: string) => void;
  /** Load budget before a hung transport load reports instead of stalling. */
  readonly loadTimeoutMs?: number;
  readonly seekTransport?: (seconds: number) => void;
  readonly transportPositionOf?: () => number | null;
  readonly hasPreparedTrack?: (trackId: string) => boolean;
  readonly commitPrepared?: (trackId: string, fadeSeconds?: number) => boolean;
  /** Manual-transition policy (mode + duration); defaults to the live playback settings. */
  readonly transitionPolicyOf?: () => CoreTransitionPolicy;
  /** Full legacy transition (prepare/commit or fade-then-load); defaults to the controller. */
  readonly transitionToTransport?: (
    track: TrackItem,
    mode: 'fadeout' | 'crossfade',
    durationSeconds: number
  ) => Promise<unknown>;
  /** Drain the outgoing bundle before a fadeout commit; defaults to the controller. */
  readonly fadeOutTransport?: (durationSeconds: number) => void;
  /** Bounded wait (fadeout drain); injectable so tests never sleep. */
  readonly delayMs?: (ms: number) => Promise<void>;
}

/** Manual-transition policy the executor honors on zero-position loads. */
export interface CoreTransitionPolicy {
  readonly mode: 'none' | 'fadeout' | 'crossfade';
  readonly durationSeconds: number;
}

export interface CoreTransitionPolicyInput {
  readonly transitionMode?: unknown;
  readonly gaplessPlayback?: unknown;
  readonly fadeDurationSeconds?: unknown;
  readonly manualTrackChangeFadePercent?: unknown;
}

/**
 * Resolve the executor transition policy from playback settings. Mirrors the
 * legacy manual-transition policy in `playback-commands.ts`
 * (`resolveEffectiveTransitionMode` + `resolveManualTransitionDurationSeconds`
 * over the same settings) so core-driven navigation fades exactly like manual
 * legacy track changes; restored positions bypass fades in both paths.
 */
export function resolveCoreTransitionPolicy(input: CoreTransitionPolicyInput): CoreTransitionPolicy {
  const requested = input.transitionMode === 'fadeout' || input.transitionMode === 'crossfade'
    ? input.transitionMode
    : 'none';
  const gapless = input.gaplessPlayback !== false;
  const mode = requested === 'crossfade' && !gapless ? 'fadeout' : requested;
  const fade = typeof input.fadeDurationSeconds === 'number' && Number.isFinite(input.fadeDurationSeconds)
    ? Math.max(input.fadeDurationSeconds, 0)
    : 0;
  const percent = typeof input.manualTrackChangeFadePercent === 'number'
    && Number.isFinite(input.manualTrackChangeFadePercent)
    ? Math.min(Math.max(input.manualTrackChangeFadePercent, 0), 100)
    : 0;
  return { mode, durationSeconds: fade * percent / 100 };
}

/** Live-settings policy: effective mode plus the manual-change fade duration. */
export function defaultCoreTransitionPolicy(): CoreTransitionPolicy {
  return resolveCoreTransitionPolicy(get(playbackSettings));
}

/** Hung loads report instead of stalling the queue behind them. */
export const CORE_TRANSPORT_LOAD_TIMEOUT_MS = 30_000;

/**
 * Core position resets at or below this restart the transport (Previous
 * policy restarts, manual checkpoints to zero, restore-at-zero). Larger
 * forward jumps follow when they move the transport beyond the threshold
 * below, so smooth checkpoint-sync echoes (which land near the live
 * transport position) never fight back.
 */
export const CORE_TRANSPORT_RESET_SECONDS = 0.5;

/**
 * Forward core jumps seek the transport only when they move it by more
 * than this. Checkpoint-sync echoes land within throttle noise of the live
 * position, so they stay silent; manual checkpoints (inspector position
 * edits, restores away from zero) differ by more and drive the transport.
 * Keeps the two checkpoint directions from fighting on 2 s fixtures.
 */
export const CORE_TRANSPORT_FOLLOW_THRESHOLD_SECONDS = 0.75;

interface TransportBaseline {
  readonly current: number | null;
  readonly count: number;
  readonly ids: Set<number>;
  readonly positionSeconds: number;
}

function currentOf(observation: CoreProfileObservation): TransportBaseline {
  const rows = observation.queue?.rows ?? [];
  return {
    current: rows.find((row) => row.isCurrent)?.occurrenceId ?? null,
    count: rows.length,
    ids: new Set(rows.map((row) => row.occurrenceId)),
    positionSeconds: observation.queue?.positionSeconds ?? 0
  };
}

/** Transport id the executor assigns one occurrence (mirrors the adapter default). */
function executorTrackId(occurrence: number): string {
  return `${CORE_DRIVEN_TRACK_ID_PREFIX}${occurrence}`;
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
  const unloadTransport = deps.unloadTransport ?? (() => playerController.unload());
  const transportTrackOf = deps.transportTrackOf ?? (() => get(playerController.currentTrack));
  const reportTransportError =
    deps.reportTransportError ?? ((message: string) => playerController.reportError(message));
  const loadTimeoutMs = deps.loadTimeoutMs ?? CORE_TRANSPORT_LOAD_TIMEOUT_MS;
  const seekTransport = deps.seekTransport ?? ((seconds: number) => playerController.seek(seconds));
  const transportPositionOf =
    deps.transportPositionOf ??
    (() => {
      try {
        const currentTime = get(playerController.snapshot).currentTime;
        return Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : null;
      } catch {
        return null;
      }
    });
  const hasPreparedTrack =
    deps.hasPreparedTrack ?? ((trackId: string) => playerController.hasPreparedTrack(trackId));
  const commitPrepared =
    deps.commitPrepared ?? ((trackId: string, fadeSeconds = 0) => playerController.commitPrepared(trackId, fadeSeconds));
  const transitionPolicyOf = deps.transitionPolicyOf ?? defaultCoreTransitionPolicy;
  const transitionToTransport =
    deps.transitionToTransport ??
    ((track: TrackItem, mode: 'fadeout' | 'crossfade', durationSeconds: number) =>
      playerController.transitionTo(track, mode, durationSeconds));
  const fadeOutTransport = deps.fadeOutTransport ?? ((durationSeconds: number) => playerController.fadeOut(durationSeconds));
  const delayMs =
    deps.delayMs ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let stopped = false;
  let baseline: TransportBaseline | null = null;
  let lastExecuted: number | null = null;
  let wanted: number | null = null;
  const failed = new Set<number>();
  let tail: Promise<void> = Promise.resolve();
  let innerUnsubscribe: (() => void) | null = null;

  const execute = (occurrence: number): void => {
    // Explicit navigation retries even a previously failed occurrence (the
    // user asked again); share-nudges (`recheck`) skip failed occurrences
    // below so a doomed retry cannot clear the visible error with a second
    // loading.
    failed.delete(occurrence);
    wanted = occurrence;
    tail = tail
      .then(async () => {
        if (stopped || wanted !== occurrence) return;
        const store = storeOf();
        if (!store) return;
        const fail = (stage: string, error: unknown): void => {
          // Failure policy (mirrors legacy playTrack): report through the
          // transport error channel and stay — never auto-advance past the
          // failure (cascades through bad files) and never unload (the
          // occurrence is still current). A later navigation retries; share-nudges
          // skip failed occurrences so a doomed retry cannot clear the visible
          // error with a second loading (the banner stays until explicit retry
          // or a new navigation).
          const message = `Could not play occurrence #${occurrence}: ${String(error)}`;
          console.warn(`[core-transport-playback] ${stage} failed`, String(error));
          failed.add(occurrence);
          try {
            reportTransportError(message);
          } catch (reportError) {
            console.warn('[core-transport-playback] error report failed', String(reportError));
          }
        };
        let plan;
        try {
          plan = await runRestoreFlow(store.client, store.registry, get(store.access));
        } catch (error) {
          fail('restore', error);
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
          fail('track build', error);
          return;
        }
        if (stopped || wanted !== occurrence) return;
        if (load.initialPosition === 0) {
          // Manual-transition policy (mirrors legacy playTrack): a configured
          // fadeout/crossfade with a positive manual duration fades the
          // switch instead of hard-cutting. Crossfades overlap through the
          // staged bundle; fadeouts drain the outgoing bundle first and then
          // commit it at full gain. Unstaged loads delegate to the full
          // legacy transition (which prepares itself). Restored positions
          // bypass (a prepared bundle starts at zero; seeks never fade).
          // True end-of-track pre-End overlap timing stays future work.
          const policy = transitionPolicyOf();
          const transitionMode = policy.mode;
          const fadeSeconds = transitionMode !== 'none'
            && Number.isFinite(policy.durationSeconds)
            && policy.durationSeconds > 0
            ? policy.durationSeconds
            : 0;
          if (fadeSeconds > 0 && transitionMode !== 'none') {
            if (
              transitionMode === 'fadeout'
              && hasPreparedTrack(load.track.id)
              && transportTrackOf() !== null
            ) {
              try {
                fadeOutTransport(fadeSeconds);
              } catch (error) {
                console.warn('[core-transport-playback] fadeout failed', String(error));
              }
              await delayMs(fadeSeconds * 1000);
              if (stopped || wanted !== occurrence) return;
            }
            try {
              if (
                hasPreparedTrack(load.track.id)
                && commitPrepared(load.track.id, transitionMode === 'crossfade' ? fadeSeconds : 0)
              ) {
                if (!stopped && wanted === occurrence) lastExecuted = occurrence;
                return;
              }
            } catch (error) {
              console.warn('[core-transport-playback] prepared commit failed', String(error));
            }
            try {
              await withTimeout(
                transitionToTransport(load.track, transitionMode, fadeSeconds),
                loadTimeoutMs + fadeSeconds * 1000,
                `transition to occurrence #${occurrence}`
              );
            } catch (error) {
              fail('transport transition', error);
              return;
            }
            if (stopped || wanted !== occurrence) return;
            // transitionTo resolves void even when its internal prepare
            // silently no-ops (e.g. an undecodable file): fall through to
            // the plain load path so failures stay loud and transport never
            // keeps stale content past a navigation (stale content would
            // corrupt restart-vs-step policy downstream).
            if (transportTrackOf()?.id === load.track.id) {
              if (!stopped && wanted === occurrence) lastExecuted = occurrence;
              return;
            }
          }
          // Prepared-source handoff: the prep coordinator stages the next
          // occurrence ahead of Ended, so committing it skips the reload
          // cycle. Restored positions bypass (a prepared bundle starts at
          // zero) and commit failures fall through to the load path.
          try {
            if (hasPreparedTrack(load.track.id) && commitPrepared(load.track.id, 0)) {
              if (!stopped && wanted === occurrence) lastExecuted = occurrence;
              return;
            }
          } catch (error) {
            console.warn('[core-transport-playback] prepared commit failed', String(error));
          }
        }
        try {
          await withTimeout(
            loadTrack(load.track, { autoPlay: true, initialPosition: load.initialPosition }),
            loadTimeoutMs,
            `load occurrence #${occurrence}`
          );
        } catch (error) {
          fail('transport load', error);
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
    const removed = [...baseline.ids].filter((id) => !seen.ids.has(id));
    const navigated =
      seen.current !== null && seen.current !== baseline.current && seen.count === baseline.count;
    const reset =
      seen.current !== null &&
      seen.current === baseline.current &&
      seen.current === lastExecuted &&
      baseline.positionSeconds > seen.positionSeconds &&
      seen.positionSeconds < CORE_TRANSPORT_RESET_SECONDS;
    const forwardJump =
      seen.current !== null &&
      seen.current === baseline.current &&
      seen.current === lastExecuted &&
      Number.isFinite(seen.positionSeconds) &&
      Number.isFinite(baseline.positionSeconds) &&
      seen.positionSeconds > baseline.positionSeconds;
    baseline = seen;
    if (reset) {
      // Core restart (Previous policy, manual checkpoint to zero,
      // restore-at-zero): the transport holds this occurrence, so restart
      // it there. The seek itself converges (no new core change, no re-fire).
      const transportId = transportTrackOf()?.id;
      if (transportId === executorTrackId(seen.current as number)) {
        try {
          seekTransport(seen.positionSeconds);
        } catch (error) {
          console.warn('[core-transport-playback] restart seek failed', String(error));
        }
      }
    }
    if (forwardJump && !reset) {
      // Manual checkpoint away from zero (inspector position edit, restore
      // away from zero): the transport holds this occurrence, so follow it
      // there. Checkpoint-sync echoes land within threshold of the live
      // position and stay silent, so the two directions converge instead of
      // fighting; the seek itself converges (no new core change, no re-fire).
      const forwardTransportId = transportTrackOf()?.id;
      if (forwardTransportId === executorTrackId(seen.current as number)) {
        const transportPosition = transportPositionOf();
        if (
          transportPosition !== null &&
          Number.isFinite(transportPosition) &&
          transportPosition >= 0 &&
          Math.abs(seen.positionSeconds - transportPosition) >
            CORE_TRANSPORT_FOLLOW_THRESHOLD_SECONDS
        ) {
          try {
            seekTransport(seen.positionSeconds);
          } catch (error) {
            console.warn('[core-transport-playback] forward seek failed', String(error));
          }
        }
      }
    }
    if (removed.length > 0) {
      const victim =
        lastExecuted !== null && removed.includes(lastExecuted)
          ? lastExecuted
          : wanted !== null && removed.includes(wanted)
            ? wanted
            : null;
      // Invalidate in-flight loads for removed occurrences first so a stale
      // load racing the removal cannot land after the unload below (the
      // controller's operation sequence aborts it mid-flight regardless).
      if (victim !== null) wanted = null;
      for (const id of removed) failed.delete(id);
      if (victim !== null && transportTrackOf()?.id === executorTrackId(victim)) {
        try {
          unloadTransport();
        } catch (error) {
          console.warn('[core-transport-playback] transport unload failed', String(error));
        }
        lastExecuted = null;
      }
    }
    if (!navigated || seen.current === lastExecuted) return;
    execute(seen.current as number);
  };

  const recheck = (): void => {
    if (stopped || !baseline || baseline.current === null || baseline.current === lastExecuted) {
      return;
    }
    // Share-nudges retry missing files (unresolvable plans that never failed),
    // never doomed loads: a failed occurrence stays failed until explicit
    // navigation retries it, so the visible error cannot be cleared by a
    // second loading.
    if (failed.has(baseline.current)) {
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
    failed.clear();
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
