import { get } from 'svelte/store';
import { getFlaggedProfileStore } from './flagged-binding';
import { postOutputLevelCommand } from './output-level-map';
import { postSettingsToggle } from './settings-toggle-map';
import { coreSettingsToSvelte, type SvelteSettingsSnapshot } from './settings-mapping';
import type { CoreQueueSettings } from './queue-commands';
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
 *   `toggleFlaggedRestart` read the live core row, fold it back to a Svelte
 *   snapshot via `coreSettingsToSvelte` (so volume/mute/ReplayGain/play-count
 *   carry through unchanged), and post through `settings-toggle-map.ts`.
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
