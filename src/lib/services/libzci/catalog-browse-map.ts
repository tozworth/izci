import {
  buildCatalogQuery,
  serializeCatalogQuery,
  type CoreCatalogQuery
} from './catalog-query';
import { serializeCatalogGroupBy, type CoreCatalogGroupBy } from './catalog-groups';

/**
 * Catalog-browsing intent dispatcher for the A2 Svelte adoption.
 *
 * Library UI pages through catalog rows and group rollups while core owns
 * them as `catalog_query` / `catalog_groups` owner queries (query-shape
 * validation lives in `catalog-query.ts`; group-by wire values live in
 * `catalog-groups.ts`). The query builders already pin each shape, but
 * browsing UI had no single agreement on which owner query serves page reads
 * vs group rollups — future wiring could drift on limit/search/sort bounds
 * or post an unvalidated group-by (the `serializeCatalogGroupBy` helper
 * stringifies without checking, so a typo'd selector would fail
 * worker-side after passing document validation).
 *
 * - `queryPage` (a partial query) → `queryCatalog(validated query)`;
 * - `queryGroups` (a group-by selector plus a partial query) →
 *   `queryGroups(validated selector, validated query)`.
 *
 * Pure: no posting, no facades, no SQL. Validation reuses the builders plus
 * a selector allowlist so malformed intents throw before touching the
 * 32-request table. Not wired into production yet.
 */

export type CatalogBrowseIntent =
  | { readonly action: 'queryPage'; readonly query?: Partial<CoreCatalogQuery> }
  | { readonly action: 'queryGroups'; readonly by: CoreCatalogGroupBy; readonly query?: Partial<CoreCatalogQuery> };

export type CatalogBrowseCall =
  | { readonly method: 'queryCatalog'; readonly query: CoreCatalogQuery }
  | { readonly method: 'queryGroups'; readonly by: CoreCatalogGroupBy; readonly query: CoreCatalogQuery };

const VALID_GROUP_BYS: ReadonlySet<string> = new Set(['artist', 'album', 'genre', 'kind']);

/** Map one catalog-browsing intent to its validated owner query. */
export function planCatalogBrowse(intent: CatalogBrowseIntent): CatalogBrowseCall {
  switch (intent.action) {
    case 'queryPage': {
      const query = buildCatalogQuery(intent.query ?? {});
      serializeCatalogQuery(query);
      return { method: 'queryCatalog', query };
    }
    case 'queryGroups': {
      if (!VALID_GROUP_BYS.has(intent.by)) {
        throw new Error(`Invalid catalog group-by: ${String(intent.by)}`);
      }
      serializeCatalogGroupBy(intent.by);
      const query = buildCatalogQuery(intent.query ?? {});
      serializeCatalogQuery(query);
      return { method: 'queryGroups', by: intent.by, query };
    }
    default:
      throw new Error(`Invalid catalog-browse intent: ${String((intent as { action?: unknown }).action)}`);
  }
}
