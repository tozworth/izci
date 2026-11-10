import { get, type Readable } from 'svelte/store';
import { getFlaggedProfileStore } from '$lib/services/libzci/flagged-binding';
import { executeOwnerCommand } from '$lib/services/libzci/owner-command-dispatch';
import { buildCheckpointCommand } from '$lib/services/libzci/queue-commands';
import type { CoreOwnerClient } from '$lib/services/libzci/owner-client';
import { playerController } from '$lib/services/player-controller';
import type { PlaybackSnapshot, TrackItem } from '$lib/types';

/**
 * Live transport→core position sync (A2 transport cutover, checkpoint half).
 *
 * The profile owns the durable queue position (`position_seconds`, restored
 * on relaunch and shown in the inspector), but only the main-window
 * transport knows the live timeline. This module closes that half of the
 * loop without touching transport behavior: while a flag-gated profile
 * binding is live, progress snapshots post throttled `checkpoint` commands
 * so the core load — and the inspector observing it — follows real
 * playback. Event edges bypass the throttle: same-track seeks jump straight
 * through, and track unload/switch posts one final checkpoint for the last
 * known position. The Ended advance stays unwired on purpose: the legacy
 * controller still owns end-of-track decisions, and a second advancer
 * would split the two queues.
 *
 * Safety gates (deliberate, review before changing):
 * - display-path match: checkpoints target the core *current* occurrence,
 *   so posts happen only when the core current row's display path equals
 *   the legacy playing track's canonical path — diverged queues stay
 *   silent instead of corrupting each other's restore position (final
 *   posts included);
 * - transport must be `playing` or `paused` on a real track (idle/loading/
 *   ended/error snapshots never post progress);
 * - 2 s trailing throttle (mirrors `planTransportProgress`) so timeupdate
 *   bursts coalesce into one commit per window;
 * - unbind/close only stops future posts (pending trailing pushes and the
 *   last-known position are dropped); the core position keeps its last
 *   value. Nothing here reads `location.search`, opens workers, or writes
 *   storage beyond the existing queue channel.
 *
 * Lives outside `libzci/` on purpose: the boundary gate keeps legacy
 * transport/store imports out of the seams. Wired in the main realm only —
 * the options realm owns no transport.
 */

export interface TransportCheckpointSources {
  readonly snapshot: Readable<PlaybackSnapshot>;
  readonly track: Readable<TrackItem | null>;
}

function liveSources(): TransportCheckpointSources {
  return { snapshot: playerController.snapshot, track: playerController.currentTrack };
}

function liveClient(): CoreOwnerClient | null {
  return (getFlaggedProfileStore()?.client as CoreOwnerClient | undefined) ?? null;
}

/** Throttle window mirroring the crude progress checkpoint gate. */
export const TRANSPORT_CHECKPOINT_THROTTLE_MS = 2000;

/** Same-track jumps bigger than this bypass the throttle (seeks). */
export const TRANSPORT_CHECKPOINT_SEEK_JUMP_SECONDS = 5;

interface KnownPosition {
  readonly path: string;
  readonly position: number;
  readonly subsong: number | null;
}

/**
 * Start syncing the live transport position into the core queue load.
 * No-ops while the flag is off. Returns an unsubscribe that stops future
 * posts and drops a pending trailing push.
 */
export function startTransportCheckpointSync(
  sources: TransportCheckpointSources = liveSources(),
  throttleMs = TRANSPORT_CHECKPOINT_THROTTLE_MS
): () => void {
  let stopped = false;
  let lastSentAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let tail: Promise<void> = Promise.resolve();
  let lastPosted: KnownPosition | null = null;
  let lastKnown: KnownPosition | null = null;
  const post = (client: CoreOwnerClient, known: KnownPosition): void => {
    lastSentAt = Date.now();
    lastPosted = known;
    tail = tail
      .then(async () => {
        if (stopped) return;
        await executeOwnerCommand(client, buildCheckpointCommand(known.position, known.subsong));
      })
      .catch((error: unknown) => {
        console.warn('[transport-checkpoint-sync] checkpoint post failed', String(error));
      });
  };
  const currentMatches = (path: string): boolean => {
    const store = getFlaggedProfileStore();
    const current = store ? get(store.observation).queue : null;
    const row = current?.rows.find((candidate) => candidate.isCurrent) ?? null;
    return !!row && row.displayPath === path;
  };
  /** One final checkpoint for the last known position when the core still matches it. */
  const maybePostFinal = (client: CoreOwnerClient): void => {
    if (!lastKnown) return;
    if (!currentMatches(lastKnown.path)) {
      lastKnown = null;
      return;
    }
    const final = lastKnown;
    lastKnown = null;
    post(client, final);
  };
  const fire = (): void => {
    timer = null;
    if (stopped) return;
    const client = liveClient();
    if (!client) return;
    const snapshot = get(sources.snapshot);
    const track = get(sources.track);
    // Canonical display identity mirrors the queue reference builder
    // (`track.path ?? track.name`): plain file picks carry no folder path.
    const trackPath = track?.path ?? track?.name;
    const playable =
      (snapshot.state === 'playing' || snapshot.state === 'paused') &&
      typeof trackPath === 'string' &&
      trackPath.length > 0;
    if (!playable) {
      maybePostFinal(client);
      return;
    }
    if (!Number.isFinite(snapshot.currentTime) || snapshot.currentTime < 0) {
      console.warn('[transport-checkpoint-sync] skipped non-finite transport position');
      return;
    }
    const path = trackPath as string;
    if (!currentMatches(path)) {
      maybePostFinal(client);
      return;
    }
    const subsong =
      snapshot.backend === 'module' &&
      Number.isSafeInteger(snapshot.subsong) &&
      (snapshot.subsong as number) >= 0
        ? (snapshot.subsong as number)
        : null;
    const known: KnownPosition = { path, position: snapshot.currentTime, subsong };
    lastKnown = known;
    const now = Date.now();
    const jumped =
      lastPosted !== null &&
      lastPosted.path === path &&
      Math.abs(snapshot.currentTime - lastPosted.position) > TRANSPORT_CHECKPOINT_SEEK_JUMP_SECONDS;
    if (!jumped && now - lastSentAt < Math.max(0, throttleMs)) {
      timer = setTimeout(fire, Math.max(0, throttleMs) - (now - lastSentAt));
      return;
    }
    post(client, known);
  };
  const push = (): void => {
    if (stopped) return;
    if (timer !== null) return;
    fire();
  };
  const unsubscribeSnapshot = sources.snapshot.subscribe(push);
  const unsubscribeTrack = sources.track.subscribe(() => {
    // Track swaps reset the throttle so the new occurrence checkpoints
    // promptly instead of waiting out the previous track's window.
    lastSentAt = 0;
  });
  return () => {
    stopped = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    lastKnown = null;
    lastPosted = null;
    unsubscribeSnapshot();
    unsubscribeTrack();
  };
}
