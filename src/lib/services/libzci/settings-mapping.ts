import { PREVIOUS_TRACK_RESTART_THRESHOLD_SECONDS } from '$lib/services/playback-commands';
import type { PlaybackOptions, RepeatMode } from '$lib/types';
import { coreQueueSettingsForInput, type CoreQueueSettings } from './queue-commands';

/**
 * Map Svelte store snapshots to the core queue settings row.
 *
 * Core `QueueSettings` is the durable settings authority
 * (`Profile.request({kind:'settings',settings})`); Svelte stores stay
 * observation/binding facades after adoption. This helper is the forward
 * (Svelte → core) direction used when issuing `settings` commands. The
 * reverse (core → Svelte) observation path belongs to the future owner-worker
 * snapshot binding.
 *
 * Transitional notes:
 * - Svelte gates Previous-restart with a boolean plus a 3 s constant, while
 *   core stores seconds (`0..600`). Enabled maps to 3 s; disabled maps to
 *   600 s (effectively never for typical tracks). Svelte keeps its own gate
 *   until Previous decisions move to core.
 * - Svelte mute is transient controller state (not persisted); it is passed
 *   through explicitly, defaulting to `false`.
 * - Svelte play counts have no enabled flag (always count library plays);
 *   core `enabled` is therefore always `true` here with the threshold from
 *   metadata settings.
 */

export interface SvelteSettingsSnapshot {
  queuePlaybackOptions: PlaybackOptions;
  restartCurrentTrackOnPrevious: boolean;
  volume: number;
  mute?: boolean;
  replayGainMode: 'off' | 'track' | 'album';
  replayGainPreampDb: number;
  playCountThresholdSeconds: number;
}

export function svelteSettingsToCore(input: SvelteSettingsSnapshot): CoreQueueSettings {
  const repeatMode: RepeatMode =
    input.queuePlaybackOptions.repeatMode === 'off' ||
    input.queuePlaybackOptions.repeatMode === 'all' ||
    input.queuePlaybackOptions.repeatMode === 'one'
      ? input.queuePlaybackOptions.repeatMode
      : 'off';
  return coreQueueSettingsForInput({
    shuffle: input.queuePlaybackOptions.shuffle === true,
    repeatMode,
    previousRestartSeconds: input.restartCurrentTrackOnPrevious
      ? PREVIOUS_TRACK_RESTART_THRESHOLD_SECONDS
      : 600,
    volume: input.volume,
    mute: input.mute === true,
    replayGainMode: input.replayGainMode,
    replayGainPreampDb: input.replayGainPreampDb,
    playCountEnabled: true,
    playCountThresholdSeconds: input.playCountThresholdSeconds
  });
}

/**
 * Map a validated core settings row back to a Svelte snapshot.
 *
 * The core row is the durable authority; this is the reverse of
 * svelteSettingsToCore for live toggle actions that must carry the
 * current volume/mute/ReplayGain/play-count values through unchanged.
 * Previous-restart maps by sentinel: 600 (disabled) vs anything below
 * (enabled, normally 3). Unknown repeat modes fall back to off.
 */
export function coreSettingsToSvelte(settings: CoreQueueSettings): SvelteSettingsSnapshot {
  const repeatMode: SvelteSettingsSnapshot['queuePlaybackOptions']['repeatMode'] =
    settings.repeat === 'all' || settings.repeat === 'one' ? settings.repeat : 'off';
  const replayGainMode: SvelteSettingsSnapshot['replayGainMode'] =
    settings.replay_gain.mode === 'track' || settings.replay_gain.mode === 'album'
      ? settings.replay_gain.mode
      : 'off';
  return {
    queuePlaybackOptions: { shuffle: settings.shuffle === true, repeatMode },
    restartCurrentTrackOnPrevious: settings.previous_restart_seconds < 600,
    volume: settings.volume,
    mute: settings.mute === true,
    replayGainMode,
    replayGainPreampDb: settings.replay_gain.preamp_db,
    playCountThresholdSeconds: settings.play_counts.threshold_seconds
  };
}
