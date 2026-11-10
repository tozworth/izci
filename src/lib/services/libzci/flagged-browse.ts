import { getFlaggedProfileStore } from './flagged-binding';
import { planCatalogBrowse } from './catalog-browse-map';
import { executeOwnerCall } from './owner-call-dispatch';
import type { CoreCatalogGroupBy, CoreCatalogGroupPage } from './catalog-groups';
import type { CoreCatalogQuery } from './catalog-query';
import type { CoreOwnerClient } from './owner-client';

/**
 * Flag-gated catalog-browsing action for the Svelte adoption.
 *
 * Library UI rolls catalog rows up by artist/album/genre/kind while core
 * owns the grouped pages (`catalog_groups`, shared 32-request budget). The
 * intent map already pins which owner query serves page reads vs group
 * rollups — but no live caller exercised the rollup path from any Svelte
 * realm. This module owns the experiment action that closes that loop
 * without opening channels, workers, or storage:
 *
 * - `queryFlaggedGroups(by, query?)` plans through `catalog-browse-map.ts`
 *   (group-by allowlist plus query validation) and executes through
 *   `owner-call-dispatch.ts`; results stay caller-local.
 *
 * Rejects while the flag is off.
 */

function requireStore(): NonNullable<ReturnType<typeof getFlaggedProfileStore>> {
  const store = getFlaggedProfileStore();
  if (!store) throw new Error('Profile binding is off: open with ?libzci-profile=1');
  return store;
}

/** Read one catalog group rollup over a validated query. */
export async function queryFlaggedGroups(
  by: CoreCatalogGroupBy,
  query: Partial<CoreCatalogQuery> = {}
): Promise<CoreCatalogGroupPage> {
  const store = requireStore();
  const call = planCatalogBrowse({ action: 'queryGroups', by, query });
  return (await executeOwnerCall(store.client as CoreOwnerClient, call)) as CoreCatalogGroupPage;
}
