import { getFlaggedProfileStore } from './flagged-binding';
import { svelteFolderToScanSettings } from './scan-roots';
import { planScanCall } from './scan-intent-map';
import { postRootCommand } from './managed-root-map';
import { executeOwnerCall } from './owner-call-dispatch';
import type { CoreCatalogOutcome, CoreOwnerClient } from './owner-client';
import type { CoreScanPlan } from './scan-roots';

/**
 * Flag-gated managed-scan actions for the Svelte adoption.
 *
 * `flagged-observation.ts` already exposes read-only managed roots plus the
 * scan observation, and `ingest-sources.ts` covers file ingest — but no live
 * caller could add a genuine folder or start/cancel its scan: the JSON
 * `catalog` `root` command cannot carry a `FileSystemDirectoryHandle` into
 * the worker-owned capability registry. This module owns the three experiment
 * actions that close that loop without opening channels, workers, or storage:
 *
 * - `addFlaggedRoot(handle, options)` stages one picked directory
 *   worker-side (`add_root` channel) and returns the catalog outcome
 *   (the new root id); rejects while the flag is off;
 * - `beginFlaggedScan(rootId)` plans through `scan-intent-map.ts` and
 *   executes through `owner-call-dispatch.ts` so scan buttons cannot drift
 *   from the pinned intent contract; returns the worker plan (callers keep
 *   the token for cancel);
 * - `cancelFlaggedScan(token)` plans and executes the cancel the same way;
 * - `removeFlaggedRoot(rootId)` posts the `removeRoot` managed-root intent
 *   through the pinned posting consumer so folder buttons cannot drift
 *   from the intent contract; returns the catalog outcome.
 *
 * Nothing here enumerates directories, probes files, or touches SQL; the
 * owner worker owns staging/scan execution. Results stay caller-local;
 * snapshots update the shared observation for all subscribers.
 */

export interface FlaggedRootOptions {
  readonly libraryMode?: 'manual' | 'launch' | null;
  readonly verifyAddedFiles?: boolean;
}

function requireStore(): NonNullable<ReturnType<typeof getFlaggedProfileStore>> {
  const store = getFlaggedProfileStore();
  if (!store) throw new Error('Profile binding is off: open with ?libzci-profile=1');
  return store;
}

/** Stage one picked folder worker-side and create its managed root. */
export async function addFlaggedRoot(
  handle: unknown,
  options: FlaggedRootOptions = {}
): Promise<CoreCatalogOutcome> {
  const store = requireStore();
  const settings = svelteFolderToScanSettings({
    libraryMode: options.libraryMode ?? null,
    verifyAddedFiles: options.verifyAddedFiles ?? false
  });
  return store.client.addRoot(handle, settings);
}

/** Start a managed scan for one root; returns the worker plan (keep `token` to cancel). */
export async function beginFlaggedScan(rootId: number): Promise<CoreScanPlan> {
  const store = requireStore();
  const call = planScanCall({ action: 'beginScan', rootId });
  return (await executeOwnerCall(store.client as CoreOwnerClient, call)) as CoreScanPlan;
}

/** Cancel an active managed scan by its plan token. */
export async function cancelFlaggedScan(token: string): Promise<void> {
  const store = requireStore();
  const call = planScanCall({ action: 'cancelScan', token });
  await executeOwnerCall(store.client as CoreOwnerClient, call);
}

/** Remove one managed root by id; returns the catalog outcome. */
export async function removeFlaggedRoot(rootId: number): Promise<CoreCatalogOutcome> {
  const store = requireStore();
  return postRootCommand(store.client as CoreOwnerClient, { action: 'removeRoot', rootId });
}
