import { createElectedProfileBinding, type ElectedBinding } from './elected-binding';
import { closeFlaggedBinding, setFlaggedBinding, type FlaggedBinding } from './flagged-binding';
import type { OwnerChannelLocks, OwnerChannelTransport } from './owner-channel';
import { ELECTION_TICK_MS } from './owner-election';
import { createProfileBinding, isProfileBindingEnabled } from './profile-binding';
import { spawnProfileOwnerWorker, type ProfileOwnerHandle } from './profile-owner';

/**
 * Shared flag-gated realm bootstrap for every Svelte document (main window,
 * popups, tools): one construction site for the live profile binding so new
 * realms join the single-owner election instead of each duplicating the
 * elected/direct/fallback/teardown choreography.
 *
 * Behind `?libzci-profile=1` (explicit `search`, defaulting to the realm's
 * `location.search`):
 *
 * - documents with Web Locks + channels elect: exactly one spawns the owner
 *   worker, the rest forward through the election channel (followers never
 *   spawn, so two documents cannot split-brain OPFS/SQLite); elected bindings
 *   tick the channel every second (owner re-announces and retries snapshots,
 *   followers re-hello so the owner keeps them registered) until teardown;
 * - realms without election APIs fall back to the direct binding;
 * - a rejected election falls back to the direct binding (today's behavior);
 * - the published binding lands in the realm-local flagged singleton and is
 *   released on `pagehide`.
 *
 * Off-flag realms are untouched (no worker, channel, lock, or listener).
 * Nothing here opens audio nodes or touches stores beyond publication.
 */

export interface FlaggedRealmSetup {
  /** Query string gating the binding; defaults to the realm's `location.search` (or `''` off-realm). */
  search?: string;
  /**
   * Channel factory for election. `undefined` (default) uses a live
   * `BroadcastChannel` when the realm provides it, else no election.
   * Pass `null` to force the direct binding in tests.
   */
  createChannel?: ((name: string) => OwnerChannelTransport) | null;
  /**
   * Lock provider for election. Defaults to `navigator.locks`; falsy (or an
   * election-less realm) takes the direct binding. Tests inject doubles.
   */
  locks?: OwnerChannelLocks | null;
  /** Worker spawner for the elected-owner path; defaults to the real profile-owner spawner. */
  spawnWorker?: (name: string) => ProfileOwnerHandle;
  /** Binding failure sink; defaults to the realm console error. */
  onError?: (error: Error) => void;
  /** Teardown wiring; defaults to a once `pagehide` listener. Tests capture the handler. */
  onTeardown?: (handler: () => void) => void;
  /** Liveness tick period; defaults to the election 1 s cadence. Tests inject short or manual ticks. */
  tickMs?: number;
  /** Interval wiring; defaults to the realm timers. Tests capture the handler to drive ticks manually. */
  scheduleTick?: (handler: () => void, ms: number) => unknown;
  /** Interval release; defaults to the realm timers. */
  clearTick?: (handle: unknown) => void;
}

function defaultCreateChannel(name: string): OwnerChannelTransport {
  const channel = new BroadcastChannel(name);
  return {
    postMessage: (message: unknown) => channel.postMessage(message),
    set onmessage(handler: ((message: unknown) => void) | null) {
      channel.onmessage = handler ? (event) => handler(event.data) : null;
    },
    close: () => channel.close()
  };
}

/**
 * Boot the flag-gated profile binding for this document. Fire-and-forget:
 * the elected binding resolves asynchronously and publishes on success.
 * Safe to call in realms without workers, locks, or channels (no-op or
 * direct binding as the realm allows).
 */
export function setupFlaggedRealmBinding(setup: FlaggedRealmSetup = {}): void {
  const search = setup.search ?? (typeof location !== 'undefined' ? location.search : '');
  if (!isProfileBindingEnabled(search)) return;
  const spawnWorker = setup.spawnWorker ?? spawnProfileOwnerWorker;
  const onError =
    setup.onError ?? ((error: Error) => console.error('libzci profile binding failed.', error));
  const createChannel =
    setup.createChannel !== undefined
      ? setup.createChannel
      : typeof BroadcastChannel !== 'undefined'
        ? defaultCreateChannel
        : null;
  const locks =
    setup.locks !== undefined
      ? setup.locks
      : typeof navigator !== 'undefined'
        ? (navigator as Navigator & { locks?: OwnerChannelLocks }).locks ?? null
        : null;
  const tickMs = setup.tickMs ?? ELECTION_TICK_MS;
  const scheduleTick =
    setup.scheduleTick ?? ((handler: () => void, ms: number) => setInterval(handler, ms));
  const clearTick = setup.clearTick ?? ((handle: unknown) => clearInterval(handle as never));
  let stopTick: (() => void) | null = null;
  const publishBinding = (binding: FlaggedBinding): void => {
    setFlaggedBinding(binding);
    // Direct bindings hold no channel; elected owners and followers share the
    // liveness tick (announce/hello, snapshot retry, owner-loss detection).
    if (!('channel' in binding)) return;
    stopTick?.();
    const elected = binding as ElectedBinding;
    const handle = scheduleTick(() => elected.channel.tick(), tickMs);
    stopTick = () => {
      try {
        clearTick(handle);
      } catch {
        // Best effort: closing below still releases the channel.
      }
    };
  };
  if (locks && createChannel) {
    void createElectedProfileBinding({
      profile: 'default',
      createChannel,
      locks,
      spawnWorker,
      onError
    })
      .then((binding) => {
        publishBinding(binding);
      })
      .catch((error) => {
        console.error('libzci elected binding failed; falling back to direct binding.', error);
        try {
          publishBinding(createProfileBinding('default'));
        } catch (fallbackError) {
          console.error('libzci profile binding failed.', fallbackError);
        }
      });
  } else {
    try {
      publishBinding(createProfileBinding('default'));
    } catch (error) {
      onError(error instanceof Error ? error : new Error(String(error)));
    }
  }
  const onTeardown =
    setup.onTeardown ?? ((handler: () => void) => addEventListener('pagehide', handler, { once: true }));
  onTeardown(() => {
    try {
      stopTick?.();
    } finally {
      stopTick = null;
      try {
        closeFlaggedBinding();
      } catch {
        // Best effort: terminating below still releases local requests.
      }
    }
  });
}
