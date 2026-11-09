import { createCoreProfileStore, type CoreProfileStore } from './profile-store';
import type { OwnerIncomingMessage, OwnerOutgoingMessage } from './owner-client';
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
 * Every `?libzci-profile=1` document currently spawns its own
 * `profile-owner.worker.ts`, so two documents on the same profile would
 * split-brain OPFS/SQLite. The crude avoids this with one Web Lock per
 * profile and a BroadcastChannel for followers. This module composes the
 * existing seams behind injectable factories so the single-owner invariant
 * is unit-testable without browsers, workers, or storage:
 *
 * - `owner-channel.ts` decides ownership (`lockNameForProfile`,
 *   `channelNameForProfile`);
 * - only the owner spawns the worker (`spawnWorker`); clients get no worker
 *   (request forwarding lands next — client commands fail fast for now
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
  const channel = createOwnerChannel({
    profile: options.profile,
    selfId: options.selfId,
    randomId: options.randomId,
    createChannel: options.createChannel,
    locks: options.locks,
    onError: options.onError ? (message) => options.onError?.(new Error(message)) : undefined,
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
