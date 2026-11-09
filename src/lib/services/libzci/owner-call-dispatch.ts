import type { CoreOwnerClient } from './owner-client';
import type { CatalogBrowseCall } from './catalog-browse-map';
import type { DetailsQueryCall } from './details-query-map';
import type { EntryReadsCall } from './entry-reads-map';
import type { ScanCall } from './scan-intent-map';

/**
 * Owner-call executor for the A2 Svelte adoption.
 *
 * The call dispatchers (`scan-intent-map`, `details-query-map`,
 * `catalog-browse-map`, `entry-reads-map`) pin which owner query serves which
 * UI intent, and `owner-client.ts` pins the method signatures — but nothing
 * pinned that the descriptors actually route to their methods with the right
 * arguments, so descriptor/signature drift would only surface at wiring
 * time. This module is the single execution site: the future document
 * binding plans a call with the intent maps and executes it here against
 * its owner client (worker-backed for owners, channel-forwarded for
 * followers — both satisfy the same method surface).
 *
 * Returns the owner's validated result as `unknown`; callers narrow by the
 * call they planned. Rejects unknown call shapes before touching the
 * client. Owns no transport, storage, or posting beyond the client's own
 * `post`. Not wired into production yet.
 */

export type OwnerCall = ScanCall | DetailsQueryCall | CatalogBrowseCall | EntryReadsCall;

/** Execute one planned owner call against the binding's owner client. */
export function executeOwnerCall(client: CoreOwnerClient, call: OwnerCall): Promise<unknown> {
  switch (call.method) {
    case 'beginScan':
      return client.beginScan(call.root);
    case 'cancelScan':
      return client.cancelScan(call.token);
    case 'finishScan':
      return client.finishScan(call.token);
    case 'queryLyrics':
      return client.queryLyrics(call.media);
    case 'queryArtwork':
      return client.queryArtwork(call.media);
    case 'queryRendition':
      return client.queryRendition(call.media, call.kind, call.maxEdge);
    case 'queryCatalog':
      return client.queryCatalog(call.query);
    case 'queryGroups':
      return client.queryGroups(call.by, call.query);
    case 'queryBookmarks':
      return client.queryBookmarks(call.media, call.subsong);
    case 'queryImageSequence':
      return client.queryImageSequence(call.query);
    default:
      return Promise.reject(new Error(`Invalid owner call: ${String((call as { method?: unknown }).method)}`));
  }
}
