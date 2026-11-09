import { createCoreProfileStore, type CoreProfileStore } from './profile-store';
import { executeForwardedRequest } from './forwarded-execution';
import type { CoreOwnerClient, OwnerIncomingMessage, OwnerOutgoingMessage } from './owner-client';
import type { ProfileOwnerHandle } from './profile-owner';
import {
  createOwnerChannel,
  type OwnerChannel,
  type OwnerChannelLocks,
  type OwnerChannelTransport
} from './owner-channel';

/**
 * Elected profile binding for the A2 Svelte adoption.
 *
 * Every `?libzci-profile=1` document previously spawned its own
 * `profile-owner.worker.ts`, so two documents on one profile would
 * split-brain OPFS/SQLite. The crude avoids this with one Web Lock per
 * profile and a BroadcastChannel for followers. This module composes the
 * existing seams behind injectable factories so the single-owner invariant
 * is unit-testable without browsers, workers, or storage:
 *
 * - `owner-channel.ts` decides ownership (`lockNameForProfile`,
 *   `channelNameForProfile`) and intercepts forwarded `profile:*` follower
 *   requests on the owner for async worker execution;
 * - only the owner spawns the worker (`spawnWorker`); clients get no worker
 *   (follower sending lands next — client commands fail fast for now
 *   instead of splitting brain);
 * - both sides get a unified `CoreProfileStore` (facades + registry + owner
 *   client + unified observation); owner posts go to the worker, client
 *   posts throw until forwarding lands.
 *
 * Nothing here opens real channels, locks, workers, or audio. Switching
 * `main.ts`/`profile-binding.ts` to this composer stays a future cutover
 * slice; existing binding behavior is unchanged.
 */

export interface ElectedBindingOptions {
  readonly profile: string;
  readonly selfId?: string;
  readonly randomId?: () => string;
  readonly createChannel: (name: string) => OwnerChannelTransport;
  readonly locks: OwnerChannelLocks;
  readonly spawnWorker: (name: string) => ProfileOwnerHandle;
  readonly onReady?: () => void;
  readonly onFailure?: (error: Error) => void;
  readonly onError?: (error: Error) => void;
  readonly now?: () => number;
}

export interface ElectedBinding {
  readonly store: CoreProfileStore;
  readonly worker: ProfileOwnerHandle | null;
  readonly channel: OwnerChannel;
  readonly isOwner: boolean;
  close(reason?: string): void;
}

/**
 * Create the elected binding: acquire the profile lock, spawn the worker
 * only when elected owner, and bind the store to the worker (owner) with
 * fail-fast client commands. Resolves after the ownership decision.
 */
export async function createElectedProfileBinding(options: ElectedBindingOptions): Promise<ElectedBinding> {
  // Filled after the store exists; the channel interceptor only runs on the
  // owner, which always has a worker-backed store by the time requests arrive.
  let ownerClient: CoreOwnerClient | null = null;
  const channel = createOwnerChannel({
    profile: options.profile,
    selfId: options.selfId,
    randomId: options.randomId,
    createChannel: options.createChannel,
    locks: options.locks,
    onError: options.onError ? (message) => options.onError?.(new Error(message)) : undefined,
    executeForwarded: async (action, args) => {
      if (!ownerClient) return { error: 'Profile owner is not ready' };
      return executeForwardedRequest({ forward: (message) => ownerClient!.forward(message) }, action, args);
    },
    now: options.now
  });
  await channel.acquire();
  const isOwner = channel.state.isOwner;
  if (!isOwner) {
    const store = createCoreProfileStore({
      post: () => {
        throw new Error('Profile is owned by another document; request forwarding lands next');
      },
      onError: options.onError
    });
    return {
      store,
      worker: null,
      channel,
      isOwner: false,
      close(reason = 'libzci elected binding closed'): void {
        try {
          store.client.close(reason);
        } finally {
          channel.close();
        }
      }
    };
  }

  const handle = options.spawnWorker(options.profile);
  const store = createCoreProfileStore({
    post: (message: OwnerOutgoingMessage) => handle.worker.postMessage(message),
    onError: options.onError
  });
  ownerClient = store.client;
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
    store,
    worker: handle,
    channel,
    isOwner: true,
    close(reason = 'libzci elected binding closed'): void {
      try {
        store.client.close(reason);
      } finally {
        try {
          handle.worker.terminate();
        } finally {
          channel.close();
        }
      }
    }
  };
}
