import { get } from 'svelte/store';
import { getFlaggedProfileStore } from './flagged-binding';
import {
  queueFlaggedNextBatch,
  removeFlaggedOccurrence,
  shuffleFlaggedQueue
} from './flagged-queue';
import { parseCoreOccurrenceIds } from './queue-panel-feed';

/**
 * Core queue panel actions for the A2 shell cutover (part 2: actions).
 *
 * The main-window queue panel renders core rows behind the flag (see
 * `queue-panel-feed.ts`), so its context actions must reach core too. This
 * module owns the narrow dispatch the panel handler calls before the legacy
 * collections path: `randomize-queue`, `remove` and `play-next` post through
 * the flagged queue helpers (live occurrence order comes from the current
 * observation, removals post in selection order, play-next preserves it).
 * Every other action id passes through (`false`) — presentational actions
 * (details/lyrics) and legacy-bound ones (ratings/favorites/library copies)
 * stay harmless no-ops for core rows on the legacy path until later slices.
 *
 * Only fully core-driven selections route (mixed or legacy ids fall
 * through); without a live binding everything passes through. Failures warn
 * and stay caller-side: posts are fire-and-forget from UI dispatch, and the
 * shared observation reconciles the panel on success.
 */

export type CoreQueuePanelAction = 'randomize-queue' | 'remove' | 'play-next';

function isRoutableAction(actionId: string): actionId is CoreQueuePanelAction {
  return actionId === 'randomize-queue' || actionId === 'remove' || actionId === 'play-next';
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
  void queueFlaggedNextBatch(occurrences).catch((error: unknown) => reportFailure(actionId, error));
  return true;
}
