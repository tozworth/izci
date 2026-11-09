import { buildRenditionRequest, type CoreRenditionKind } from './rendition-request';

/**
 * Details-query intent dispatcher for the A2 Svelte adoption.
 *
 * Track-details UI reads per-media lyrics, encoded artwork, and bounded PNG
 * renditions while core owns them as `lyrics`/`artwork`/`rendition` owner
 * queries (media-id validation lives in `owner-client.ts`; rendition shape
 * validation lives in `rendition-request.ts`; transient budgets live in
 * `transient-jobs.ts`). The query methods already pin each shape, but
 * details UI had no single agreement on which owner query serves which view
 * action — future wiring could drift on media-id validation or mix rendition
 * kinds/edges (rendition results stay transient and never enter queue/catalog
 * records).
 *
 * - `lyrics` (a media id) → `queryLyrics(media)`;
 * - `artwork` (a media id) → `queryArtwork(media)`;
 * - `rendition` (a media id plus kind/edge) → `queryRendition(media, kind,
 *   maxEdge)`.
 *
 * Pure: no posting, no decoding, no workers, no caches. Validation mirrors
 * the owner-client bounds so malformed intents throw before touching the
 * 32-request table. Not wired into production yet.
 */

export type DetailsQueryIntent =
  | { readonly action: 'lyrics'; readonly media: number }
  | { readonly action: 'artwork'; readonly media: number }
  | { readonly action: 'rendition'; readonly media: number; readonly kind: CoreRenditionKind; readonly maxEdge: number };

export type DetailsQueryCall =
  | { readonly method: 'queryLyrics'; readonly media: number }
  | { readonly method: 'queryArtwork'; readonly media: number }
  | { readonly method: 'queryRendition'; readonly media: number; readonly kind: CoreRenditionKind; readonly maxEdge: number };

function checkMedia(media: number, field: string): void {
  if (!Number.isSafeInteger(media) || media <= 0) {
    throw new Error(`Invalid ${field} media: ${String(media)}`);
  }
}

/** Map one details-query intent to its validated owner query. */
export function planDetailsQuery(intent: DetailsQueryIntent): DetailsQueryCall {
  switch (intent.action) {
    case 'lyrics':
      checkMedia(intent.media, 'lyric');
      return { method: 'queryLyrics', media: intent.media };
    case 'artwork':
      checkMedia(intent.media, 'artwork');
      return { method: 'queryArtwork', media: intent.media };
    case 'rendition': {
      checkMedia(intent.media, 'rendition');
      const request = buildRenditionRequest(intent.kind, intent.maxEdge);
      return { method: 'queryRendition', media: intent.media, kind: request.kind, maxEdge: request.spec.max_edge };
    }
    default:
      throw new Error(`Invalid details-query intent: ${String((intent as { action?: unknown }).action)}`);
  }
}
