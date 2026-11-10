import type { RepeatMode } from '$lib/types';
import { buildSettingsCommand } from './queue-commands';
import { executeOwnerCommand } from './owner-command-dispatch';
import type { CoreOwnerClient, CoreProfileOutcome } from './owner-client';
import { svelteSettingsToCore, type SvelteSettingsSnapshot } from './settings-mapping';

/**
 * Settings-toggle intent dispatcher for the A2 Svelte adoption.
 *
 * Queue playback buttons flip single settings (shuffle, repeat mode,
 * restart-current-track-on-Previous) while core owns the whole settings row
 * (`settings-mapping.ts` maps a full Svelte snapshot to it; `settings-sync.ts`
 * dedupes reposts). Neither pins how one UI toggle computes the next value
 * from the current one — future wiring could drift on the repeat cycle order
 * or toggle polarity. This module pins that next-value policy, mirroring the
 * legacy store behavior (`toggleShuffle`, `cycleRepeatMode`):
 *
 * - `toggleShuffle` (current flag) → flipped flag;
 * - `cycleRepeat` (current mode) → `off` → `all` → `one` → `off`;
 * - `toggleRestartOnPrevious` (current flag) → flipped flag (the row mapper
 *   turns enabled into 3 s and disabled into 600 s).
 *
 * Pure planning: no stores, no posting, no rows — except the posting step
 * below. `applySettingsToggle` folds the result into a snapshot so the
 * existing chain (`svelteSettingsToCore` → `buildSettingsCommand` →
 * `SettingsSync`) carries it. Not wired into production yet.
 *
 * The posting step (`postSettingsToggle`) runs the full toggle → snapshot
 * → row → command path and posts the single `settings` command through
 * `executeOwnerCommand` — the complete intent → outcome path in one call
 * so future playback UI cannot bypass validation, skip the row mapping,
 * or hand-route the channel (`settings` is queue-channel per the router).
 * Planning validation throws before anything posts; the caller's snapshot
 * is never mutated.
 */

export type SettingsToggleIntent =
  | { readonly action: 'toggleShuffle'; readonly shuffle: boolean }
  | { readonly action: 'cycleRepeat'; readonly repeatMode: RepeatMode }
  | { readonly action: 'toggleRestartOnPrevious'; readonly enabled: boolean };

export type SettingsToggleResult =
  | { readonly setting: 'shuffle'; readonly value: boolean }
  | { readonly setting: 'repeatMode'; readonly value: RepeatMode }
  | { readonly setting: 'restartOnPrevious'; readonly value: boolean };

function checkFlag(value: boolean, field: string): void {
  if (typeof value !== 'boolean') {
    throw new Error(`Invalid settings toggle ${field}: expected boolean, got ${String(value)}`);
  }
}

/**
 * Plan one settings-toggle intent against a snapshot and post the resulting
 * `settings` command through the owner client, returning the owner outcome.
 * Planning validation throws before anything posts; the snapshot is copied,
 * never mutated.
 */
export async function postSettingsToggle(
  client: CoreOwnerClient,
  snapshot: SvelteSettingsSnapshot,
  intent: SettingsToggleIntent
): Promise<CoreProfileOutcome> {
  const toggled = applySettingsToggle(snapshot, planSettingsToggle(intent));
  const command = buildSettingsCommand(svelteSettingsToCore(toggled));
  return (await executeOwnerCommand(client, command)) as CoreProfileOutcome;
}

/**
 * Fold one toggle result into a settings snapshot. Only the toggled field
 * changes; every other field (volume, mute, ReplayGain, play counts)
 * carries through untouched into the existing row mapping.
 */
export function applySettingsToggle(
  snapshot: SvelteSettingsSnapshot,
  toggle: SettingsToggleResult
): SvelteSettingsSnapshot {
  switch (toggle.setting) {
    case 'shuffle':
      return {
        ...snapshot,
        queuePlaybackOptions: { ...snapshot.queuePlaybackOptions, shuffle: toggle.value }
      };
    case 'repeatMode':
      return {
        ...snapshot,
        queuePlaybackOptions: { ...snapshot.queuePlaybackOptions, repeatMode: toggle.value }
      };
    case 'restartOnPrevious':
      return { ...snapshot, restartCurrentTrackOnPrevious: toggle.value };
    default:
      throw new Error(`Invalid settings toggle result: ${String((toggle as { setting?: unknown }).setting)}`);
  }
}

/** Compute the next toggled value for one settings-toggle intent. */
export function planSettingsToggle(intent: SettingsToggleIntent): SettingsToggleResult {
  switch (intent.action) {
    case 'toggleShuffle':
      checkFlag(intent.shuffle, 'shuffle');
      return { setting: 'shuffle', value: !intent.shuffle };
    case 'cycleRepeat':
      switch (intent.repeatMode) {
        case 'off':
          return { setting: 'repeatMode', value: 'all' };
        case 'all':
          return { setting: 'repeatMode', value: 'one' };
        case 'one':
          return { setting: 'repeatMode', value: 'off' };
        default:
          throw new Error(`Invalid settings toggle repeatMode: ${String(intent.repeatMode)}`);
      }
    case 'toggleRestartOnPrevious':
      checkFlag(intent.enabled, 'restartOnPrevious');
      return { setting: 'restartOnPrevious', value: !intent.enabled };
    default:
      throw new Error(`Invalid settings-toggle intent: ${String((intent as { action?: unknown }).action)}`);
  }
}
