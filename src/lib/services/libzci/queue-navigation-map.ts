import {
  buildNextCommand,
  buildPlayCommand,
  buildPreviousCommand,
  type CoreQueueCommand
} from './queue-commands';

/**
 * Manual navigation intent map for the A2 Svelte adoption.
 *
 * `playback-commands.ts` still resolves start/step/previous through the
 * legacy `queue-navigation` shuffle session; core resolves the same intents
 * from its own order plus the `settings` shuffle/repeat row. Automatic
 * end-of-track already has its composer (`planEndedAdvance` →
 * checkpoint + `next(ended:true)` once per generation). What remains for the
 * manual path is one pinned agreement so future wiring cannot drift:
 *
 * - `start` (tap/double-click an occurrence) → `play(id)`;
 * - `next` (manual next button) → `next(ended:false)` — never the Ended
 *   advance;
 * - `previous` (manual previous button) → `previous(position_seconds)` with
 *   the current timeline position; core applies `previous_restart_seconds`
 *   from settings to decide restart vs step, so the document never branches.
 *
 * Pure: no stores, no posting, no audio. Validation reuses the command
 * builders so malformed intents throw before workers. Not wired into
 * production yet.
 */

export type ManualNavigationIntent =
  | { readonly action: 'start'; readonly occurrence: number }
  | { readonly action: 'next' }
  | { readonly action: 'previous'; readonly positionSeconds: number };

/** Map one manual navigation intent to its core queue command. */
export function planNavigationCommand(intent: ManualNavigationIntent): CoreQueueCommand {
  switch (intent.action) {
    case 'start':
      return buildPlayCommand(intent.occurrence);
    case 'next':
      return buildNextCommand(false);
    case 'previous':
      return buildPreviousCommand(intent.positionSeconds);
    default:
      throw new Error(`Invalid navigation intent: ${String((intent as { action?: unknown }).action)}`);
  }
}
