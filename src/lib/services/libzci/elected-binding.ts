import { createCoreProfileStore, type CoreProfileStore } from './profile-store';
import { executeForwardedRequest } from './forwarded-execution';
import { ForwardedSender, electionRevisionForCoreRequest } from './forwarded-sending';
import { fromRelayObservation, toRelayObservation } from './snapshot-relay';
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
 *   `channelNameForProfile`), intercepts `profile:*` follower requests on
 *   the owner for async worker execution, routes election results to
 *   followers, and carries sequenced owner snapshots to attached followers
 *   (one in flight per client, hello/ack/tick driven);
 * - only the owner spawns the worker (`spawnWorker`); followers forward
 *   through `ForwardedSender` + `forwarded-request.ts` with preserved core
 *   `request` ids, awaiting election results back into the follower store;
 * - the owner relays every worker snapshot over the channel
 *   (`snapshot-relay.ts` payload); followers validate and apply it to their
 *   facades, so attached documents mirror queue/access/scan without spawning;
 * - both sides get a unified `CoreProfileStore` (facades + registry + owner
 *   client + unified observation); owner posts go to the worker, follower
 *   posts go over the channel.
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
 * only when elected owner, and bind the store to the worker (owner) or the
 * election forwarder (follower). Resolves after the ownership decision.
 */
export async function createElectedProfileBinding(options: ElectedBindingOptions): Promise<ElectedBinding> {
  // Filled after the store exists; the channel interceptor only runs on the
  // owner, which always has a worker-backed store by the time requests arrive.
  let ownerClient: CoreOwnerClient | null = null;
  // Follower store client, filled after the follower store exists; the
  // observation relay only runs once snapshots can land somewhere.
  let followerClient: CoreOwnerClient | null = null;
  // Follower sending path: election results route back through the sender.
  let followerSender: ForwardedSender | null = null;
  const channel = createOwnerChannel({
    profile: options.profile,
    selfId: options.selfId,
    randomId: options.randomId,
    createChannel: options.createChannel,
    locks: options.locks,
    onError: options.onError ? (message) => options.onError?.(new Error(message)) : undefined,
    onResult: (id, outcome) => {
      followerSender?.handleResult(id, outcome);
    },
    onObservation: (observation: unknown) => {
      const message = fromRelayObservation(observation);
      if (message) followerClient?.handleMessage(message);
    },
    executeForwarded: async (action, args) => {
      if (!ownerClient) return { error: 'Profile owner is not ready' };
      return executeForwardedRequest({ forward: (message) => ownerClient!.forward(message) }, action, args);
    },
    now: options.now
  });
  await channel.acquire();
  const isOwner = channel.state.isOwner;
  if (!isOwner) {
    const sender = new ForwardedSender({
      request: (action, args, revision, id) => channel.request(action, args, revision, id)
    });
    followerSender = sender;
    const store = createCoreProfileStore({
      post: (message: OwnerOutgoingMessage) => {
        const coreRequest = (message as { request?: unknown }).request;
        const revision = electionRevisionForCoreRequest(coreRequest, 0);
        void sender
          .forward(message, revision)
          .then(
            (outcome) => {
              followerClient?.handleMessage({
                type: 'result',
                request: coreRequest as string,
                ...(outcome.error !== undefined ? { error: outcome.error } : { value: outcome.value })
              });
            },
            (error) => {
              followerClient?.handleMessage({
                type: 'result',
                request: coreRequest as string,
                error: String((error as { message?: unknown })?.message ?? error)
              });
            }
          )
          .catch(() => undefined);
      },
      onError: options.onError
    });
    followerClient = store.client;
    return {
      store,
      worker: null,
      channel,
      isOwner: false,
      close(reason = 'libzci elected binding closed'): void {
        try {
          sender.close(reason);
        } finally {
          try {
            store.client.close(reason);
          } finally {
            channel.close();
          }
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
    const incoming = message as OwnerIncomingMessage;
    store.client.handleMessage(incoming);
    if (incoming.type === 'snapshot') {
      // No-op while solo (no registered clients); attached followers mirror
      // queue/access/scan without spawning their own worker.
      channel.publish(
        toRelayObservation({ profile: incoming.profile, access: incoming.access, scan: incoming.scan })
      );
    }
    return;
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
