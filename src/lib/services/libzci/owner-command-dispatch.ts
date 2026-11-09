import type { CoreCatalogCommand } from './catalog-commands';
import type { CoreOwnerClient } from './owner-client';
import type { CoreQueueCommand } from './queue-commands';

/**
 * Owner-command router and executor for the A2 Svelte adoption.
 *
 * Command dispatchers (`queue-navigation-map`, `user-facts-map`,
 * `output-level-map`, …) pin which builder serves each UI intent, and the
 * owner client pins the `queue()` / `catalog()` channel methods — but nothing
 * pinned which channel a planned command posts to, so every future wiring
 * site would re-derive it from `kind` by hand. Two traps make that
 * hand-derivation risky:
 *
 * - `settings` and `checkpoint` read catalog-ish but are queue-channel
 *   commands;
 * - `remove` exists on both channels: `{ kind: 'remove', id }` drops a queue
 *   occurrence while `{ kind: 'remove', media: [...] }` deletes catalog
 *   media — kind alone cannot route it;
 * - `finish_scan` is a catalog-kind command that must go through the
 *   `finishScan` helper, never `catalog()`.
 *
 * `routeOwnerCommand` pins the single channel decision (shape-aware for the
 * `remove` collision); `executeOwnerCommand` posts through the binding's
 * owner client (worker-backed for owners, channel-forwarded for followers).
 * Rejects worker-owned and unknown shapes before touching the client. Pure
 * routing; not wired into production yet.
 */

export type OwnerCommand = CoreQueueCommand | CoreCatalogCommand;

export type OwnerCommandChannel = 'queue' | 'catalog';

/** Decide which owner channel a planned command posts to. */
export function routeOwnerCommand(command: OwnerCommand): OwnerCommandChannel {
  switch (command.kind) {
    case 'volume':
    case 'mute':
    case 'append':
    case 'play':
    case 'up_next':
    case 'move':
    case 'next':
    case 'previous':
    case 'clear_up_next':
    case 'settings':
    case 'checkpoint':
      return 'queue';
    case 'remove':
      // Channel collision: occurrence `id` removes from the queue, `media`
      // batch removes from the catalog. Route by shape, never by kind alone.
      if (Array.isArray((command as { media?: unknown }).media)) return 'catalog';
      return 'queue';
    case 'favorite':
    case 'rate':
    case 'bookmark':
    case 'remove_bookmark':
    case 'root':
    case 'remove_root':
    case 'add':
      return 'catalog';
    case 'finish_scan':
      throw new Error('Invalid owner command: finish_scan stays on the finishScan helper, not catalog()');
    default:
      throw new Error(`Invalid owner command: ${String((command as { kind?: unknown }).kind)}`);
  }
}

/**
 * Post one planned command through the binding's owner client. Async so
 * routing refusals surface as rejections alongside owner failures —
 * callers uniformly await one promise.
 */
export async function executeOwnerCommand(client: CoreOwnerClient, command: OwnerCommand): Promise<unknown> {
  switch (routeOwnerCommand(command)) {
    case 'queue':
      return client.queue(command as CoreQueueCommand);
    case 'catalog':
      return client.catalog(command as CoreCatalogCommand);
  }
}
