import { OWNER_MAX_IN_FLIGHT } from './owner-client';

/**
 * Single-owner election boundary for the future Svelte profile binding.
 *
 * One browser profile owns one `WebProfile` (OPFS/SQLite). The owner holds
 * the Web Lock (`lockNameForProfile`) and announces itself on the
 * BroadcastChannel (`channelNameForProfile`); attached documents send bounded
 * idempotent requests and acknowledge snapshots. This module pins the wire
 * protocol, budgets, and timeouts shared by the future lock/channel wiring
 * so both sides agree before any browser API is touched:
 *
 * - messages: `hello`/`owner`/`snapshot`/`ack`/`error`/`request`/`result`
 *   (mirrors the crude `BrowserRuntime` envelopes, Svelte channel names);
 * - budgets: 16 attached clients, 32 in-flight owner executions (shared with
 *   `CoreOwnerClient`), 64 cached results with oldest-completed eviction,
 *   32 pending document requests;
 * - liveness: 1 s tick, 3.5 s owner timeout, 30 s client/request timeouts;
 * - request keys: `${revision}:${from}/${id}` for owner-side dedup, reusing
 *   the durable revision prefix so retries across handoff stay idempotent.
 *
 * Nothing here opens BroadcastChannels, Web Locks, workers, or storage.
 */

export const ELECTION_TICK_MS = 1_000;
export const ELECTION_OWNER_TIMEOUT_MS = 3_500;
export const ELECTION_CLIENT_SEEN_MS = 30_000;
export const ELECTION_REQUEST_TIMEOUT_MS = 30_000;
export const ELECTION_MAX_CLIENTS = 16;
export const ELECTION_MAX_RESULTS = 64;
export const ELECTION_MAX_PENDING = OWNER_MAX_IN_FLIGHT;
export const ELECTION_MAX_ID = 128;

export type ElectionMessage =
  | { type: 'hello'; from: string }
  | { type: 'owner'; term: string }
  | { type: 'snapshot'; to: string; term: string; sequence: number; observation: unknown }
  | { type: 'ack'; from: string; sequence: number }
  | { type: 'error'; term: string; error: string }
  | { type: 'request'; from: string; id: string; action: string; args: unknown[]; revision: number }
  | { type: 'result'; to: string; id: string; value?: unknown; error?: string };

function checkId(value: unknown, field: string): asserts value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > ELECTION_MAX_ID || value.includes('\0')) {
    throw new Error(`Invalid election ${field}: expected 1..128 chars without NUL`);
  }
}

function checkKeyPart(value: unknown, field: string): asserts value is string {
  checkId(value, field);
  if ((value as string).includes(':') || (value as string).includes('/')) {
    throw new Error(`Invalid election ${field}: must not contain : or /`);
  }
}

function checkSequence(value: unknown, field: string): void {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new Error(`Invalid election ${field}: expected a non-negative safe integer`);
  }
}

/** Validate an election wire message before dispatch (fail-fast, no side effects). */
export function validateElectionMessage(message: ElectionMessage): void {
  if (!message || typeof (message as { type?: unknown }).type !== 'string') {
    throw new Error('Invalid election message: missing type');
  }
  switch (message.type) {
    case 'hello':
      checkId(message.from, 'from');
      break;
    case 'owner':
      checkId(message.term, 'term');
      break;
    case 'snapshot':
      checkId(message.to, 'to');
      checkId(message.term, 'term');
      checkSequence(message.sequence, 'sequence');
      break;
    case 'ack':
      checkId(message.from, 'from');
      checkSequence(message.sequence, 'sequence');
      break;
    case 'error':
      checkId(message.term, 'term');
      if (typeof message.error !== 'string' || message.error.length === 0) {
        throw new Error('Invalid election error: expected non-empty text');
      }
      break;
    case 'request':
      checkKeyPart(message.from, 'from');
      checkKeyPart(message.id, 'id');
      if (typeof message.action !== 'string' || message.action.length === 0 || message.action.length > 64) {
        throw new Error('Invalid election action: expected 1..64 chars');
      }
      if (!Array.isArray(message.args)) throw new Error('Invalid election args: expected an array');
      checkSequence(message.revision, 'revision');
      break;
    case 'result':
      checkId(message.to, 'to');
      checkKeyPart(message.id, 'id');
      if (message.error !== undefined && typeof message.error !== 'string') {
        throw new Error('Invalid election result error: expected text');
      }
      break;
    default:
      throw new Error(`Unknown election message: ${String((message as { type: string }).type)}`);
  }
}

export interface ElectionRequestKey {
  revision: number;
  from: string;
  id: string;
}

/** Build the owner-side dedup key `${revision}:${from}/${id}`. */
export function makeElectionRequestKey(revision: number, from: string, id: string): string {
  checkSequence(revision, 'revision');
  checkKeyPart(from, 'from');
  checkKeyPart(id, 'id');
  return `${revision}:${from}/${id}`;
}

/** Parse an owner-side dedup key back into its parts. */
export function parseElectionRequestKey(key: string): ElectionRequestKey {
  checkId(key, 'request key');
  const separator = key.indexOf(':');
  const slash = key.lastIndexOf('/');
  if (separator < 0 || slash < 0 || slash < separator) {
    throw new Error('Invalid election request key: expected revision:from/id');
  }
  const revision = Number(key.slice(0, separator));
  const from = key.slice(separator + 1, slash);
  const id = key.slice(slash + 1);
  checkSequence(revision, 'revision');
  checkKeyPart(from, 'from');
  checkKeyPart(id, 'id');
  return { revision, from, id };
}

export interface ElectionClientRecord {
  pending: boolean;
  sequence: number;
  seen: number;
}

/** Drop clients unseen for more than 30 s (returns the survivors). */
export function pruneElectionClients(
  clients: Map<string, ElectionClientRecord>,
  now: number
): Map<string, ElectionClientRecord> {
  const survivors = new Map<string, ElectionClientRecord>();
  for (const [id, client] of clients) {
    if (now - client.seen <= ELECTION_CLIENT_SEEN_MS) survivors.set(id, client);
  }
  return survivors;
}

/** True when the last owner heartbeat is older than 3.5 s. */
export function isElectionOwnerLost(lastHeartbeat: number, now: number): boolean {
  return now - lastHeartbeat > ELECTION_OWNER_TIMEOUT_MS;
}

/** True when a pending document request is older than 30 s. */
export function isElectionRequestStale(started: number, now: number): boolean {
  return now - started > ELECTION_REQUEST_TIMEOUT_MS;
}

/**
 * Bounded owner-side result cache (64 entries, oldest-completed eviction).
 *
 * Mirrors the crude runtime: duplicate deliveries reuse the cached promise;
 * when full, the oldest completed key is evicted to make room. With no
 * completed entry the cache holds (no arbitrary live eviction).
 */
export class ElectionResultCache {
  private readonly results = new Map<string, Promise<{ value?: unknown; error?: string }>>();
  private readonly completed: string[] = [];

  get size(): number {
    return this.results.size;
  }

  get(key: string): Promise<{ value?: unknown; error?: string }> | undefined {
    return this.results.get(key);
  }

  set(key: string, result: Promise<{ value?: unknown; error?: string }>): void {
    if (this.results.has(key)) {
      this.results.set(key, result);
      return;
    }
    if (this.results.size >= ELECTION_MAX_RESULTS) {
      const oldest = this.completed.shift();
      if (oldest === undefined) return;
      this.results.delete(oldest);
    }
    this.results.set(key, result);
  }

  complete(key: string): void {
    if (this.results.has(key) && !this.completed.includes(key)) this.completed.push(key);
  }

  has(key: string): boolean {
    return this.results.has(key);
  }
}
