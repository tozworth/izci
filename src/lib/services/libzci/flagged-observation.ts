import { readable, type Readable } from 'svelte/store';
import { getFlaggedProfileStore, onFlaggedBindingChange } from './flagged-binding';
import type { CoreProfileObservation } from './profile-observation';
import { idleScanObservation } from './scan-observation';

/**
 * Svelte-readable facade over the flag-gated (`?libzci-profile=1`) profile observation.
 *
 * `flagged-binding.ts` made the live binding readable as a snapshot
 * (`getFlaggedProfileStore()`), but components subscribe to Svelte stores —
 * they cannot poll a getter and stay in sync across the async `main.ts`
 * publication (direct binding or elected owner/follower), binding swaps, and
 * `pagehide` teardown. This module owns the single subscription bridge:
 *
 * - before publication, or when the flag is off, subscribers see the idle
 *   observation (`queue`/`catalog` null, `access` `''`, idle scan);
 * - after `main.ts` publishes, subscribers follow the live store's unified
 *   `observation` (queue + catalog facades, access string, scan observation)
 *   for either binding shape without coupling to election details;
 * - swaps re-subscribe to the new store (old-store updates stop flowing);
 * - `closeFlaggedBinding` resets subscribers to idle.
 *
 * Nothing here reads `location.search`, opens workers, channels, locks,
 * storage, or audio nodes. Default behavior is unchanged when the flag is
 * off (idle). Inner subscriptions are owned per facade subscriber set: the
 * live store subscription starts on the first facade subscribe and stops on
 * the last unsubscribe, so idle shells hold no worker observation.
 */

export function idleFlaggedObservation(): CoreProfileObservation {
  return { queue: null, catalog: null, access: '', scan: idleScanObservation() };
}

/** True when a flag-gated binding is currently published (either shape). */
export function isFlaggedProfileLive(): boolean {
  return getFlaggedProfileStore() !== null;
}

/**
 * Live profile observation for components adopting the core profile.
 * Subscribe once instead of tracking the binding plus four store sources.
 */
export const flaggedProfileObservation: Readable<CoreProfileObservation> = readable<CoreProfileObservation>(
  idleFlaggedObservation(),
  (set) => {
    let innerUnsubscribe: (() => void) | null = null;
    const attach = (): void => {
      if (innerUnsubscribe) {
        innerUnsubscribe();
        innerUnsubscribe = null;
      }
      const store = getFlaggedProfileStore();
      if (!store) {
        set(idleFlaggedObservation());
        return;
      }
      innerUnsubscribe = store.observation.subscribe(set);
    };
    attach();
    const detachBinding = onFlaggedBindingChange(() => attach());
    return () => {
      detachBinding();
      if (innerUnsubscribe) {
        innerUnsubscribe();
        innerUnsubscribe = null;
      }
    };
  }
);
