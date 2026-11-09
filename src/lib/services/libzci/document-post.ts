import type { DocumentDispatch } from './document-dispatch';
import { executeOwnerCommand } from './owner-command-dispatch';
import type { CoreOwnerClient } from './owner-client';

/**
 * Document-dispatch posting step for the A2 Svelte adoption.
 *
 * One document tick already yields everything (`planDocumentTick` via
 * `DocumentTickLoop`) and `planDocumentDispatch` composes it into an ordered
 * command list plus an optional transport load — but nothing pinned who posts
 * the commands or what happens to the load, so future loop wiring could post
 * them out of order, double-post the advance, or leak the load onto the
 * owner channel. This module pins that last step:
 *
 * - posts `dispatch.commands` in order (progress checkpoint first, then the
 *   Ended `next` advance — the order `planDocumentDispatch` established)
 *   through `executeOwnerCommand` and returns the per-command outcomes;
 * - never touches `dispatch.load`: the transport materializes it, never the
 *   owner channel;
 * - empty dispatches resolve immediately without touching the client.
 *
 * Pure posting policy; the client (worker-backed or channel-forwarded)
 * owns delivery. Not wired into production yet.
 */

/** Post a planned document dispatch and return the per-command outcomes. */
export async function postDocumentDispatch(
  client: CoreOwnerClient,
  dispatch: DocumentDispatch
): Promise<unknown[]> {
  const outcomes: unknown[] = [];
  for (const command of dispatch.commands) {
    outcomes.push(await executeOwnerCommand(client, command));
  }
  return outcomes;
}
