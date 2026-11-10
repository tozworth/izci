import { get, type Readable } from 'svelte/store';
import { getFlaggedProfileStore } from '$lib/services/libzci/flagged-binding';
import { postSyncedSettings, SettingsSync } from '$lib/services/libzci/settings-sync';
import { svelteSettingsToCore, type SvelteSettingsSnapshot } from '$lib/services/libzci/settings-mapping';
import type { CoreOwnerClient } from '$lib/services/libzci/owner-client';
import type { RepeatMode } from '$lib/types';
import { queueStore } from '$lib/stores/queue';
import { playbackSettings } from '$lib/stores/playback-settings';
import { playerController } from '$lib/services/player-controller';
import { metadataSettings } from '$lib/stores/metadata-settings';

/**
 * Legacy→core settings cutover bridge (A2f).
 *
 * Legacy Svelte state stays the settings editor (`queueStore`
 * shuffle/repeat, `playbackSettings` restart/ReplayGain, the player
 * controller transport snapshot for volume/mute, `metadataSettings`
 * play-count threshold) while the core `QueueSettings` row becomes the
 * durable authority. The inspector already edits the core row directly; this
 * module closes the remaining direction without touching legacy behavior:
 * while a flag-gated profile binding is live, every legacy settings change
 * maps through the pinned `svelteSettingsToCore` row mapper and posts
 * through the deduping `SettingsSync`, so the core row — and every
 * inspector observing it — follows the main/options UI.
 *
 * Cutover notes (deliberate, review before changing):
 * - no boot push: the baseline primes the deduper without posting, so
 *   subscribing never clobbers inspector-set values on owner handoffs or
 *   realm swaps; convergence happens as the user operates the app;
 * - volume/mute come from the single controller snapshot (the effective UI
 *   state, including transient mute which has no persisted store);
 * - pushes are trailing-edge debounced (default 200 ms): volume slider
 *   drags coalesce into one post instead of a SQL commit + snapshot
 *   broadcast per tick; discrete toggles land within the same bound;
 * - playback rate stays shell-side (explicit stream gap) and never enters
 *   the row; follower documents post through the election-forwarding client
 *   like every other flagged action;
 * - unbind/close only stops future posts (a pending trailing push is
 *   dropped); the core row keeps its last values.
 *
 * Nothing here reads `location.search`, opens workers, or writes storage
 * beyond the existing owner channel. Lives outside `libzci/` on purpose:
 * the boundary gate keeps legacy store imports out of the seams.
 */

export interface LegacySettingsSources {
  readonly shuffle: Readable<boolean>;
  readonly repeatMode: Readable<RepeatMode>;
  readonly playback: Readable<{
    restartCurrentTrackOnPrevious: boolean;
    replayGainMode: SvelteSettingsSnapshot['replayGainMode'];
    replayGainPreampDb: number;
  }>;
  readonly transport: Readable<{ volume: number; muted: boolean }>;
  readonly playCountThresholdSeconds: Readable<number>;
}

function liveSources(): LegacySettingsSources {
  return {
    shuffle: queueStore.shuffleEnabled,
    repeatMode: queueStore.repeatMode,
    playback: playbackSettings,
    transport: playerController.snapshot,
    playCountThresholdSeconds: {
      subscribe: (run) => metadataSettings.subscribe((value) => run(value.playCountThresholdSeconds))
    }
  };
}

/** Current legacy editor values folded into a Svelte settings snapshot. */
export function readLegacySettingsSnapshot(
  sources: LegacySettingsSources = liveSources()
): SvelteSettingsSnapshot {
  const shuffle = get(sources.shuffle);
  const repeatMode = get(sources.repeatMode);
  const playback = get(sources.playback);
  const transport = get(sources.transport);
  return {
    queuePlaybackOptions: {
      shuffle: shuffle === true,
      repeatMode:
        repeatMode === 'off' || repeatMode === 'all' || repeatMode === 'one' ? repeatMode : 'off'
    },
    restartCurrentTrackOnPrevious: playback.restartCurrentTrackOnPrevious === true,
    volume: transport.volume,
    mute: transport.muted === true,
    replayGainMode:
      playback.replayGainMode === 'track' || playback.replayGainMode === 'album'
        ? playback.replayGainMode
        : 'off',
    replayGainPreampDb: playback.replayGainPreampDb,
    playCountThresholdSeconds: get(sources.playCountThresholdSeconds)
  };
}

function liveClient(): CoreOwnerClient | null {
  return (getFlaggedProfileStore()?.client as CoreOwnerClient | undefined) ?? null;
}

/**
 * Start syncing legacy settings edits into the live core row. No-ops while
 * the flag is off (the binding publishes on `?libzci-profile=1`). Pushes are
 * trailing-edge debounced (`pushDelayMs`) so slider drags coalesce.
 * Returns an unsubscribe that stops future posts and drops a pending push.
 */
export function startLegacySettingsSync(
  sources: LegacySettingsSources = liveSources(),
  sync: SettingsSync = new SettingsSync(),
  pushDelayMs = 200
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let tail: Promise<void> = Promise.resolve();
  // Prime the deduper without posting: subscribing must not clobber
  // inspector-set values on handoffs or realm swaps.
  try {
    sync.planSettings(svelteSettingsToCore(readLegacySettingsSnapshot(sources)));
  } catch (error) {
    logSyncWarning('baseline', error);
  }
  const fire = (): void => {
    timer = null;
    if (stopped) return;
    const client = liveClient();
    if (!client) return;
    tail = tail
      .then(async () => {
        if (stopped) return;
        const row = svelteSettingsToCore(readLegacySettingsSnapshot(sources));
        await postSyncedSettings(client, sync, row);
      })
      .catch((error: unknown) => {
        logSyncWarning('push', error);
      });
  };
  const push = (): void => {
    if (stopped) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(fire, Math.max(0, pushDelayMs));
  };
  const unsubscribes = [
    sources.shuffle.subscribe(push),
    sources.repeatMode.subscribe(push),
    sources.playback.subscribe(push),
    sources.transport.subscribe(push),
    sources.playCountThresholdSeconds.subscribe(push)
  ];
  // Svelte subscribe fires immediately, but the primed baseline dedupes those
  // five synchronous calls into no-ops — the first post waits for a real
  // edit (or rather, for a debounced real edit).
  return () => {
    stopped = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}

function logSyncWarning(stage: string, error: unknown): void {
  console.warn(`[legacy-settings-sync] skipped invalid snapshot (${stage})`, String(error));
}
