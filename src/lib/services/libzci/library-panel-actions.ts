import { get } from 'svelte/store';
import { getFlaggedProfileStore } from './flagged-binding';
import { favoriteFlaggedMedia, rateFlaggedMedia } from './flagged-queue';
import { removeFlaggedMedia } from './flagged-catalog-remove';
import { parseCoreMediaIds } from './library-panel-feed';
import { parseTrackRatingAction } from '$lib/services/track-ratings';

/**
 * Core library panel actions for the A2 shell cutover (part 2: actions).
 *
 * The main-window Library tab renders core rows behind the flag (see
 * `library-panel-feed.ts`), so its context actions must reach core too. This
 * module owns the narrow dispatch the panel handler calls before the legacy
 * collections path: `toggle-favorite`, `remove` and `rate:*` post through the
 * flagged catalog/user-facts helpers (favorite flips per the live catalog
 * state — all-favorited clears, otherwise favorites — rating applies to every
 * selected media, removals post as one selection-ordered batch). Every other
 * action id passes through (`false`) — presentational actions
 * (details/lyrics/copy/navigation) and queue-building ones
 * (add-to-queue/replace-queue/shuffle-play/play-next, which need source
 * references the snapshot does not carry yet) plus `reset-play-count` stay
 * legacy-bound until later slices.
 *
 * Only fully library-driven selections route (mixed or legacy ids fall
 * through); without a live binding everything passes through. Failures warn
 * and stay caller-side: posts are fire-and-forget from UI dispatch, and the
 * shared observation reconciles the panel on success.
 */

export type CoreLibraryPanelAction = 'toggle-favorite' | 'remove' | 'rate';

function reportFailure(actionId: string, error: unknown): void {
  console.warn(`[core-library-panel-actions] ${actionId} failed`, String(error));
}

/**
 * Route one panel context action to the flagged catalog. Returns `true` when
 * the action was taken (caller must skip the legacy path), `false` to fall
 * through to it.
 */
export function tryCoreLibraryContextAction(actionId: string, ids: string[]): boolean {
  if (actionId !== 'toggle-favorite' && actionId !== 'remove' && !parseTrackRatingAction(actionId).matched) {
    return false;
  }
  const mediaIds = parseCoreMediaIds(ids);
  if (!mediaIds) return false;
  const store = getFlaggedProfileStore();
  if (!store) return false;
  if (actionId === 'toggle-favorite') {
    const rows = get(store.observation).catalog?.rows ?? null;
    if (!rows) return false;
    const favoriteByMedia = new Map(rows.map((row) => [row.mediaId, row.favorite]));
    const target = mediaIds.every((media) => favoriteByMedia.get(media) === true) ? false : true;
    void (async () => {
      for (const media of mediaIds) {
        await favoriteFlaggedMedia(media, target);
      }
    })().catch((error: unknown) => reportFailure(actionId, error));
    return true;
  }
  if (actionId === 'remove') {
    void removeFlaggedMedia(mediaIds).catch((error: unknown) => reportFailure(actionId, error));
    return true;
  }
  const rating = parseTrackRatingAction(actionId).rating;
  void (async () => {
    for (const media of mediaIds) {
      await rateFlaggedMedia(media, rating);
    }
  })().catch((error: unknown) => reportFailure(actionId, error));
  return true;
}
