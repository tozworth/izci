import type { CoreProfileStore } from './profile-store';
import type { ElectedBinding } from './elected-binding';
import type { ProfileBinding } from './profile-binding';
import type { ProfileOwnerHandle } from './profile-owner';

/**
 * Readable singleton for the flag-gated (`?libzci-profile=1`) profile binding.
 *
 * `main.ts` spawns either the direct binding or the elected owner/follower
 * binding, but kept the result in a module-local variable that nothing could
 * read — the binding was write-only. Future shell cutover (facade stores,
 * document-loop wiring, level/settings posting) needs one readable entry
 * point that works for both binding shapes without coupling callers to the
 * election details.
 *
 * This module owns that singleton without opening workers, channels, locks,
 * storage, or audio:
 *
 * - `setFlaggedBinding` / `getFlaggedBinding` publish the live binding
 *   created by `main.ts` (tests inject direct/elected doubles);
 * - `getFlaggedProfileStore` returns the unified `CoreProfileStore`
 *   (facades + registry + owner client + observation) or `null` when the
 *   flag is off;
 * - `isFlaggedOwner` normalizes ownership (`ProfileBinding` is always the
 *   direct owner; `ElectedBinding` carries `isOwner`);
 * - `closeFlaggedBinding` closes and clears the singleton (idempotent).
 *
 * Nothing here reads `location.search`, spawns workers, or touches audio
 * nodes. Default behavior is unchanged when the flag is off (`null`).
 */

export type FlaggedBinding = ElectedBinding | ProfileBinding;

let current: FlaggedBinding | null = null;

/** True for the elected shape (carries `isOwner` + nullable `worker`). */
function isElectedBinding(binding: FlaggedBinding): binding is ElectedBinding {
  return 'isOwner' in binding && 'channel' in binding;
}

/** Publish the live flag-gated binding (or clear it with `null`). */
export function setFlaggedBinding(binding: FlaggedBinding | null): void {
  current = binding;
}

/** Read the live flag-gated binding, or `null` when the flag is off. */
export function getFlaggedBinding(): FlaggedBinding | null {
  return current;
}

/** Read the unified profile store, or `null` when the flag is off. */
export function getFlaggedProfileStore(): CoreProfileStore | null {
  return current?.store ?? null;
}

/** True when a binding is live and owns the profile worker. */
export function isFlaggedOwner(): boolean {
  if (!current) return false;
  if (isElectedBinding(current)) return current.isOwner;
  return true;
}

/** Worker handle when one exists (direct owner or elected owner; `null` for followers/off). */
export function getFlaggedWorkerHandle(): ProfileOwnerHandle | null {
  if (!current) return null;
  if (isElectedBinding(current)) return current.worker;
  return current.handle;
}

/** Close and clear the live binding. Safe to call when no binding is live. */
export function closeFlaggedBinding(reason?: string): void {
  const binding = current;
  current = null;
  if (!binding) return;
  try {
    binding.close(reason);
  } catch {
    // Best effort: clearing the singleton already releases future readers.
  }
}
