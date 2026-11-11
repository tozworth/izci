import { get } from 'svelte/store';
import { getFlaggedProfileStore } from './flagged-binding';
import type { CatalogSnapshotRow } from './catalog-snapshot';

/**
 * Bounded catalog snapshot wait for the A2 Svelte adoption.
 *
 * Catalog `add` outcomes carry media ids before the shared observation
 * publishes the page containing them, so queue-building callers (picker
 * adds, launch imports) must wait for the snapshot to catch up before
 * joining append sources. This module owns that wait without opening
 * channels, workers, or timers beyond one bounded `setTimeout`:
 *
 * - resolves the live rows immediately when they already contain every id;
 * - otherwise subscribes to the observation and resolves on the first
 *   snapshot that does;
 * - resolves `null` on timeout or binding loss so callers can still finish
 *   (added files stay in the library either way).
 *
 * Pure coordination: no posting, no storage, no audio.
 */
export async function waitForCatalogMedia(
  mediaIds: number[],
  timeoutMs: number
): Promise<CatalogSnapshotRow[] | null> {
  const ready = (rows: CatalogSnapshotRow[] | null): CatalogSnapshotRow[] | null => {
    if (!rows) return null;
    const byMedia = new Set(rows.map((row) => row.mediaId));
    return mediaIds.every((media) => byMedia.has(media)) ? rows : null;
  };
  const store = getFlaggedProfileStore();
  if (!store) {
    return null;
  }
  const initial = ready(get(store.observation).catalog?.rows ?? null);
  if (initial) {
    return initial;
  }
  return new Promise((resolve) => {
    let unsubscribe: () => void = () => undefined;
    const timer = setTimeout(() => {
      unsubscribe();
      const latest = getFlaggedProfileStore();
      resolve(ready(latest ? get(latest.observation).catalog?.rows ?? null : null));
    }, Math.max(0, timeoutMs));
    unsubscribe = store.observation.subscribe((observation) => {
      const rows = ready(observation.catalog?.rows ?? null);
      if (!rows) return;
      clearTimeout(timer);
      unsubscribe();
      resolve(rows);
    });
  });
}
