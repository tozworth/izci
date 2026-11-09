import {
  createElectionState,
  enqueueElectionRequest,
  handleElectionMessage,
  publishElectionObservation,
  pendingSnapshotEffects,
  tickElection,
  type ElectionEffect,
  type ElectionState
} from './election-client';
import type { ElectionMessage } from './owner-election';
import { channelNameForProfile, lockNameForProfile, validateProfileName } from './profile-names';

/**
 * Single-owner lock/channel wiring for the A2 Svelte adoption.
 *
 * The pure `election-client` state machine pins the protocol; the crude
 * `BrowserRuntime` shows how it meets the browser: one Web Lock
 * (`lockNameForProfile`) encloses the profile owner, one BroadcastChannel
 * (`channelNameForProfile`) carries `hello`/`owner`/`snapshot`/`ack`/`error`/
 * `request`/`result` traffic, and a 1 s tick drives liveness (see
 * `ELECTION_TICK_MS`). Documents that hold the lock own the
 * `profile-owner.worker.ts`; attached documents follow via snapshots.
 *
 * This module owns only the glue, with every browser effect injected so it
 * stays unit-testable without locks, channels, workers, or storage:
 *
 * - `createChannel(name)` opens the broadcast transport;
 * - `locks.request(name, {ifAvailable:true}, callback)` acquires the owner
 *   lock (falsy lock callback argument means “stay client”);
 * - `execute(action, args)` runs owner-side commands synchronously;
 * - `onObservation`/`onError`/`onConnected`/`onResult` surface effects.
 *
 * Timers stay on the caller: call `tick()` every second. Nothing here opens
 * workers, OPFS/SQLite, or the audio graph.
 */

export interface OwnerChannelTransport {
  postMessage(message: unknown): void;
  set onmessage(handler: ((message: unknown) => void) | null);
  close(): void;
}

export interface OwnerChannelLocks {
  request(
    name: string,
    options: { ifAvailable: boolean },
    callback: (lock: unknown) => Promise<void>
  ): Promise<void>;
}

export interface OwnerChannelOptions {
  profile: string;
  selfId?: string;
  randomId?: () => string;
  createChannel: (name: string) => OwnerChannelTransport;
  locks: OwnerChannelLocks;
  execute?: (action: string, args: unknown[]) => { value?: unknown; error?: string };
  onObservation?: (observation: unknown) => void;
  onError?: (message: string) => void;
  onConnected?: () => void;
  onResult?: (id: string, outcome: { value?: unknown; error?: string }) => void;
  now?: () => number;
}

export interface OwnerChannel {
  readonly state: ElectionState;
  readonly channelName: string;
  readonly lockName: string;
  readonly closed: boolean;
  acquire(): Promise<void>;
  handleMessage(data: unknown): void;
  tick(): void;
  publish(observation: unknown): void;
  request(action: string, args: unknown[], revision: number, id: string): void;
  close(): void;
}

function defaultRandomId(): string {
  return crypto.randomUUID();
}

function defaultNow(): number {
  return Date.now();
}

export function createOwnerChannel(options: OwnerChannelOptions): OwnerChannel {
  validateProfileName(options.profile);
  const randomId = options.randomId ?? defaultRandomId;
  const nowFn = options.now ?? defaultNow;
  const selfId = options.selfId ?? randomId();
  if (typeof selfId !== 'string' || selfId.length === 0 || selfId.length > 128) {
    throw new Error('Invalid election self id: expected 1..128 chars');
  }
  const state = createElectionState(selfId);
  const channelName = channelNameForProfile(options.profile);
  const lockName = lockNameForProfile(options.profile);
  const channel = options.createChannel(channelName);
  let closed = false;
  let releaseLock: (() => void) | null = null;
  let acquireStarted = false;

  function applyEffects(effects: ElectionEffect[]): void {
    if (closed) return;
    for (const effect of effects) {
      if (effect.kind === 'post') {
        try {
          channel.postMessage(effect.message);
        } catch (error) {
          options.onError?.(String(error));
        }
      } else if (effect.kind === 'observe') {
        try {
          options.onObservation?.(effect.observation);
        } catch (error) {
          options.onError?.(String(error));
        }
      } else if (effect.kind === 'connected') {
        try {
          options.onConnected?.();
        } catch (error) {
          options.onError?.(String(error));
        }
      } else {
        options.onError?.(effect.message);
      }
    }
  }

  function handleOptions(now: number) {
    return {
      now,
      execute: options.execute,
      onLocalResult: options.onResult
    };
  }

  channel.onmessage = (data: unknown) => {
    if (closed) return;
    applyEffects(handleElectionMessage(state, data as ElectionMessage, handleOptions(nowFn())));
  };

  return {
    state,
    channelName,
    lockName,
    get closed() {
      return closed;
    },
    async acquire(): Promise<void> {
      if (closed || acquireStarted) return;
      acquireStarted = true;
      // Resolve when the ownership decision is made (owner announce or
      // client hello), not when the held lock releases on close. The outer
      // lock request stays pending in the background while owned.
      await new Promise<void>((resolveDecision) => {
        void options.locks
          .request(lockName, { ifAvailable: true }, async (lock) => {
            if (closed) {
              resolveDecision();
              return;
            }
            if (!lock) {
              // Another document owns the profile; stay client and say hello.
              try {
                channel.postMessage({ type: 'hello', from: state.selfId });
              } catch (error) {
                options.onError?.(String(error));
              }
              resolveDecision();
              return;
            }
            state.isOwner = true;
            state.term = randomId();
            try {
              channel.postMessage({ type: 'owner', term: state.term });
            } catch (error) {
              options.onError?.(String(error));
            }
            resolveDecision();
            // Hold the lock until close (mirrors the crude `release` gate).
            await new Promise<void>((resolveHold) => {
              releaseLock = resolveHold;
            });
          })
          .catch((error) => {
            options.onError?.(String(error));
            resolveDecision();
          });
      });
    },
    handleMessage(data: unknown): void {
      if (closed) return;
      applyEffects(handleElectionMessage(state, data as ElectionMessage, handleOptions(nowFn())));
    },
    tick(): void {
      if (closed) return;
      applyEffects(tickElection(state, nowFn()));
    },
    publish(observation: unknown): void {
      if (closed || !state.isOwner) return;
      publishElectionObservation(state, observation);
      applyEffects(pendingSnapshotEffects(state));
    },
    request(action: string, args: unknown[], revision: number, id: string): void {
      if (closed) return;
      const message = enqueueElectionRequest(state, action, args, revision, id, nowFn());
      try {
        channel.postMessage(message);
      } catch (error) {
        options.onError?.(String(error));
      }
    },
    close(): void {
      if (closed) return;
      closed = true;
      try {
        channel.close();
      } catch {
        // Best effort.
      }
      try {
        releaseLock?.();
      } catch {
        // Best effort.
      }
      releaseLock = null;
      channel.onmessage = null;
    }
  };
}
