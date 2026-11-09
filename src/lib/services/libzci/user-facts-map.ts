import {
  buildBookmarkCommand,
  buildFavoriteCommand,
  buildRateCommand,
  buildRemoveBookmarkCommand,
  type CoreCatalogCommand
} from './catalog-commands';
import { executeOwnerCommand } from './owner-command-dispatch';
import type { CoreCatalogOutcome, CoreOwnerClient } from './owner-client';

/**
 * User-facts intent dispatcher for the A2 Svelte adoption.
 *
 * Library UI mutates per-media/subsong facts (favorite flags, half-star
 * ratings, timestamped bookmarks) while core owns them as `favorite`/`rate`/
 * `bookmark`/`remove_bookmark` catalog commands. The builders already pin
 * each shape (media/subsong validation, Svelte→core rating steps, bookmark
 * label bounds); what remains is one call-site agreement so future
 * components cannot drift on which builder serves which UI action:
 *
 * - `favorite` (toggle) → `favorite` command;
 * - `rate` (half-star value, `undefined` clears) → `rate` command;
 * - `bookmark` (position + label) → `bookmark` command;
 * - `removeBookmark` (bookmark id) → `remove_bookmark` command.
 *
 * Pure planning: no stores, no posting, no audio. Validation reuses the command
 * builders. Not wired into production yet.
  *
  * The posting step (`postUserFactCommand`) plans via the dispatcher above
  * and posts the single command through `executeOwnerCommand` — the full
  * intent → command → outcome path in one call so future library UI cannot
  * bypass validation or hand-route the channel (all four facts are
  * catalog-channel per the router). Validation throws before anything
  * posts.
 */

export type UserFactIntent =
  | { readonly action: 'favorite'; readonly media: number; readonly subsong?: number | null; readonly favorite: boolean }
  | { readonly action: 'rate'; readonly media: number; readonly subsong?: number | null; readonly rating: number | undefined }
  | {
      readonly action: 'bookmark';
      readonly media: number;
      readonly subsong?: number | null;
      readonly positionSeconds: number;
      readonly label: string;
    }
  | { readonly action: 'removeBookmark'; readonly id: number };

/**
 * Plan one user-facts intent and post it through the owner client, returning
 * the owner outcome. Planning validation throws before anything posts.
 */
export async function postUserFactCommand(
  client: CoreOwnerClient,
  intent: UserFactIntent
): Promise<CoreCatalogOutcome> {
  return (await executeOwnerCommand(client, planUserFactCommand(intent))) as CoreCatalogOutcome;
}

/** Map one user-facts intent to its core catalog command. */
export function planUserFactCommand(intent: UserFactIntent): CoreCatalogCommand {
  switch (intent.action) {
    case 'favorite':
      return buildFavoriteCommand(intent.media, intent.subsong ?? null, intent.favorite);
    case 'rate':
      return buildRateCommand(intent.media, intent.subsong ?? null, intent.rating);
    case 'bookmark':
      return buildBookmarkCommand(intent.media, intent.subsong ?? null, intent.positionSeconds, intent.label);
    case 'removeBookmark':
      return buildRemoveBookmarkCommand(intent.id);
    default:
      throw new Error(`Invalid user-fact intent: ${String((intent as { action?: unknown }).action)}`);
  }
}
