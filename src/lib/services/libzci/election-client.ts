import {
  ELECTION_CLIENT_SEEN_MS,
  ELECTION_MAX_CLIENTS,
  ELECTION_MAX_PENDING,
  ELECTION_MAX_RESULTS,
  ELECTION_REQUEST_TIMEOUT_MS,
  ElectionResultCache,
  isElectionOwnerLost,
  isElectionRequestStale,
  makeElectionRequestKey,
  pruneElectionClients,
  validateElectionMessage,
  type ElectionClientRecord,
  type ElectionMessage
} from './owner-election';

/**
 * Document/owner election client state machine (no browser APIs).
 *
 * The future binding holds the Web Lock on `lockNameForProfile` and speaks
 * on `channelNameForProfile`; attached windows follow. This module pins the
 * pure message/timeout logic both sides share (mirroring the crude
 * `BrowserRuntime` receive/tick paths) so lock/channel wiring later cannot
 * drift the protocol:
 *
 * - owner announces `owner` terms; clients answer `hello` and `ack`
 *   snapshots by sequence (one snapshot in flight per client);
 * - owner caps 16 clients, 32 concurrent executions, 64 cached results
 *   (duplicate deliveries reuse the cached outcome);
 * - clients cap 32 pending requests with 30 s timeouts and 3.5 s owner-loss
 *   detection; request keys reuse `${revision}:${from}/${id}` dedup.
 *
 * Core execution is synchronous (`WebProfile` calls), so request handling
 * takes an injected `execute(action, args)` and stays pure. Malformed
 * channel traffic is ignored, never thrown. Nothing here opens
 * BroadcastChannels, Web Locks, workers, or storage.
 */

export interface ElectionPendingRequest {
  message: Extract<ElectionMessage, { type: 'request' }>;
  started: number;
}

export interface ElectionState {
  readonly selfId: string;
  isOwner: boolean;
  term: string;
  sequence: number;
  heartbeat: number;
  connected: boolean;
  latest: unknown | null;
  readonly clients: Map<string, ElectionClientRecord>;
  readonly pending: Map<string, ElectionPendingRequest>;
  readonly results: ElectionResultCache;
  /** Synchronous outcomes backing `results` for duplicate re-posts. */
  readonly outcomes: Map<string, { value?: unknown; error?: string }>;
  inFlight: number;
}

export type ElectionEffect =
  | { kind: 'post'; message: ElectionMessage }
  | { kind: 'observe'; observation: unknown }
  | { kind: 'connected' }
  | { kind: 'error'; message: string };

export function createElectionState(selfId: string): ElectionState {
  if (typeof selfId !== 'string' || selfId.length === 0 || selfId.length > 128) {
    throw new Error('Invalid election self id: expected 1..128 chars');
  }
  return {
    selfId,
    isOwner: false,
    term: '',
    sequence: 0,
    heartbeat: 0,
    connected: false,
    latest: null,
    clients: new Map(),
    pending: new Map(),
    results: new ElectionResultCache(),
    outcomes: new Map(),
    inFlight: 0
  };
}

export interface ElectionHandleOptions {
  now: number;
  execute?: (action: string, args: unknown[]) => { value?: unknown; error?: string };
  onLocalResult?: (id: string, outcome: { value?: unknown; error?: string }) => void;
}

function sendSnapshot(state: ElectionState, id: string): ElectionEffect | null {
  const client = state.clients.get(id);
  if (!client || client.pending || client.sequence === state.sequence || state.latest === null) return null;
  client.pending = true;
  client.sequence = state.sequence;
  return {
    kind: 'post',
    message: {
      type: 'snapshot',
      to: id,
      term: state.term,
      sequence: state.sequence,
      observation: state.latest
    }
  };
}

/**
 * Publish a new owner observation (bumps the sequence; queued snapshots go
 * out on the next `hello`/`ack`/tick via `pendingSnapshotEffects`).
 */
export function publishElectionObservation(state: ElectionState, observation: unknown): void {
  state.latest = observation;
  state.sequence += 1;
}

/** Collect one pending snapshot post per out-of-date client. */
export function pendingSnapshotEffects(state: ElectionState): ElectionEffect[] {
  const effects: ElectionEffect[] = [];
  for (const id of state.clients.keys()) {
    const effect = sendSnapshot(state, id);
    if (effect) effects.push(effect);
  }
  return effects;
}

/** Route one channel message. Malformed traffic is ignored. */
export function handleElectionMessage(
  state: ElectionState,
  message: ElectionMessage,
  options: ElectionHandleOptions
): ElectionEffect[] {
  try {
    validateElectionMessage(message);
  } catch {
    return [];
  }
  const effects: ElectionEffect[] = [];
  const post = (effect: ElectionEffect): void => {
    effects.push(effect);
  };
  switch (message.type) {
    case 'owner': {
      if (state.isOwner) break;
      state.heartbeat = options.now;
      if (state.term !== message.term) {
        state.term = message.term;
        post({ kind: 'post', message: { type: 'hello', from: state.selfId } });
      }
      break;
    }
    case 'hello': {
      if (!state.isOwner || typeof message.from !== 'string') break;
      post({ kind: 'post', message: { type: 'owner', term: state.term } });
      const client = state.clients.get(message.from);
      if (client) client.seen = options.now;
      else if (state.clients.size < ELECTION_MAX_CLIENTS) {
        state.clients.set(message.from, { pending: false, sequence: -1, seen: options.now });
      }
      const snapshot = sendSnapshot(state, message.from);
      if (snapshot) post(snapshot);
      break;
    }
    case 'snapshot': {
      if (state.isOwner || message.to !== state.selfId || message.term !== state.term) break;
      state.latest = message.observation;
      if (!state.connected) {
        state.connected = true;
        post({ kind: 'connected' });
      }
      post({ kind: 'observe', observation: message.observation });
      post({ kind: 'post', message: { type: 'ack', from: state.selfId, sequence: message.sequence } });
      break;
    }
    case 'ack': {
      if (!state.isOwner) break;
      const client = state.clients.get(message.from);
      if (client && client.sequence === message.sequence) {
        client.pending = false;
        client.seen = options.now;
        const snapshot = sendSnapshot(state, message.from);
        if (snapshot) post(snapshot);
      }
      break;
    }
    case 'error': {
      if (state.isOwner || message.term !== state.term) break;
      if (!state.connected || state.latest === null) {
        post({ kind: 'error', message: message.error });
      }
      break;
    }
    case 'request': {
      if (!state.isOwner) break;
      const key = makeElectionRequestKey(message.revision, message.from, message.id);
      const duplicate = state.outcomes.get(key);
      if (duplicate) {
        options.onLocalResult?.(message.id, duplicate);
        post({ kind: 'post', message: { type: 'result', to: message.from, id: message.id, ...duplicate } });
        break;
      }
      if (state.inFlight >= ELECTION_MAX_PENDING) {
        post({ kind: 'post', message: { type: 'result', to: message.from, id: message.id, error: 'Owner request budget exhausted' } });
        break;
      }
      state.inFlight += 1;
      let outcome: { value?: unknown; error?: string };
      try {
        outcome = options.execute ? options.execute(message.action, message.args) : { error: 'No owner executor' };
      } catch (error) {
        outcome = { error: String(error) };
      }
      state.results.set(key, Promise.resolve(outcome));
      state.results.complete(key);
      state.outcomes.set(key, outcome);
      if (state.outcomes.size > ELECTION_MAX_RESULTS) {
        const oldest = state.outcomes.keys().next().value as string | undefined;
        if (oldest !== undefined && oldest !== key) state.outcomes.delete(oldest);
      }
      state.inFlight -= 1;
      options.onLocalResult?.(message.id, outcome);
      post({ kind: 'post', message: { type: 'result', to: message.from, id: message.id, ...outcome } });
      break;
    }
    case 'result': {
      if (message.to !== state.selfId) break;
      const pending = state.pending.get(message.id);
      if (!pending) break;
      state.pending.delete(message.id);
      options.onLocalResult?.(message.id, 'error' in message && message.error !== undefined ? { error: message.error } : { value: message.value });
      break;
    }
  }
  return effects;
}

/** Enqueue a document-side owner request (32 pending cap). */
export function enqueueElectionRequest(
  state: ElectionState,
  action: string,
  args: unknown[],
  revision: number,
  id: string,
  now: number
): ElectionMessage {
  if (state.pending.size >= ELECTION_MAX_PENDING) throw new Error('Owner request budget exhausted');
  if (typeof action !== 'string' || action.length === 0 || action.length > 64) {
    throw new Error('Invalid election action: expected 1..64 chars');
  }
  const message: ElectionMessage = { type: 'request', from: state.selfId, id, action, args, revision };
  validateElectionMessage(message);
  state.pending.set(id, { message, started: now });
  return message;
}

/**
 * Tick liveness (call every `ELECTION_TICK_MS`): owners announce and prune
 * stale clients; documents say hello, detect owner loss, and time out or
 * resend pending requests.
 */
export function tickElection(state: ElectionState, now: number): ElectionEffect[] {
  const effects: ElectionEffect[] = [];
  if (state.isOwner) {
    effects.push({ kind: 'post', message: { type: 'owner', term: state.term } });
    const survivors = pruneElectionClients(state.clients, now);
    state.clients.clear();
    for (const [id, client] of survivors) state.clients.set(id, client);
    effects.push(...pendingSnapshotEffects(state));
    return effects;
  }
  effects.push({ kind: 'post', message: { type: 'hello', from: state.selfId } });
  if (state.latest !== null && isElectionOwnerLost(state.heartbeat, now)) {
    state.heartbeat = now;
    effects.push({ kind: 'observe', observation: { ...(state.latest as Record<string, unknown>), ownership: 'owner lost; reopening paused' } });
  }
  for (const [id, pending] of [...state.pending]) {
    if (isElectionRequestStale(pending.started, now)) {
      state.pending.delete(id);
      effects.push({ kind: 'error', message: 'Owner unavailable; reconnect and inspect the saved revision' });
    } else {
      effects.push({ kind: 'post', message: pending.message });
    }
  }
  return effects;
}

export { ELECTION_CLIENT_SEEN_MS, ELECTION_REQUEST_TIMEOUT_MS };
