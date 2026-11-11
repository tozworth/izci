import { get } from 'svelte/store';
import { getFlaggedProfileStore } from './flagged-binding';
import { clearFlaggedQueue, playFlaggedOccurrence, queueFlaggedNextBatch } from './flagged-queue';
import { parseCoreOccurrenceIds } from './queue-panel-feed';
import { parseCoreDrivenTrackId } from './queue-track-adapter';

/**
 * Core Up Next panel actions for the A2 shell cutover (part 2: actions).
 *
 * The main-window Up Next panel renders core rows behind the flag (see
 * `upnext-panel-feed.ts`), so its own actions must reach core too. Core owns
 * the queued `up_next` order instead of the legacy `up-next` store: one
 * `up_next` per occurrence plus `clear_up_next`, with no single-remove
 * command. Single removes (context action, activate) therefore emulate the
 * legacy drop by clearing and re-adding the surviving live order; the full
 * clear maps directly to `clear_up_next`.
 *
 * Only fully core-driven selections route (mixed or legacy ids fall through);
 * without a live binding or queue snapshot everything passes through.
 * Failures warn and stay caller-side: posts are fire-and-forget from UI
 * dispatch, and the shared observation reconciles the panel on success. Other
 * queue actions on up-next rows (favorite/rate/copy) keep routing through the
 * existing queue panel dispatcher tried next by the handler.
 */

function reportFailure(actionId: string, error: unknown): void {
  console.warn(`[core-upnext-panel-actions] ${actionId} failed`, String(error));
}

async function dropOccurrencesFromUpNext(occurrences: number[]): Promise<void> {
  const store = getFlaggedProfileStore();
  if (!store) return;
  const live = get(store.observation).queue?.upNext ?? null;
  if (!live) return;
  const remove = new Set(occurrences);
  const survivors = live.filter((id: number) => !remove.has(id));
  if (survivors.length === live.length) return;
  await clearFlaggedQueue();
  if (survivors.length > 0) await queueFlaggedNextBatch(survivors);
}

/**
 * Route one Up Next panel context action to the flagged queue. Returns `true`
 * when the action was taken (caller must skip the legacy path, then try the
 * queue dispatcher for non-up-next actions), `false` to fall through.
 */
export function tryCoreUpNextContextAction(actionId: string, ids: string[]): boolean {
  if (actionId !== 'remove-from-up-next') return false;
  const occurrences = parseCoreOccurrenceIds(ids);
  if (!occurrences) return false;
  if (!getFlaggedProfileStore()) return false;
  void dropOccurrencesFromUpNext(occurrences).catch((error: unknown) =>
    reportFailure(actionId, error)
  );
  return true;
}

/** Drop the whole queued play-next list through core. Returns `true` when taken. */
export function tryCoreUpNextClear(): boolean {
  if (!getFlaggedProfileStore()) return false;
  void clearFlaggedQueue().catch((error: unknown) => reportFailure('clear', error));
  return true;
}

/**
 * Activate one Up Next row through core (single-click/double-click): drop it
 * from the queued list when present, then start the occurrence. Returns `true`
 * when taken (caller must skip the legacy activate path).
 */
export function tryCoreUpNextActivate(id: string): boolean {
  const occurrence = parseCoreDrivenTrackId(id);
  if (occurrence === null) return false;
  if (!getFlaggedProfileStore()) return false;
  void (async () => {
    await dropOccurrencesFromUpNext([occurrence]);
    await playFlaggedOccurrence(occurrence);
  })().catch((error: unknown) => reportFailure('activate', error));
  return true;
}
