import {
  buildAddRootCommand,
  buildRemoveRootCommand,
  type CoreCatalogCommand,
  type SvelteRootInput
} from './catalog-commands';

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
 * Pure: no enumeration, handles, workers, or SQL. Validation reuses the
 * command builders. Not wired into production yet.
 */

export type ManagedRootIntent =
  | { readonly action: 'addRoot'; readonly input: SvelteRootInput }
  | { readonly action: 'removeRoot'; readonly rootId: number };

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
