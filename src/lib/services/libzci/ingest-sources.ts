import { get } from 'svelte/store';
import { getFlaggedProfileStore } from './flagged-binding';
import { flaggedRestore, refreshFlaggedRestore } from './flagged-restore';
import type { CoreProfileOutcome } from './owner-client';
import type { CoreProfileStore } from './profile-store';
import type { CoreSourceRegistry } from './source-registry';
import type { RestorePlan } from './restore-flow';

/**
 * Shell-side ingest-to-restore bridge for the A2 Svelte adoption.
 *
 * The owner worker files ingested sources under deterministic keys derived
 * from the ingest request (see `profile-owner.worker.ts`: ephemeral
 * `${request}/${index}`, handle batches under staged capability keys) — but
 * the document registry that `resolveQueuePlayback` reads stayed empty
 * outside tests, so every shell restore ended at `access-required` no matter
 * what was ingested. This module closes that loop without owning channels,
 * workers, or timers:
 *
 * - `ingestSourceKey` mirrors the worker key derivation for one file;
 * - `registerIngestedSources` files a batch under its worker keys;
 * - `ingestAndPlanRestore` ingests through the live binding (owner-direct or
 *   election-forwarded), registers the batch, waits for granted access
 *   (bounded — the worker grants after a successful ingest, but a slow
 *   snapshot round-trip must not stall the action), refreshes the shared
 *   restore store, and returns the settled outcome plus plan.
 *
 * Plain batches stay `ephemeral` (resolvable only in this document lifetime);
 * handle batches are the future restorable path. Nothing here persists blobs.
 */

export interface FlaggedIngestResult {
  readonly outcome: CoreProfileOutcome;
  readonly plan: RestorePlan;
  /** Worker-assigned request id; batch keys are `${request}/${index}` for sharing. */
  readonly request: string;
}

/** Worker-assigned source key for one ingested file. Must match the worker derivation. */
export function ingestSourceKey(request: string, index: number): string {
  return `${request}/${index}`;
}

/** File an ingested batch under its worker-assigned keys for later restores. */
export function registerIngestedSources(
  registry: CoreSourceRegistry,
  request: string,
  files: File[]
): void {
  files.forEach((file, index) => registry.register(ingestSourceKey(request, index), file));
}

async function waitForGrantedAccess(store: CoreProfileStore, timeoutMs: number): Promise<void> {
  if (get(store.access) === 'granted') return;
  await new Promise<void>((resolve) => {
    let unsubscribe: () => void = () => undefined;
    const timer = setTimeout(() => {
      unsubscribe();
      resolve();
    }, timeoutMs);
    unsubscribe = store.access.subscribe((access) => {
      if (access !== 'granted') return;
      clearTimeout(timer);
      unsubscribe();
      resolve();
    });
  });
}

function awaitSettledRestorePlan(timeoutMs: number): Promise<RestorePlan> {
  return new Promise<RestorePlan>((resolve, reject) => {
    let seenRestoring = false;
    let unsubscribe: () => void = () => undefined;
    const timer = setTimeout(() => {
      unsubscribe();
      reject(new Error('Restore did not settle in time'));
    }, timeoutMs);
    const done = (finish: () => void): void => {
      clearTimeout(timer);
      unsubscribe();
      finish();
    };
    unsubscribe = flaggedRestore.subscribe((state) => {
      if (state.status === 'restoring') {
        seenRestoring = true;
        return;
      }
      if (!seenRestoring) return;
      if (state.status === 'ready') done(() => resolve(state.plan));
      else if (state.status === 'error') done(() => reject(new Error(state.message)));
      else done(() => reject(new Error('Restore went idle before settling')));
    });
  });
}

/**
 * Ingest files into the live profile and plan the restore (experiment
 * action). Rejects while the flag is off, on worker/forwarding failures, or
 * when the refreshed plan does not settle in time. Callers render the outcome
 * plus plan; the shared restore store updates alongside for observers.
 */
export async function ingestAndPlanRestore(
  files: File[],
  options: { timeoutMs?: number } = {}
): Promise<FlaggedIngestResult> {
  const store = getFlaggedProfileStore();
  if (!store) throw new Error('Profile binding is off: open with ?libzci-profile=1');
  const timeoutMs = options.timeoutMs ?? 10_000;
  const { outcome, request } = await store.client.ingest(files, [], true);
  registerIngestedSources(store.registry, request, files);
  await waitForGrantedAccess(store, timeoutMs);
  refreshFlaggedRestore();
  const plan = await awaitSettledRestorePlan(timeoutMs);
  return { outcome, plan, request };
}
