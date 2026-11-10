import { get } from 'svelte/store';
import { getFlaggedProfileStore } from './flagged-binding';
import { postOutputLevelCommand } from './output-level-map';
import { postSettingsToggle } from './settings-toggle-map';
import { buildSettingsCommand, type CoreQueueSettings, type CoreReplayGainMode } from './queue-commands';
import { executeOwnerCommand } from './owner-command-dispatch';
import { coreSettingsToSvelte, type SvelteSettingsSnapshot } from './settings-mapping';
import type { CoreOwnerClient, CoreProfileOutcome } from './owner-client';
import type { RepeatMode } from '$lib/types';

/**
 * Flag-gated settings + output actions for the Svelte adoption.
 *
 * The core settings row (`ProfileState.settings`) is now published on every
 * profile snapshot and surfaced through `queue-snapshot.ts` (`view.settings`),
 * so live documents can read the durable shuffle/repeat/volume/mute values
 * instead of guessing from legacy stores. This module owns the experiment
 * actions that close the settings loop without opening channels, workers, or
 * storage:
 *
 * - `setFlaggedVolume` / `setFlaggedMute` / `toggleFlaggedMute` post through
 *   `output-level-map.ts` (dedicated `volume` / `mute` queue commands);
 * - `toggleFlaggedShuffle` / `cycleFlaggedRepeat` /
 *   `toggleFlaggedRestart` / `setFlaggedReplayGain` /
 *   `setFlaggedPlayCountThreshold` read the live core row, fold it back to a
 *   Svelte snapshot via `coreSettingsToSvelte` (so untouched fields carry
 *   through unchanged), and post through `settings-toggle-map.ts` or a full
 *   `settings` row command.
 *
 * All post through `executeOwnerCommand`, so validation throws before
 * anything reaches the channel. Results stay caller-local; snapshots update
 * the shared observation for all subscribers.
 */

function requireStore(): NonNullable<ReturnType<typeof getFlaggedProfileStore>> {
  const store = getFlaggedProfileStore();
  if (!store) throw new Error('Profile binding is off: open with ?libzci-profile=1');
  return store;
}

function currentCoreSettings(): CoreQueueSettings {
  const store = requireStore();
  const settings = get(store.observation).queue?.settings ?? null;
  if (!settings) throw new Error('Core settings are not published yet: wait for the first profile snapshot');
  return settings;
}

function currentSvelteSnapshot(): SvelteSettingsSnapshot {
  return coreSettingsToSvelte(currentCoreSettings());
}

/** Post one full settings row with a caller-supplied mutation (row is cloned, never mutated live). */
async function postModifiedSettings(
  mutate: (settings: CoreQueueSettings) => void
): Promise<CoreProfileOutcome> {
  const store = requireStore();
  const next: CoreQueueSettings = structuredClone(currentCoreSettings());
  mutate(next);
  return (await executeOwnerCommand(
    store.client as CoreOwnerClient,
    buildSettingsCommand(next)
  )) as CoreProfileOutcome;
}

/** Set the live output volume (linear `0..1`, the stored domain). */
export async function setFlaggedVolume(volume: number): Promise<CoreProfileOutcome> {
  const store = requireStore();
  return postOutputLevelCommand(store.client as CoreOwnerClient, { action: 'setVolume', volume });
}

/** Set the live mute flag explicitly. */
export async function setFlaggedMute(mute: boolean): Promise<CoreProfileOutcome> {
  const store = requireStore();
  return postOutputLevelCommand(store.client as CoreOwnerClient, { action: 'setMute', mute });
}

/** Flip the live mute flag from its current core value. */
export async function toggleFlaggedMute(): Promise<CoreProfileOutcome> {
  const store = requireStore();
  const muted = currentCoreSettings().mute === true;
  return postOutputLevelCommand(store.client as CoreOwnerClient, { action: 'toggleMute', muted });
}

/** Flip the live shuffle flag from its current core value. */
export async function toggleFlaggedShuffle(): Promise<CoreProfileOutcome> {
  const store = requireStore();
  const snapshot = currentSvelteSnapshot();
  return postSettingsToggle(store.client as CoreOwnerClient, snapshot, {
    action: 'toggleShuffle',
    shuffle: snapshot.queuePlaybackOptions.shuffle
  });
}

/** Advance the live repeat mode (`off` -> `all` -> `one` -> `off`). */
export async function cycleFlaggedRepeat(): Promise<CoreProfileOutcome> {
  const store = requireStore();
  const snapshot = currentSvelteSnapshot();
  const repeatMode = snapshot.queuePlaybackOptions.repeatMode as RepeatMode;
  return postSettingsToggle(store.client as CoreOwnerClient, snapshot, {
    action: 'cycleRepeat',
    repeatMode
  });
}

/** Flip the live Previous-restart gate from its current core value. */
export async function toggleFlaggedRestart(): Promise<CoreProfileOutcome> {
  const store = requireStore();
  const snapshot = currentSvelteSnapshot();
  return postSettingsToggle(store.client as CoreOwnerClient, snapshot, {
    action: 'toggleRestartOnPrevious',
    enabled: snapshot.restartCurrentTrackOnPrevious
  });
}

/** Set the live ReplayGain mode and preamp (`-12..12` dB) on the full settings row. */
export async function setFlaggedReplayGain(
  mode: CoreReplayGainMode,
  preampDb: number
): Promise<CoreProfileOutcome> {
  if (mode !== 'off' && mode !== 'track' && mode !== 'album') {
    throw new Error(`Invalid ReplayGain mode: ${String(mode)}`);
  }
  if (!Number.isFinite(preampDb) || preampDb < -12 || preampDb > 12) {
    throw new Error(`Invalid ReplayGain preamp: ${String(preampDb)}`);
  }
  return postModifiedSettings((settings) => {
    settings.replay_gain.mode = mode;
    settings.replay_gain.preamp_db = preampDb;
  });
}

/** Set the live play-count threshold (`1..3600` s) on the full settings row. */
export async function setFlaggedPlayCountThreshold(thresholdSeconds: number): Promise<CoreProfileOutcome> {
  if (!Number.isSafeInteger(thresholdSeconds) || thresholdSeconds < 1 || thresholdSeconds > 3600) {
    throw new Error(`Invalid play-count threshold: ${String(thresholdSeconds)}`);
  }
  return postModifiedSettings((settings) => {
    settings.play_counts.threshold_seconds = thresholdSeconds;
  });
}
