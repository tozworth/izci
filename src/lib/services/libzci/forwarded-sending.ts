import { buildForwardedRequest } from './forwarded-request';
import type { OwnerOutgoingMessage } from './owner-client';

/**
 * Follower sending path over the election channel.
 *
 * Followers own no worker; they forward validated `OwnerOutgoingMessage`s to
 * the elected owner as election `request(action, args)` and await the
 * election `result`. The forwarded body preserves the follower's core
 * `request` id (see `forwarded-request.ts`); the election envelope uses a
 * fresh id per send for channel dedup. Election revisions carry the profile
 * revision for receipt-age checks.
 *
 * This module pins only the send/await multiplexing with an injected
 * transport so it stays unit-testable without channels, workers, or storage:
 *
 * - `forward(message, revision)` validates via `buildForwardedRequest`,
 *   registers the election id, and posts through the transport;
 * - `handleResult(electionId, outcome)` resolves the matching send
 *   (`false` for unknown/duplicate deliveries);
 * - throwing transports leave no orphaned entry (post runs before the
 *   callee can observe, and failures clean up synchronously).
 *
 * Result validation stays follower-side (`CoreOwnerClient` continuations).
 * Channel interception on the owner stays in `owner-channel.ts`; store
 * binding stays caller-side. Nothing here opens channels, workers, or
 * storage.
 */

export interface ForwardedSendingTransport {
  request(action: string, args: unknown[], revision: number, id: string): void;
}

export type ForwardedElectionOutcome = { value?: unknown; error?: string };

function defaultRandomId(): string {
  return crypto.randomUUID();
}

/**
 * Election revision for a follower core request id: the numeric `revision:`
 * prefix when present, else the fallback (0 before the first snapshot).
 * Non-numeric prefixes fall back rather than blocking forwarding; core
 * receipt-age checks still apply worker-side.
 */
export function electionRevisionForCoreRequest(request: unknown, fallback = 0): number {
  if (!Number.isSafeInteger(fallback) || fallback < 0) {
    throw new Error(`Invalid forwarded fallback revision: ${String(fallback)}`);
  }
  if (typeof request !== 'string' || request.length === 0) {
    throw new Error('Invalid forwarded core request: expected non-empty string');
  }
  const separator = request.indexOf(':');
  if (separator < 0) return fallback;
  const base = Number(request.slice(0, separator));
  if (!Number.isSafeInteger(base) || base < 0) return fallback;
  return base;
}

export class ForwardedSender {
  private readonly pending = new Map<
    string,
    { resolve: (outcome: ForwardedElectionOutcome) => void; reject: (error: Error) => void; coreRequest: string }
  >();

  constructor(
    private readonly transport: ForwardedSendingTransport,
    private readonly randomId: () => string = defaultRandomId
  ) {}

  get size(): number {
    return this.pending.size;
  }

  /**
   * Forward one owner message and await the election outcome. Rejects
   * synchronously-throwing transports with no orphan; election `error`
   * outcomes resolve (not reject) so callers map them to core results.
   */
  forward(message: OwnerOutgoingMessage, revision: number): Promise<ForwardedElectionOutcome> {
    const { action, args } = buildForwardedRequest(message);
    if (!Number.isSafeInteger(revision) || revision < 0) {
      throw new Error(`Invalid forwarded revision: ${String(revision)}`);
    }
    const id = this.randomId();
    if (typeof id !== 'string' || id.length === 0 || id.length > 128 || id.includes(':') || id.includes('/')) {
      throw new Error('Invalid forwarded election id: expected 1..128 chars without : or /');
    }
    const coreRequest = (message as { request?: unknown }).request;
    return new Promise<ForwardedElectionOutcome>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, coreRequest: String(coreRequest) });
      try {
        this.transport.request(action, args, revision, id);
      } catch (error) {
        this.pending.delete(id);
        throw error;
      }
    });
  }

  /**
   * Resolve one awaited send from an election `result`. Returns true when a
   * pending send matched (duplicate/unknown deliveries return false).
   */
  handleResult(electionId: string, outcome: ForwardedElectionOutcome): boolean {
    const entry = this.pending.get(electionId);
    if (!entry) return false;
    this.pending.delete(electionId);
    entry.resolve(outcome);
    return true;
  }

  /** Reject every awaited send locally (binding teardown). */
  close(reason = 'Forwarded sender closed'): void {
    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const entry of pending) entry.reject(new Error(reason));
  }
}
