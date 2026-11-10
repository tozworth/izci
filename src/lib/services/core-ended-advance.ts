import { get, type Readable } from 'svelte/store';
import { getFlaggedProfileStore } from '$lib/services/libzci/flagged-binding';
import { executeOwnerCommand } from '$lib/services/libzci/owner-command-dispatch';
import { buildNextCommand } from '$lib/services/libzci/queue-commands';
import type { CoreOwnerClient } from '$lib/services/libzci/owner-client';
import type { CoreProfileStore } from '$lib/services/libzci/profile-store';
import { playerController } from '$lib/services/player-controller';
import { abLoop, resolveAbLoopRange } from '$lib/services/ab-loop';
import { playbackSettings } from '$lib/stores/playback-settings';
import { withTimeout } from '$lib/utils/async';
import type { PlaybackSnapshot, TrackItem } from '$lib/types';
import { isCoreDrivenTrackId } from '$lib/services/libzci/queue-track-adapter';

/**
 * Core Ended advance (A2f transport cutover, advance half).
 *
 * The executor plays core occurrences through the legacy transport, but
 * `handleTrackEnded` resolves unknown ids to the first legacy track — so a
 * core-driven Ended would hijack playback into the legacy queue and race any
 * core advance. Legacy yields core-driven Ended outcomes while the flag is
 * live (see `playback-commands.ts`); this module owns them in the main realm:
 *
 * - A-B loop wraps the transport (seek + play, mirroring legacy);
 * - stop-after-current pauses at zero and clears the flag (mirroring legacy);
 * - otherwise a final `next(ended:true)` advances the core queue once per
 *   occurrence, and the executor materializes the next occurrence (repeat-one
 *   replays the same occurrence via seek + play, since the core current never
 *   changes for it; an exhausted queue is a silent no-op that leaves the
 *   transport ended).
 *
 * Safety gates (deliberate, review before changing):
 * - display-path match: advance posts only when the core current row's
 *   display path equals the ended track's canonical path (`path ?? name`,
 *   mirroring the checkpoint gate) — a diverged core never advances off a
 *   foreign Ended;
 * - once per playback: the guard arms when transport leaves `ended` and
 *   consumes on advance/stop, so duplicate ended snapshots cannot double-
 *   advance and repeat-one loops correctly;
 * - unbind/close only stops future posts; failures (including hung advance
 *   posts past the timeout) warn-and-skip without touching transport.
 *
 * Lives outside `libzci/` on purpose: the boundary gate keeps legacy
 * transport/store imports out of the seams. Wired in the main realm only.
 */

export interface CoreEndedAdvanceSources {
  readonly snapshot: Readable<PlaybackSnapshot>;
  readonly track: Readable<TrackItem | null>;
}

function liveSources(): CoreEndedAdvanceSources {
  return { snapshot: playerController.snapshot, track: playerController.currentTrack };
}

export interface CoreEndedAdvanceDeps {
  readonly storeOf?: () => CoreProfileStore | null;
  readonly seek?: (seconds: number) => void;
  readonly play?: () => void;
  readonly pause?: () => void;
  readonly stopAfter?: () => boolean;
  readonly clearStopAfter?: () => void;
  readonly loopStart?: () => number | null;
  /** Advance-post budget before a hung worker unblocks the tail (warn-only). */
  readonly advanceTimeoutMs?: number;
}

/** Hung advance posts warn-and-release instead of stalling the tail. */
export const CORE_ENDED_ADVANCE_TIMEOUT_MS = 30_000;

/**
 * Start advancing the core queue when core-driven transport ends. No-ops
 * while the flag is off. Only the main realm starts this.
 */
export function startCoreEndedAdvance(
  sources: CoreEndedAdvanceSources = liveSources(),
  deps: CoreEndedAdvanceDeps = {}
): () => void {
  const storeOf = deps.storeOf ?? getFlaggedProfileStore;
  const seek = deps.seek ?? ((seconds: number) => playerController.seek(seconds));
  const play = deps.play ?? (() => playerController.play());
  const pause = deps.pause ?? (() => playerController.pause());
  const stopAfter = deps.stopAfter ?? (() => playbackSettings.getSnapshot().stopAfterTrack === true);
  const clearStopAfter =
    deps.clearStopAfter ?? (() => playbackSettings.update({ stopAfterTrack: false }));
  const loopStart = deps.loopStart ?? (() => resolveAbLoopRange(abLoop.getSnapshot())?.start ?? null);
  const advanceTimeoutMs = deps.advanceTimeoutMs ?? CORE_ENDED_ADVANCE_TIMEOUT_MS;
  let stopped = false;
  let advancedKey: number | null = null;
  let tail: Promise<void> = Promise.resolve();

  const fire = (): void => {
    if (stopped) return;
    const snapshot = get(sources.snapshot);
    if (snapshot.state !== 'ended') {
      // Leaving `ended` re-arms the once guard (repeat-one loops correctly).
      advancedKey = null;
      return;
    }
    const track = get(sources.track);
    if (!isCoreDrivenTrackId(track?.id)) return;
    const store = storeOf();
    if (!store) return;
    const queue = get(store.observation).queue;
    const row = queue?.rows.find((candidate) => candidate.isCurrent) ?? null;
    const occurrence = row?.occurrenceId ?? null;
    if (occurrence === null || advancedKey === occurrence) return;
    const trackPath = track?.path ?? track?.name;
    if (!row || row.displayPath !== trackPath) return;
    const loop = loopStart();
    if (loop !== null) {
      seek(loop);
      play();
      return;
    }
    if (stopAfter()) {
      clearStopAfter();
      pause();
      seek(0);
      advancedKey = occurrence;
      return;
    }
    advancedKey = occurrence;
    const client = store.client as CoreOwnerClient;
    tail = tail
      .then(async () => {
        if (stopped) return;
        let outcome: unknown;
        try {
          outcome = await withTimeout(
            executeOwnerCommand(client, buildNextCommand(true)),
            advanceTimeoutMs,
            `advance from occurrence #${occurrence}`
          );
        } catch (error) {
          console.warn('[core-ended-advance] advance post failed', String(error));
          return;
        }
        const load = (outcome as { load?: unknown } | null)?.load;
        const replay =
          !!load &&
          typeof load === 'object' &&
          (load as { occurrence?: unknown }).occurrence === occurrence;
        if (!replay || stopped) return;
        // Repeat-one advances to the same occurrence: the executor stays
        // silent (no occurrence change), so restart the transport here.
        seek(0);
        play();
      })
      .catch((error: unknown) => {
        console.warn('[core-ended-advance] advance failed', String(error));
      });
  };

  const push = (): void => {
    if (!stopped) fire();
  };

  const unsubscribeSnapshot = sources.snapshot.subscribe(push);
  const unsubscribeTrack = sources.track.subscribe(push);
  return () => {
    stopped = true;
    advancedKey = null;
    unsubscribeSnapshot();
    unsubscribeTrack();
  };
}
