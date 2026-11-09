import {
  buildMuteCommand,
  buildVolumeCommand,
  type CoreQueueCommand
} from './queue-commands';

/**
 * Output-level intent dispatcher for the A2 Svelte adoption.
 *
 * Player volume/mute UI (slider drags, mute button, shortcuts) issues core
 * `volume` / `mute` queue commands while the shell keeps the gain curve
 * (`sliderVolumeToGain` with the logarithmic-volume tweak) and the transient
 * mute state (`settings-mapping.ts`). The command builders already pin the
 * linear `0..1` volume domain and strict-boolean mute, but level UI had no
 * single agreement on which builder serves which control — future wiring
 * could drift on percent-vs-linear domains or toggle polarity.
 *
 * - `setVolume` (linear `0..1`, the stored domain; the log curve stays at
 *   the gain stage) → `volume` command;
 * - `setMute` (explicit boolean) → `mute` command;
 * - `toggleMute` (current transient mute) → `mute` command with flipped
 *   polarity, so the button cannot drift on which edge it sends.
 *
 * Pure: no stores, no posting, no audio. Validation reuses the command
 * builders so malformed intents throw before workers. Not wired into
 * production yet.
 */

export type OutputLevelIntent =
  | { readonly action: 'setVolume'; readonly volume: number }
  | { readonly action: 'setMute'; readonly mute: boolean }
  | { readonly action: 'toggleMute'; readonly muted: boolean };

/** Map one output-level intent to its core queue command. */
export function planOutputLevelCommand(intent: OutputLevelIntent): CoreQueueCommand {
  switch (intent.action) {
    case 'setVolume':
      return buildVolumeCommand(intent.volume);
    case 'setMute':
      if (typeof intent.mute !== 'boolean') {
        throw new Error(`Invalid mute: ${String(intent.mute)}`);
      }
      return buildMuteCommand(intent.mute);
    case 'toggleMute':
      if (typeof intent.muted !== 'boolean') {
        throw new Error(`Invalid muted: ${String(intent.muted)}`);
      }
      return buildMuteCommand(!intent.muted);
    default:
      throw new Error(`Invalid output-level intent: ${String((intent as { action?: unknown }).action)}`);
  }
}
