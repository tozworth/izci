import { validateManagedRoot, type CoreManagedRoot } from './scan-roots';

/**
 * Launch-scan ordering for managed roots.
 *
 * Roots that opt into `scan_on_launch` run automatically after profile open
 * (mirroring crude `BrowserCatalog.launchScans`): ids queue in root order
 * and drain one at a time; a manual scan clears the queue first. Completion
 * advances the queue; cancellation/failure drops the active root and
 * continues only for queued automatic runs. This module pins the pure order
 * so the future worker run matches the crude sequence before any scan
 * executes.
 *
 * Nothing here opens directories, probes bytes, stages media, or writes SQL.
 */

/** Root ids opting into launch scans, in root order. */
export function launchRootIds(roots: CoreManagedRoot[]): number[] {
  for (const root of roots) validateManagedRoot(root);
  return roots.filter((root) => root.config.settings.scan_on_launch).map((root) => root.id);
}

/** Dequeue the next launch-scan root (`null` when the queue is empty). */
export function nextLaunchRoot(queue: number[]): { id: number; rest: number[] } | null {
  const [id, ...rest] = queue;
  if (id === undefined) return null;
  return { id, rest };
}

/** Manual scans clear pending launch runs before starting. */
export function clearLaunchQueue(): [] {
  return [];
}
