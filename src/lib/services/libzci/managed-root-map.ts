import {
  buildAddRootCommand,
  buildRemoveRootCommand,
  type CoreCatalogCommand,
  type SvelteRootInput
} from './catalog-commands';
import { executeOwnerCommand } from './owner-command-dispatch';
import type { CoreCatalogOutcome, CoreOwnerClient } from './owner-client';

/**
 * Managed-root intent dispatcher for the A2 Svelte adoption.
 *
 * Library UI adds/removes managed scan folders while core owns them as
 * `root`/`remove_root` catalog commands (source validation plus scan
 * settings mapping live in the builders). This module pins the single
 * call-site agreement so future folder UI cannot drift on settings mapping:
 *
 * - `addRoot` (a Svelte folder with library mode + verification flags) →
 *   `root` command;
 * - `removeRoot` (a managed root id) → `remove_root` command.
 *
 * Pure planning: no enumeration, handles, workers, or SQL. Validation reuses the
 * command builders. Not wired into production yet.
  *
  * The posting step (`postRootCommand`) plans via the dispatcher below and
  * posts the single command through `executeOwnerCommand` — the full intent
  * → command → outcome path in one call so future folder UI cannot bypass
  * validation or hand-route the channel (both roots are catalog-channel per
  * the router). Validation throws before anything posts.
 */

export type ManagedRootIntent =
  | { readonly action: 'addRoot'; readonly input: SvelteRootInput }
  | { readonly action: 'removeRoot'; readonly rootId: number };

/**
 * Plan one managed-root intent and post it through the owner client,
 * returning the owner outcome. Planning validation throws before anything
 * posts.
 */
export async function postRootCommand(
  client: CoreOwnerClient,
  intent: ManagedRootIntent
): Promise<CoreCatalogOutcome> {
  return (await executeOwnerCommand(client, planRootCommand(intent))) as CoreCatalogOutcome;
}

/** Map one managed-root intent to its core catalog command. */
export function planRootCommand(intent: ManagedRootIntent): CoreCatalogCommand {
  switch (intent.action) {
    case 'addRoot':
      return buildAddRootCommand(intent.input);
    case 'removeRoot':
      return buildRemoveRootCommand(intent.rootId);
    default:
      throw new Error(`Invalid managed-root intent: ${String((intent as { action?: unknown }).action)}`);
  }
}
