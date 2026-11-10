import { getFlaggedProfileStore } from './flagged-binding';
import { planDetailsQuery } from './details-query-map';
import { planEntryReads } from './entry-reads-map';
import { executeOwnerCall } from './owner-call-dispatch';
import { postUserFactCommand } from './user-facts-map';
import type { CoreCatalogQuery } from './catalog-query';
import type { CoreRenditionKind } from './rendition-request';
import type { CoreBookmark } from './bookmarks';
import type { CoreLyricsDocument } from './lyrics-document';
import type { CoreEncodedArtwork } from './artwork-job';
import type { CoreRenditionResult } from './rendition-job';
import type { CoreImageSequence } from './image-sequence';
import type { CoreCatalogOutcome, CoreOwnerClient } from './owner-client';

/**
 * Flag-gated details + entry-reads actions for the Svelte adoption.
 *
 * Track-details UI reads per-media lyrics, encoded artwork, and bounded PNG
 * renditions plus timestamped bookmarks and the captured image sequence,
 * while core owns them as `lyrics`/`artwork`/`rendition`/`bookmarks`/
 * `image_sequence` owner queries (budgets shared, results transient and
 * never persisted). The intent maps already pin which owner query serves
 * which read, and the user-facts poster pins bookmark writes — but no live
 * caller exercised them from any Svelte realm. This module owns the
 * experiment actions that close that loop without opening channels,
 * workers, or storage:
 *
 * - `queryFlaggedLyrics` / `queryFlaggedArtwork` /
 *   `queryFlaggedRendition(media, kind, maxEdge)` plan through
 *   `details-query-map.ts` and execute through `owner-call-dispatch.ts`;
 * - `queryFlaggedBookmarks(media, subsong?)` /
 *   `queryFlaggedImageSequence(query?)` plan through `entry-reads-map.ts`
 *   the same way;
 * - `addFlaggedBookmark(media, positionSeconds, label, subsong?)` /
 *   `removeFlaggedBookmark(id)` post through `user-facts-map.ts`.
 *
 * Nothing here decodes bytes, caches payloads, or touches SQL; results
 * stay caller-local (components own object URLs and viewer state).
 * Rejects while the flag is off.
 */

function requireStore(): NonNullable<ReturnType<typeof getFlaggedProfileStore>> {
  const store = getFlaggedProfileStore();
  if (!store) throw new Error('Profile binding is off: open with ?libzci-profile=1');
  return store;
}

/** Read one media entry's lyric document (`null` when it carries none). */
export async function queryFlaggedLyrics(media: number): Promise<CoreLyricsDocument | null> {
  const store = requireStore();
  const call = planDetailsQuery({ action: 'lyrics', media });
  return (await executeOwnerCall(store.client as CoreOwnerClient, call)) as CoreLyricsDocument | null;
}

/** Read one media entry's encoded artwork (`null` when it carries no cover). */
export async function queryFlaggedArtwork(media: number): Promise<CoreEncodedArtwork | null> {
  const store = requireStore();
  const call = planDetailsQuery({ action: 'artwork', media });
  return (await executeOwnerCall(store.client as CoreOwnerClient, call)) as CoreEncodedArtwork | null;
}

/** Render one media entry's bounded PNG rendition. */
export async function queryFlaggedRendition(
  media: number,
  kind: CoreRenditionKind,
  maxEdge: number
): Promise<CoreRenditionResult> {
  const store = requireStore();
  const call = planDetailsQuery({ action: 'rendition', media, kind, maxEdge });
  return (await executeOwnerCall(store.client as CoreOwnerClient, call)) as CoreRenditionResult;
}

/** Read one media entry's timestamped bookmarks in core order. */
export async function queryFlaggedBookmarks(
  media: number,
  subsong: number | null = null
): Promise<CoreBookmark[]> {
  const store = requireStore();
  const call = planEntryReads({ action: 'bookmarks', media, subsong });
  return (await executeOwnerCall(store.client as CoreOwnerClient, call)) as CoreBookmark[];
}

/** Read the captured core image sequence for a catalog query. */
export async function queryFlaggedImageSequence(
  query: Partial<CoreCatalogQuery> = {}
): Promise<CoreImageSequence> {
  const store = requireStore();
  const call = planEntryReads({ action: 'imageSequence', query });
  return (await executeOwnerCall(store.client as CoreOwnerClient, call)) as CoreImageSequence;
}

/** Add one timestamped bookmark; returns the catalog outcome (new id at `bookmark`). */
export async function addFlaggedBookmark(
  media: number,
  positionSeconds: number,
  label: string,
  subsong: number | null = null
): Promise<CoreCatalogOutcome> {
  const store = requireStore();
  return postUserFactCommand(store.client as CoreOwnerClient, {
    action: 'bookmark',
    media,
    subsong,
    positionSeconds,
    label
  });
}

/** Remove one bookmark by id; returns the catalog outcome. */
export async function removeFlaggedBookmark(id: number): Promise<CoreCatalogOutcome> {
  const store = requireStore();
  return postUserFactCommand(store.client as CoreOwnerClient, { action: 'removeBookmark', id });
}
