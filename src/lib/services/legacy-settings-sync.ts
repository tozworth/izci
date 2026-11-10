import { get, type Readable } from 'svelte/store';
import { logWarning } from '$lib/services/logging';
import { getFlaggedProfileStore } from '$lib/services/libzci/flagged-binding';
import { postSyncedSettings, SettingsSync } from '$lib/services/libzci/settings-sync';
import { svelteSettingsToCore, type SvelteSettingsSnapshot } from '$lib/services/libzci/settings-mapping';
import type { CoreOwnerClient } from '$lib/services/libzci/owner-client';
import type { RepeatMode } from '$lib/types';
import { queueStore } from '$lib/stores/queue';
import { playbackSettings } from '$lib/stores/playback-settings';
import { playerVolume } from '$lib/stores/player-volume';
import { metadataSettings } from '$lib/stores/metadata-settings';

/**
 * Legacy→core settings cutover bridge (A2f).
 *
 * Legacy Svelte stores stay the settings editors (`queueStore`
 * shuffle/repeat, `playbackSettings` restart/ReplayGain, `playerVolume`,
 * `metadataSettings` play-count threshold) while the core `QueueSettings`
 * row becomes the durable authority. The inspector already edits the core
 * row directly; this module closes the remaining direction without touching
 * legacy behavior: while a flag-gated profile binding is live, every legacy
 * settings change maps through the pinned `svelteSettingsToCore` row mapper
 * and posts through the deduping `SettingsSync`, so the core row — and every
 * inspector observing it — follows the main/options UI.
 *
 * Cutover notes (deliberate, review before changing):
 * - no boot push: the baseline primes the deduper without posting, so
 *   subscribing never clobbers inspector-set values on owner handoffs or
 *   realm swaps; convergence happens as the user operates the app;
 * - mute has no persisted legacy store (transient controller state), so the
 *   live core mute carries through untouched instead of resetting to false;
 * - playback rate stays shell-side (explicit stream gap) and never enters
 *   the row; follower documents post through the election-forwarding client
 *   like every other flagged action;
 * - unbind/close only stops future posts; the core row keeps its last values.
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
  readonly volume: Readable<number>;
  readonly playCountThresholdSeconds: Readable<number>;
}

function liveSources(): LegacySettingsSources {
  return {
    shuffle: queueStore.shuffleEnabled,
    repeatMode: queueStore.repeatMode,
    playback: playbackSettings,
    volume: playerVolume,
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
  return {
    queuePlaybackOptions: {
      shuffle: shuffle === true,
      repeatMode:
        repeatMode === 'off' || repeatMode === 'all' || repeatMode === 'one' ? repeatMode : 'off'
    },
    restartCurrentTrackOnPrevious: playback.restartCurrentTrackOnPrevious === true,
    volume: get(sources.volume),
    mute: readCoreMute(),
    replayGainMode:
      playback.replayGainMode === 'track' || playback.replayGainMode === 'album'
        ? playback.replayGainMode
        : 'off',
    replayGainPreampDb: playback.replayGainPreampDb,
    playCountThresholdSeconds: get(sources.playCountThresholdSeconds)
  };
}

/** Live core mute carries through (legacy mute is transient controller state). */
function readCoreMute(): boolean {
  try {
    const store = getFlaggedProfileStore();
    if (!store) return false;
    return get(store.observation).queue?.settings?.mute === true;
  } catch {
    return false;
  }
}

function liveClient(): CoreOwnerClient | null {
  return (getFlaggedProfileStore()?.client as CoreOwnerClient | undefined) ?? null;
}

/**
 * Start syncing legacy settings edits into the live core row. No-ops while
 * the flag is off (the binding publishes on `?libzci-profile=1`). Returns an
 * unsubscribe that stops future posts.
 */
export function startLegacySettingsSync(
  sources: LegacySettingsSources = liveSources(),
  sync: SettingsSync = new SettingsSync()
): () => void {
  let stopped = false;
  let tail: Promise<void> = Promise.resolve();
  // Prime the deduper without posting: subscribing must not clobber
  // inspector-set values on handoffs or realm swaps.
  try {
    sync.planSettings(svelteSettingsToCore(readLegacySettingsSnapshot(sources)));
  } catch (error) {
    logWarning('system', 'Legacy settings sync baseline invalid; waiting for a valid edit', {
      error: String(error)
    });
  }
  const push = (): void => {
    if (stopped) return;
    const client = liveClient();
    if (!client) return;
    tail = tail
      .then(async () => {
        if (stopped) return;
        const row = svelteSettingsToCore(readLegacySettingsSnapshot(sources));
        await postSyncedSettings(client, sync, row);
      })
      .catch((error) => {
        logWarning('system', 'Legacy settings sync skipped an invalid snapshot', {
          error: String(error)
        });
      });
  };
  const unsubscribes = [
    sources.shuffle.subscribe(push),
    sources.repeatMode.subscribe(push),
    sources.playback.subscribe(push),
    sources.volume.subscribe(push),
    sources.playCountThresholdSeconds.subscribe(push)
  ];
  // Svelte subscribe fires immediately, but the primed baseline dedupes those
  // five synchronous calls into no-ops — the first post waits for a real edit.
  return () => {
    stopped = true;
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}
