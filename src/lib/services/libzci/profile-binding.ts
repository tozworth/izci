import { createCoreProfileStore, type CoreProfileStore } from './profile-store';
import { spawnProfileOwnerWorker, type ProfileOwnerHandle } from './profile-owner';
import type { OwnerIncomingMessage } from './owner-client';

/**
 * First Svelte construction site for the live profile owner (profile-only).
 *
 * Composes the shared `CoreProfileStore` (facades + registry + owner client
 * + unified observation) with the live `profile-owner.worker.ts` behind one
 * helper so components have exactly one binding to adopt. The worker owns
 * OPFS/SQLite `WebProfile`, capabilities, and snapshots; documents render
 * from the store observation and resolve live `File`s through the registry.
 *
 * Disabled by default behind `?libzci-profile=1` so the worker chunk is
 * emitted (static import chain) without cutting over persistence yet. Old
 * queue/library IDBs remain the truth until the cutover slice flips the
 * default. Nothing here touches audio nodes or the transport.
 */

export const PROFILE_BINDING_QUERY_FLAG = 'libzci-profile';

/** True when the URL query enables the live profile binding (`?libzci-profile=1`). */
export function isProfileBindingEnabled(search: string = typeof location !== 'undefined' ? location.search : ''): boolean {
  try {
    return new URLSearchParams(search).get(PROFILE_BINDING_QUERY_FLAG) === '1';
  } catch {
    return false;
  }
}

export interface ProfileBindingOptions {
  onReady?: () => void;
  onFailure?: (error: Error) => void;
  onError?: (error: Error) => void;
}

export interface ProfileBinding {
  readonly handle: ProfileOwnerHandle;
  readonly store: CoreProfileStore;
  close(reason?: string): void;
}

/**
 * Spawn the owner worker and bind it to a fresh profile store. The binding
 * owns worker teardown: `close` notifies the worker and rejects outstanding
 * owner requests.
 */
export function createProfileBinding(name: string, options: ProfileBindingOptions = {}): ProfileBinding {
  const handle = spawnProfileOwnerWorker(name);
  const store = createCoreProfileStore({
    post: (message) => handle.worker.postMessage(message),
    onError: options.onError
  });
  handle.worker.onmessage = (event: MessageEvent) => {
    const message = event.data as OwnerIncomingMessage | { type: string; error?: unknown };
    if (!message || typeof (message as { type?: unknown }).type !== 'string') return;
    if (message.type === 'profile-ready') {
      options.onReady?.();
      return;
    }
    if (message.type === 'profile-failed') {
      options.onFailure?.(new Error(String((message as { error?: unknown }).error ?? 'Profile failed')));
      return;
    }
    store.client.handleMessage(message as OwnerIncomingMessage);
  };
  handle.worker.onerror = (event) => {
    options.onError?.(new Error((event as ErrorEvent).message || 'Profile owner worker failed'));
  };
  return {
    handle,
    store,
    close(reason = 'libzci profile binding closed'): void {
      try {
        store.client.close(reason);
      } finally {
        handle.worker.terminate();
      }
    }
  };
}
