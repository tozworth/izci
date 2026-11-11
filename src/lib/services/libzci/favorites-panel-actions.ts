import { get } from 'svelte/store';
import { getFlaggedProfileStore } from './flagged-binding';
import { appendFlaggedSources, clearFlaggedQueueAll, favoriteFlaggedMedia, playFlaggedOccurrence, queueFlaggedNextBatch, rateFlaggedMedia, shuffleFlaggedQueue } from './flagged-queue';
import { catalogAppendSources } from './catalog-source';
import { parseCoreMediaIds } from './library-panel-feed';
import { parseTrackRatingAction } from '$lib/services/track-ratings';

/**
 * Core favorites panel actions for the A2 shell cutover (part 2: actions).
 *
 * The favorites view renders core rows behind the flag (see
 * `toFavoritesPanelItems`), so its context actions must reach core too. This
 * module owns the narrow dispatch the panel handler calls after the library
 * dispatcher and before the legacy collections path: `remove-favorite`
 * unfavorites every selected media in order, `rate:*` applies the parsed
 * value (clear included) to every selected media, `add-to-queue` appends the
 * entries' own catalog sources in selection order, `play-next` appends then
 * queues the new occurrences next, `replace-queue` clears the live
 * queue then appends, and `shuffle-play` clears, appends, shuffles the new
 * occurrences and starts a random one, and `copy-filename` copies the live catalog display paths. The bare `rate` parent and
 * every other action id pass through (`false`) — presentational ones stay
 * legacy-bound until later slices. Note `rate:*`, `add-to-queue`, `play-next`,
 * `replace-queue`, `shuffle-play` and `copy-filename` in the favorites view are already claimed
 * by the library dispatcher tried first (identical core calls), so in practice
 * this module owns `remove-favorite` today.
 *
 * Only fully library-driven selections route (mixed or legacy ids fall
 * through); without a live binding everything passes through. Failures warn
 * and stay caller-side: posts are fire-and-forget from UI dispatch, and the
 * shared observation reconciles the panel on success.
 */

function reportFailure(actionId: string, error: unknown): void {
  console.warn(`[core-favorites-panel-actions] ${actionId} failed`, String(error));
}

/**
 * Route one favorites-panel context action to the flagged catalog. Returns
 * `true` when the action was taken (caller must skip the legacy path),
 * `false` to fall through to it.
 */
export function tryCoreFavoritesContextAction(actionId: string, ids: string[]): boolean {
  if (
    actionId !== 'remove-favorite' &&
    actionId !== 'add-to-queue' &&
    actionId !== 'play-next' &&
    actionId !== 'replace-queue' &&
    actionId !== 'shuffle-play' &&
    actionId !== 'copy-filename' &&
    !parseTrackRatingAction(actionId).matched
  ) {
    return false;
  }
  const mediaIds = parseCoreMediaIds(ids);
  if (!mediaIds) return false;
  const store = getFlaggedProfileStore();
  if (!store) return false;
  if (actionId === 'remove-favorite') {
    void (async () => {
      for (const media of mediaIds) {
        await favoriteFlaggedMedia(media, false);
      }
    })().catch((error: unknown) => reportFailure(actionId, error));
    return true;
  }
  if (actionId === 'add-to-queue') {
    const rows = get(store.observation).catalog?.rows ?? null;
    const sources = catalogAppendSources(rows, mediaIds);
    if (!sources) return false;
    void appendFlaggedSources(sources).catch((error: unknown) => reportFailure(actionId, error));
    return true;
  }
  if (actionId === 'play-next') {
    const rows = get(store.observation).catalog?.rows ?? null;
    const sources = catalogAppendSources(rows, mediaIds);
    if (!sources) return false;
    void (async () => {
      const outcomes = await appendFlaggedSources(sources);
      const appended = outcomes.flatMap((outcome) => outcome.appended);
      if (appended.length > 0) await queueFlaggedNextBatch(appended);
    })().catch((error: unknown) => reportFailure(actionId, error));
    return true;
  }
  if (actionId === 'replace-queue') {
    const observation = get(store.observation);
    const order = observation.queue?.rows.map((row) => row.occurrenceId);
    if (!order) return false;
    const sources = catalogAppendSources(observation.catalog?.rows ?? null, mediaIds);
    if (!sources) return false;
    void (async () => {
      await clearFlaggedQueueAll(order);
      await appendFlaggedSources(sources);
    })().catch((error: unknown) => reportFailure(actionId, error));
    return true;
  }
  if (actionId === 'shuffle-play') {
    const observation = get(store.observation);
    const order = observation.queue?.rows.map((row) => row.occurrenceId);
    if (!order) return false;
    const sources = catalogAppendSources(observation.catalog?.rows ?? null, mediaIds);
    if (!sources) return false;
    void (async () => {
      await clearFlaggedQueueAll(order);
      const outcomes = await appendFlaggedSources(sources);
      const appended = outcomes.flatMap((outcome) => outcome.appended);
      if (appended.length === 0) return;
      await shuffleFlaggedQueue(appended);
      const pick = appended[Math.floor(Math.random() * appended.length)]!;
      await playFlaggedOccurrence(pick);
    })().catch((error: unknown) => reportFailure(actionId, error));
    return true;
  }
  if (actionId === 'copy-filename') {
    const rows = get(store.observation).catalog?.rows ?? null;
    if (!rows) return false;
    const pathByMedia = new Map(rows.map((row) => [row.mediaId, row.displayPath]));
    const paths: string[] = [];
    for (const media of mediaIds) {
      const path = pathByMedia.get(media);
      if (!path) return false;
      paths.push(path);
    }
    if (paths.length === 0) return false;
    void navigator.clipboard.writeText(paths.join('\n')).catch((error: unknown) => reportFailure(actionId, error));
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
