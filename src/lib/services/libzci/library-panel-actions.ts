import { get } from 'svelte/store';
import { getFlaggedProfileStore } from './flagged-binding';
import { appendFlaggedSources, clearFlaggedQueueAll, favoriteFlaggedMedia, playFlaggedOccurrence, queueFlaggedNextBatch, rateFlaggedMedia, shuffleFlaggedQueue } from './flagged-queue';
import { catalogAppendSources, catalogSourceForRow } from './catalog-source';
import { removeFlaggedMedia } from './flagged-catalog-remove';
import { parseCoreMediaId, parseCoreMediaIds } from './library-panel-feed';
import { parseTrackRatingAction } from '$lib/services/track-ratings';

/**
 * Core library panel actions for the A2 shell cutover (part 2: actions).
 *
 * The main-window Library tab renders core rows behind the flag (see
 * `library-panel-feed.ts`), so its context actions must reach core too. This
 * module owns the narrow dispatch the panel handler calls before the legacy
 * collections path: `toggle-favorite`, `remove`, `rate:*`, `add-to-queue`,
 * `play-next`, `replace-queue`, `shuffle-play` and `copy-filename` post through the flagged catalog/queue helpers or the clipboard (favorite flips per the live catalog
 * state — all-favorited clears, otherwise favorites — rating applies to every
 * selected media, removals post as one selection-ordered batch, and
 * `add-to-queue` appends the entries' own catalog sources in selection
 * order, `play-next` appends then queues the new occurrences next,
 * `replace-queue` clears the live queue then appends, `shuffle-play` clears, appends, shuffles the new occurrences and starts a random one, filenames copy the live catalog display paths in selection order). Every other action id passes through (`false`) — presentational
 * actions (details/lyrics/navigation) plus `reset-play-count` stay legacy-bound until later slices.
 *
 * Activation (`tryCoreLibraryActivate` below) covers double-click/Enter on
 * core library/favorites rows: the entry's own catalog source is appended
 * and the new occurrence starts, mirroring the legacy add-then-play. Images
 * fall through (viewer-owned URLs stay legacy for now).
 *
 * Only fully library-driven selections route (mixed or legacy ids fall
 * through); without a live binding everything passes through. Failures warn
 * and stay caller-side: posts are fire-and-forget from UI dispatch, and the
 * shared observation reconciles the panel on success.
 */

export type CoreLibraryPanelAction = 'toggle-favorite' | 'remove' | 'rate' | 'add-to-queue' | 'play-next' | 'replace-queue' | 'shuffle-play' | 'copy-filename';

function reportFailure(actionId: string, error: unknown): void {
  console.warn(`[core-library-panel-actions] ${actionId} failed`, String(error));
}

/**
 * Route one panel context action to the flagged catalog. Returns `true` when
 * the action was taken (caller must skip the legacy path), `false` to fall
 * through to it.
 */
export function tryCoreLibraryContextAction(actionId: string, ids: string[]): boolean {
  if (
    actionId !== 'toggle-favorite' &&
    actionId !== 'remove' &&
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

/**
 * Activate one library/favorites panel row through core (double-click/Enter).
 * Appends the entry's own catalog source and starts the new occurrence,
 * mirroring the legacy add-then-play. Returns `true` when taken (caller must
 * skip the legacy activation path), `false` to fall through. Images, unknown
 * ids, and missing bindings fall through; failures warn and stay handled.
 */
export function tryCoreLibraryActivate(id: string): boolean {
  const media = parseCoreMediaId(id);
  if (media === null) return false;
  const store = getFlaggedProfileStore();
  if (!store) return false;
  const rows = get(store.observation).catalog?.rows ?? null;
  const row = rows?.find((entry) => entry.mediaId === media) ?? null;
  if (!row || row.kind === 'image') return false;
  void (async () => {
    const outcomes = await appendFlaggedSources([catalogSourceForRow(row)]);
    const appended = outcomes.flatMap((outcome) => outcome.appended);
    if (appended.length === 0) return;
    await playFlaggedOccurrence(appended[0]!);
  })().catch((error: unknown) => reportFailure('activate', error));
  return true;
}
