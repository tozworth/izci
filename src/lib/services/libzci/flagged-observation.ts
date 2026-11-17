import { readable, type Readable } from 'svelte/store';
import { getFlaggedProfileStore, isFlaggedOwner, onFlaggedBindingChange } from './flagged-binding';
import type { CoreCatalogPage } from './catalog-snapshot';
import type { CoreCatalogQuery } from './catalog-query';
import type { CoreProfileObservation } from './profile-observation';
import { idleScanObservation } from './scan-observation';
import type { CoreManagedRoot } from './scan-roots';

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
 * - `closeFlaggedBinding` resets subscribers to idle;
 * - `flaggedBindingRole` tracks off/owner/follower for role chrome, and
 *   `queryFlaggedRoots` reads managed roots through the live binding
 *   (owner-direct or election-forwarded) for forwarding proofs.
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

/** Reactive document role for the flag-gated binding: off, sole/direct owner, or election follower. */
export type FlaggedBindingRole = 'off' | 'owner' | 'follower';

function roleOfFlaggedBinding(): FlaggedBindingRole {
  if (!getFlaggedProfileStore()) return 'off';
  return isFlaggedOwner() ? 'owner' : 'follower';
}

/**
 * Live document role for components adopting the core profile. Follows
 * publication, swaps, and teardown through the binding notifications, so
 * late-publishing bindings (async election) still flip the UI.
 */
export const flaggedBindingRole: Readable<FlaggedBindingRole> = readable<FlaggedBindingRole>(
  roleOfFlaggedBinding(),
  (set) => {
    set(roleOfFlaggedBinding());
    return onFlaggedBindingChange(() => set(roleOfFlaggedBinding()));
  }
);

/**
 * Read the managed scan roots through the live binding — direct to the
 * worker as owner, forwarded through the election channel as follower.
 * Rejects while the flag is off; worker/forwarding failures reject with the
 * underlying detail. Read-only; the returned rows stay caller-local.
 */
export function queryFlaggedRoots(): Promise<CoreManagedRoot[]> {
  const store = getFlaggedProfileStore();
  if (!store) return Promise.reject(new Error('Profile binding is off: open with ?libzci-profile=1'));
  return store.client.queryRoots();
}

/**
 * Read one catalog page through the live binding — direct to the worker as
 * owner, forwarded through the election channel as follower. Feeds the
 * store catalog facade as a side effect (components keep rendering from
 * `flaggedProfileObservation`). Rejects while the flag is off; worker/
 * forwarding failures reject with the underlying detail. Read-only.
 */
export function queryFlaggedCatalog(query: CoreCatalogQuery): Promise<CoreCatalogPage> {
  const store = getFlaggedProfileStore();
  if (!store) return Promise.reject(new Error('Profile binding is off: open with ?libzci-profile=1'));
  return store.client.queryCatalog(query);
}

/**
 * Read one bounded library collection across pages through the live
 * binding — direct to the worker as owner, forwarded through the election
 * channel as follower. Single facade push for the merged page; rejects
 * while the flag is off. Read-only; feeds the main-realm library refresh
 * so collections past one 500-row page still reach the panels.
 */
export function queryFlaggedCatalogAll(query: CoreCatalogQuery, revision: number): Promise<CoreCatalogPage> {
  const store = getFlaggedProfileStore();
  if (!store) return Promise.reject(new Error('Profile binding is off: open with ?libzci-profile=1'));
  return store.client.queryCatalogAll(query, revision);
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
