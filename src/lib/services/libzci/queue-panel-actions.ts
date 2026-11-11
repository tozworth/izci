import { get } from 'svelte/store';
import { getFlaggedProfileStore } from './flagged-binding';
import {
  favoriteFlaggedMedia,
  queueFlaggedNextBatch,
  rateFlaggedMedia,
  removeFlaggedOccurrence,
  shuffleFlaggedQueue
} from './flagged-queue';
import { mediaIdsForOccurrences } from './catalog-source';
import { parseCoreOccurrenceIds } from './queue-panel-feed';
import { parseTrackRatingAction } from '$lib/services/track-ratings';

/**
 * Core queue panel actions for the A2 shell cutover (part 2: actions).
 *
 * The main-window queue panel renders core rows behind the flag (see
 * `queue-panel-feed.ts`), so its context actions must reach core too. This
 * module owns the narrow dispatch the panel handler calls before the legacy
 * collections path: `randomize-queue`, `remove`, `play-next`,
 * `toggle-favorite`, `rate:*` and `copy-filename` post through the flagged
 * queue helpers or the clipboard (live occurrence order comes from the
 * current observation, removals post in selection order, play-next preserves
 * it, favorites/ratings join occurrences to catalog media via the shared
 * source key and post per media in selection order with the live catalog
 * favorite state deciding the toggle, filenames copy the live queue display
 * paths in selection order). Every other action id passes through (`false`)
 * — presentational actions (details/lyrics) and legacy-bound ones (library
 * copies) stay harmless no-ops for core rows on the legacy path until later
 * slices.
 *
 * Only fully core-driven selections route (mixed or legacy ids fall
 * through); without a live binding everything passes through. Failures warn
 * and stay caller-side: posts are fire-and-forget from UI dispatch, and the
 * shared observation reconciles the panel on success.
 */

export type CoreQueuePanelAction = 'randomize-queue' | 'remove' | 'play-next' | 'toggle-favorite' | 'rate' | 'copy-filename';

function isRoutableAction(actionId: string): actionId is CoreQueuePanelAction {
  return actionId === 'randomize-queue' ||
    actionId === 'remove' ||
    actionId === 'play-next' ||
    actionId === 'toggle-favorite' ||
    actionId === 'copy-filename' ||
    parseTrackRatingAction(actionId).matched;
}

function reportFailure(actionId: string, error: unknown): void {
  console.warn(`[core-queue-panel-actions] ${actionId} failed`, String(error));
}

/**
 * Route one panel context action to the flagged queue. Returns `true` when
 * the action was taken (caller must skip the legacy path), `false` to fall
 * through to it.
 */
export function tryCoreQueueContextAction(actionId: string, ids: string[]): boolean {
  if (!isRoutableAction(actionId)) return false;
  const occurrences = parseCoreOccurrenceIds(ids);
  if (!occurrences) return false;
  const store = getFlaggedProfileStore();
  if (!store) return false;
  if (actionId === 'randomize-queue') {
    const liveOrder = (get(store.observation).queue?.rows ?? []).map((row) => row.occurrenceId);
    void shuffleFlaggedQueue(liveOrder).catch((error: unknown) => reportFailure(actionId, error));
    return true;
  }
  if (actionId === 'remove') {
    void (async () => {
      for (const occurrence of occurrences) {
        await removeFlaggedOccurrence(occurrence);
      }
    })().catch((error: unknown) => reportFailure(actionId, error));
    return true;
  }
  if (actionId === 'copy-filename') {
    const rows = get(store.observation).queue?.rows ?? null;
    if (!rows) return false;
    const pathByOccurrence = new Map(rows.map((row) => [row.occurrenceId, row.displayPath]));
    const paths: string[] = [];
    for (const occurrence of occurrences) {
      const path = pathByOccurrence.get(occurrence);
      if (!path) return false;
      paths.push(path);
    }
    if (paths.length === 0) return false;
    void navigator.clipboard.writeText(paths.join('\n')).catch((error: unknown) => reportFailure(actionId, error));
    return true;
  }
  if (actionId === 'toggle-favorite' || parseTrackRatingAction(actionId).matched) {
    const observation = get(store.observation);
    const mediaIds = mediaIdsForOccurrences(
      observation.queue?.rows ?? null,
      observation.catalog?.rows ?? null,
      occurrences
    );
    if (!mediaIds) return false;
    if (actionId === 'toggle-favorite') {
      const rows = observation.catalog?.rows ?? null;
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
    const rating = parseTrackRatingAction(actionId).rating;
    void (async () => {
      for (const media of mediaIds) {
        await rateFlaggedMedia(media, rating);
      }
    })().catch((error: unknown) => reportFailure(actionId, error));
    return true;
  }
  void queueFlaggedNextBatch(occurrences).catch((error: unknown) => reportFailure(actionId, error));
  return true;
}
