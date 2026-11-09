import {
  buildSettingsCommand,
  type CoreQueueCommand,
  type CoreQueueSettings
} from './queue-commands';

/**
 * Settings change detector for the A2 Svelte adoption.
 *
 * Svelte settings stores re-emit on unrelated changes and fan into one core
 * `settings` row (shuffle/repeat/volume/mute/ReplayGain/play-counts). The
 * owner multiplexes 32 in-flight requests; reposting an identical row on
 * every store tick would flood that table for no state change — the same
 * bounded-traffic class as the 2 s checkpoint throttle and the facade
 * revision guards. This module pins the document-side dedupe without owning
 * policy:
 *
 * - the first plan always sends (validated through `buildSettingsCommand`);
 * - later plans send only when the serialized command differs (volume drags
 *   still post per value — user-paced event edges, not per-frame ticks);
 * - invalid rows throw before touching the last-sent state.
 *
 * Pure: no posting, no storage, no audio. The caller posts returned commands
 * through the owner client. Not wired into production yet.
 */

export class SettingsSync {
  #lastSentJson: string | null = null;

  /** Build the `settings` command when the row changed, else `null`. */
  planSettings(settings: CoreQueueSettings): CoreQueueCommand | null {
    const command = buildSettingsCommand(settings);
    const json = JSON.stringify(command);
    if (json === this.#lastSentJson) return null;
    this.#lastSentJson = json;
    return command;
  }

  reset(): void {
    this.#lastSentJson = null;
  }
}
