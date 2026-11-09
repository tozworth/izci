import { validateBookmarkTarget } from './bookmarks';
import {
  buildCatalogQuery,
  serializeCatalogQuery,
  type CoreCatalogQuery
} from './catalog-query';

/**
 * Entry-reads intent dispatcher for the A2 Svelte adoption.
 *
 * Track-details UI reads timestamped bookmarks per media/subsonng and the
 * image viewer reads the captured core image sequence, while core owns them
 * as `bookmarks` / `image_sequence` owner queries (target validation lives
 * in `bookmarks.ts`; sequence queries reuse the `catalog-query.ts` shape).
 * Together with `details-query-map.ts` (lyrics/artwork/rendition) and
 * `catalog-browse-map.ts` (page/groups), this pins the last two
 * parameterized owner read queries — every read channel with arguments now
 * has a single call-site agreement, so future wiring cannot drift on
 * subsong defaults or sequence-query bounds. (`queryRoots` and `restore`
 * take no arguments; attach/context/ack/output-error/close are transport
 * lifecycle, not reads.)
 *
 * - `bookmarks` (a media id plus optional subsong) →
 *   `queryBookmarks(media, subsong ?? null)`;
 * - `imageSequence` (a partial catalog query) →
 *   `queryImageSequence(validated query)`.
 *
 * Pure: no posting, no facades, no SQL. Validation reuses the existing
 * builders so malformed intents throw before touching the 32-request table.
 * Not wired into production yet.
 */

export type EntryReadsIntent =
  | { readonly action: 'bookmarks'; readonly media: number; readonly subsong?: number | null }
  | { readonly action: 'imageSequence'; readonly query?: Partial<CoreCatalogQuery> };

export type EntryReadsCall =
  | { readonly method: 'queryBookmarks'; readonly media: number; readonly subsong: number | null }
  | { readonly method: 'queryImageSequence'; readonly query: CoreCatalogQuery };

/** Map one entry-read intent to its validated owner query. */
export function planEntryReads(intent: EntryReadsIntent): EntryReadsCall {
  switch (intent.action) {
    case 'bookmarks': {
      const subsong = intent.subsong ?? null;
      validateBookmarkTarget(intent.media, subsong);
      return { method: 'queryBookmarks', media: intent.media, subsong };
    }
    case 'imageSequence': {
      const query = buildCatalogQuery(intent.query ?? {});
      serializeCatalogQuery(query);
      return { method: 'queryImageSequence', query };
    }
    default:
      throw new Error(`Invalid entry-reads intent: ${String((intent as { action?: unknown }).action)}`);
  }
}
