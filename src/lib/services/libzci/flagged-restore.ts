import { get, readable, type Readable } from 'svelte/store';
import { getFlaggedProfileStore, onFlaggedBindingChange } from './flagged-binding';
import { runRestoreFlow, type RestorePlan } from './restore-flow';

/**
 * Flag-gated cold-start restore for the A2 Svelte adoption.
 *
 * The pure `runRestoreFlow` composer (restore the current queue load through
 * the owner client, then plan what to do with it) had no live caller in any
 * Svelte realm: the first shell-side `restore` round-trip against a real
 * worker-owned profile. This module owns the single subscription bridge, in
 * the shape of `flagged-observation.ts`:
 *
 * - with no binding (flag off), subscribers see `idle`;
 * - on every publication — initial boot and later swaps/handoffs alike — it
 *   runs one restore against the live store (owner-direct or
 *   election-forwarded; `restore` is a forwardable channel) and publishes
 *   the resulting plan (`ready`) or the failure (`error`);
 * - overlapping runs cannot interleave: a binding swap mid-flight orphans
 *   the previous run, and only the latest run publishes;
 * - `closeFlaggedBinding` resets subscribers to idle; unsubscribing stops
 *   future publications (an in-flight worker round-trip still settles
 *   harmlessly in the background).
 *
 * Nothing here starts audio, mutates the queue, or resolves handles beyond
 * the store registry. The plan is transient presentation state (a `play`
 * plan carries a live `File`, never persisted).
 */

export type FlaggedRestoreState =
  | { status: 'idle' }
  | { status: 'restoring' }
  | { status: 'ready'; plan: RestorePlan }
  | { status: 'error'; message: string };

export function idleFlaggedRestore(): FlaggedRestoreState {
  return { status: 'idle' };
}

let relaunchActiveRestore: (() => void) | null = null;

/**
 * Re-run the restore against the current binding (no-op while off or
 * unobserved). Used after actions that change profile state without
 * republishing the binding — e.g. an ingest, whose worker snapshot updates
 * facades but issues no new publication.
 */
export function refreshFlaggedRestore(): void {
  relaunchActiveRestore?.();
}

/** Latest cold-start restore plan for components adopting the core profile. */
export const flaggedRestore: Readable<FlaggedRestoreState> = readable<FlaggedRestoreState>(
  idleFlaggedRestore(),
  (set) => {
    let run = 0;
    let stopped = false;
    const launch = (): void => {
      const store = getFlaggedProfileStore();
      if (stopped) return;
      if (!store) {
        set(idleFlaggedRestore());
        return;
      }
      const current = ++run;
      set({ status: 'restoring' });
      const access = get(store.access);
      void runRestoreFlow(store.client, store.registry, access).then(
        (plan) => {
          if (stopped || current !== run) return;
          set({ status: 'ready', plan });
        },
        (error) => {
          if (stopped || current !== run) return;
          set({ status: 'error', message: error instanceof Error ? error.message : String(error) });
        }
      );
    };
    launch();
    const detachBinding = onFlaggedBindingChange(() => launch());
    relaunchActiveRestore = launch;
    return () => {
      stopped = true;
      if (relaunchActiveRestore === launch) relaunchActiveRestore = null;
      detachBinding();
    };
  }
);
