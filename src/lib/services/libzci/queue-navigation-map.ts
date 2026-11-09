import {
  buildNextCommand,
  buildPlayCommand,
  buildPreviousCommand,
  type CoreQueueCommand
} from './queue-commands';
import { executeOwnerCommand } from './owner-command-dispatch';
import type { CoreOwnerClient, CoreProfileOutcome } from './owner-client';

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
 * Pure planning: no stores, no posting, no audio. Validation reuses the command
 * builders so malformed intents throw before workers. Not wired into
 * production yet.
 *
 * The posting step (`postNavigationCommand`) plans via the dispatcher below
 * and posts the single command through `executeOwnerCommand` — the full
 * manual-navigation intent → command → outcome path in one call so future
 * transport UI cannot bypass validation, hand-route the channel (all three
 * are queue-channel per the router), or confuse the manual `next` with the
 * Ended advance. Validation throws before anything posts.
 */

export type ManualNavigationIntent =
  | { readonly action: 'start'; readonly occurrence: number }
  | { readonly action: 'next' }
  | { readonly action: 'previous'; readonly positionSeconds: number };

/**
 * Plan one manual navigation intent and post it through the owner client,
 * returning the owner outcome. Planning validation throws before anything
 * posts.
 */
export async function postNavigationCommand(
  client: CoreOwnerClient,
  intent: ManualNavigationIntent
): Promise<CoreProfileOutcome> {
  return (await executeOwnerCommand(client, planNavigationCommand(intent))) as CoreProfileOutcome;
}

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
