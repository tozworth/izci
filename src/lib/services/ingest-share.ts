import { getFlaggedProfileStore } from '$lib/services/libzci/flagged-binding';
import { ingestSourceKey } from '$lib/services/libzci/ingest-sources';

/**
 * Cross-realm ingested-file sharing for the A2 Svelte adoption.
 *
 * Core queue/catalog rows persist only `{key,kind,locator,display_path}`;
 * the live `File` objects stay document-side (ingesting realm) plus the
 * owner worker. The main realm owns the music transport but never sees a
 * file picker for core ingests (the inspector Ingest input lives in the
 * options realm), so without sharing, restore plans there resolve to
 * `re-add` forever and core→transport playback cannot materialize.
 *
 * This module shares successful ingest batches over a `BroadcastChannel`
 * (structured clone carries `File` objects with name/type intact):
 *
 * - `shareIngestedBatch(request, files)` posts `{request, files}` after a
 *   successful `ingestAndPlanRestore` (callers share; currently the
 *   inspector Ingest input is the only core-ingest entry point);
 * - `startIngestShareListener` registers foreign batches into the local
 *   `CoreSourceRegistry` under the deterministic worker keys
 *   (`${request}/${index}`, mirroring `registerIngestedSources`) and nudges
 *   the caller (the core→transport executor recheck) so a snapshot that
 *   arrived before the files still materializes.
 *
 * Best-effort by design: sharing never throws (ingest UX must not break on
 * it) and malformed foreign batches warn-and-skip. Registration overwrites
 * by key, so duplicate deliveries are idempotent. Started in the main realm
 * only — options already holds its own ingests, and transport lives in main.
 */

export const INGEST_SHARE_CHANNEL = 'izci-ingest-share';
export const INGEST_SHARE_SOURCE = 'izci-ingest-share-v1';

/** Mirrors the owner append bound so one batch cannot flood the registry. */
export const INGEST_SHARE_MAX_FILES = 10_000;
export const INGEST_SHARE_MAX_REQUEST = 256;

export interface IngestShareBatch {
  readonly request: string;
  readonly files: File[];
}

export interface IngestShareTransport {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data?: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (event: { data?: unknown }) => void): void;
}

function isValidRequest(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= INGEST_SHARE_MAX_REQUEST &&
    !value.includes('\0')
  );
}

function isShareableBatch(request: unknown, files: unknown): files is File[] {
  return (
    isValidRequest(request) &&
    Array.isArray(files) &&
    files.length > 0 &&
    files.length <= INGEST_SHARE_MAX_FILES &&
    files.every((file) => file instanceof File)
  );
}

let sharedChannel: BroadcastChannel | null = null;

function liveChannel(): BroadcastChannel | null {
  if (sharedChannel) return sharedChannel;
  if (typeof window === 'undefined' || !('BroadcastChannel' in window)) return null;
  sharedChannel = new BroadcastChannel(INGEST_SHARE_CHANNEL);
  return sharedChannel;
}

/**
 * Share one successfully ingested batch with other realms. Never throws;
 * validation/channel failures warn-and-skip so ingest UX stays intact.
 * Pass an explicit channel (or null to skip) in tests.
 */
export function shareIngestedBatch(
  request: string,
  files: File[],
  channel?: IngestShareTransport | null
): void {
  try {
    if (!isShareableBatch(request, files)) {
      console.warn('[ingest-share] skipped invalid batch', { request: String(request) });
      return;
    }
    const target = channel === undefined ? liveChannel() : channel;
    if (!target) return;
    target.postMessage({ source: INGEST_SHARE_SOURCE, request, files });
  } catch (error) {
    console.warn('[ingest-share] share failed', String(error));
  }
}

function isShareMessage(data: unknown): data is { request: string; files: File[] } {
  if (typeof data !== 'object' || data === null) return false;
  const message = data as { source?: unknown; request?: unknown; files?: unknown };
  return message.source === INGEST_SHARE_SOURCE && isShareableBatch(message.request, message.files);
}

export interface IngestShareListenerOptions {
  readonly channel?: IngestShareTransport | null;
  /** Nudge after registering (the transport executor recheck). Defaults to registering only. */
  readonly onRegistered?: (batch: IngestShareBatch) => void;
}

/**
 * Listen for foreign ingest batches and register them locally. No-ops while
 * the flag is off (no store, nowhere to register). Returns an unsubscribe
 * that removes the listener (the shared channel itself stays open).
 */
export function startIngestShareListener(options: IngestShareListenerOptions = {}): () => void {
  const target =
    options.channel === undefined ? liveChannel() : (options.channel ?? null);
  if (!target) return () => undefined;
  const onMessage = (event: { data?: unknown }): void => {
    if (!isShareMessage(event.data)) return;
    const { request, files } = event.data;
    const store = getFlaggedProfileStore();
    if (!store) return;
    try {
      files.forEach((file, index) => {
        store.registry.register(ingestSourceKey(request, index), file);
      });
    } catch (error) {
      console.warn('[ingest-share] register failed', String(error));
      return;
    }
    try {
      options.onRegistered?.({ request, files });
    } catch (error) {
      console.warn('[ingest-share] registered-callback failed', String(error));
    }
  };
  target.addEventListener('message', onMessage);
  return () => target.removeEventListener('message', onMessage);
}
