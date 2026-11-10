import { serializeQueueCommand, validateQueueRequestId } from './queue-commands';
import { serializeCatalogCommand } from './catalog-commands';
import { serializeCatalogQuery } from './catalog-query';
import { validateCatalogGroupBy } from './catalog-groups';
import { validateBookmarkTarget } from './bookmarks';
import { validateScanPlan, validateManagedRoot, SCAN_MAX_ID, SCAN_MAX_TOKEN } from './scan-roots';
import { validateImageSequence } from './image-sequence';
import { validateEncodedArtwork } from './artwork-job';
import { validateRenditionResult } from './rendition-job';
import { buildRenditionRequest } from './rendition-request';
import { validateLyricsDocument } from './lyrics-document';
import { validatePlayCountSnapshot } from './play-counts';
import { validateCoreNormalization } from './normalization';
import { validateIngestRequest } from './ingest-request';
import { validateQueueLoad } from './source-registry';
import { buildScanSettings, validateScanSummary } from './scan-roots';
import { validateDirectoryHandle } from './add-root-request';
import { validateAddFilesRequest } from './add-files-request';

/**
 * Worker-side protocol boundary for the future Svelte profile owner worker.
 *
 * The document side posts `OwnerOutgoingMessage`s (see `owner-client.ts`);
 * the worker owns `WebProfile` + `WebEngine` and replies with snapshots,
 * results, and errors. This module pins the worker-visible envelope names
 * and reuses every existing validator so a malformed document message fails
 * fast before touching OPFS/SQLite, and a malformed worker reply fails fast
 * before touching Svelte stores.
 *
 * Nothing here opens workers, locks, channels, or databases.
 */

export const PROFILE_PROTOCOL_CHANNELS = [
  'profile-init',
  'queue',
  'catalog',
  'catalog_query',
  'catalog_groups',
  'bookmarks',
  'image_sequence',
  'lyrics',
  'artwork',
  'rendition',
  'roots',
  'add_root',
  'add_files',
  'begin_scan',
  'cancel_scan',
  'finish_scan',
  'ingest',
  'restore',
  'attach',
  'context',
  'ack',
  'output-error',
  'close'
] as const;

export type ProfileWorkerChannel = (typeof PROFILE_PROTOCOL_CHANNELS)[number];

function checkRequest(request: unknown): asserts request is string {
  if (typeof request !== 'string') throw new Error('Invalid worker request id: expected string');
  validateQueueRequestId(request);
}

function checkToken(token: unknown): void {
  if (typeof token !== 'string' || token.length === 0 || token.length > SCAN_MAX_TOKEN || token.includes('\0')) {
    throw new Error('Invalid scan token: expected 1..128 chars without NUL');
  }
}

function checkRootId(root: unknown): void {
  if (!Number.isSafeInteger(root) || (root as number) <= 0 || (root as number) > SCAN_MAX_ID) {
    throw new Error(`Invalid scan root id: ${String(root)}`);
  }
}

const QUEUE_COMMAND_KINDS = new Set([
  'volume',
  'mute',
  'append',
  'remove',
  'move',
  'play',
  'next',
  'previous',
  'up_next',
  'clear_up_next',
  'settings',
  'checkpoint'
]);

const CATALOG_COMMAND_KINDS = new Set([
  'favorite',
  'rate',
  'bookmark',
  'remove_bookmark',
  'remove',
  'add',
  'root',
  'remove_root',
  'finish_scan'
]);

function checkCommandKind(value: unknown, kinds: ReadonlySet<string>, field: string): void {
  const kind = (value as { kind?: unknown } | null)?.kind;
  if (typeof kind !== 'string' || !kinds.has(kind)) {
    throw new Error(`Invalid ${field} kind: ${String(kind)}`);
  }
}

/** Validate a document→worker message envelope before dispatch. */
export function validateDocumentMessage(message: { type: string; [key: string]: unknown }): void {
  if (!PROFILE_PROTOCOL_CHANNELS.includes(message.type as ProfileWorkerChannel)) {
    throw new Error(`Unknown profile worker channel: ${String(message.type)}`);
  }
  switch (message.type) {
    case 'profile-init':
      if (typeof message.name !== 'string' || message.name.length === 0 || message.name.length > 64) {
        throw new Error('Invalid profile name: expected 1..64 chars');
      }
      break;
    case 'queue':
      checkCommandKind(message.command, QUEUE_COMMAND_KINDS, 'queue command');
      serializeQueueCommand(message.command as never);
      checkRequest(message.request);
      break;
    case 'catalog':
      checkCommandKind(message.command, CATALOG_COMMAND_KINDS, 'catalog command');
      serializeCatalogCommand(message.command as never);
      checkRequest(message.request);
      break;
    case 'catalog_query':
    case 'image_sequence':
      serializeCatalogQuery(message.query as never);
      checkRequest(message.request);
      break;
    case 'catalog_groups':
      validateCatalogGroupBy(message.by);
      serializeCatalogQuery(message.query as never);
      checkRequest(message.request);
      break;
    case 'bookmarks':
      validateBookmarkTarget(message.media as number, (message.subsong as number | null) ?? null);
      checkRequest(message.request);
      break;
    case 'lyrics':
      if (!isValidId(message.media)) throw new Error(`Invalid lyric media: ${String(message.media)}`);
      checkRequest(message.request);
      break;
    case 'artwork':
      if (!isValidId(message.media)) throw new Error(`Invalid artwork media: ${String(message.media)}`);
      checkRequest(message.request);
      break;
    case 'rendition':
      if (!isValidId(message.media)) throw new Error(`Invalid rendition media: ${String(message.media)}`);
      buildRenditionRequest(
        message.kind as 'image' | 'artwork',
        message.max_edge as number
      );
      checkRequest(message.request);
      break;
    case 'roots':
      checkRequest(message.request);
      break;
    case 'add_root':
      validateDirectoryHandle(message.handle);
      buildScanSettings(message.settings as never);
      checkRequest(message.request);
      break;
    case 'add_files':
      validateAddFilesRequest({
        files: message.files as never,
        handles: message.handles as never,
        verifyUnknown: message.verify_unknown as never,
        request: message.request as never
      });
      break;
    case 'begin_scan':
      checkRootId(message.root);
      checkRequest(message.request);
      break;
    case 'cancel_scan':
    case 'finish_scan':
      checkToken(message.token);
      checkRequest(message.request);
      break;
    case 'ingest':
      validateIngestRequest({
        files: message.files as never,
        handles: message.handles as never,
        open: message.open as never,
        request: message.request as never
      });
      break;
    case 'restore':
      checkRequest(message.request);
      break;
    case 'attach':
      if (typeof message.rate !== 'number' || !Number.isFinite(message.rate) || message.rate <= 0) {
        throw new Error(`Invalid attach rate: ${String(message.rate)}`);
      }
      if (typeof message.latency !== 'number' || !Number.isFinite(message.latency) || message.latency < 0) {
        throw new Error(`Invalid attach latency: ${String(message.latency)}`);
      }
      break;
    case 'context':
      if (message.state !== 'running' && message.state !== 'suspended' && message.state !== 'closed') {
        throw new Error(`Invalid context state: ${String(message.state)}`);
      }
      if (message.request !== undefined) checkRequest(message.request);
      break;
    case 'ack':
      break;
    case 'output-error':
      if (typeof message.detail !== 'string' || message.detail.length === 0) {
        throw new Error('Invalid output-error detail: expected non-empty string');
      }
      break;
    case 'close':
      if (message.request !== undefined) checkRequest(message.request);
      break;
  }
}

/** Validate a worker→document snapshot payload before feeding facades. */
export function validateSnapshotPayload(payload: {
  profile?: unknown;
  catalogRevision?: unknown;
}): void {
  const profile = payload.profile as { revision?: unknown; catalog_revision?: unknown } | undefined;
  if (!profile || typeof profile.revision !== 'number' || !Number.isSafeInteger(profile.revision)) {
    throw new Error('Invalid snapshot profile revision');
  }
  if (profile.catalog_revision !== undefined && typeof profile.catalog_revision !== 'number') {
    throw new Error('Invalid snapshot catalog revision');
  }
}

function isValidId(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= SCAN_MAX_ID
  );
}

function isValidRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= SCAN_MAX_ID;
}

/** Validate a `CoreProfileOutcome` (queue/ingest results). */
export function validateProfileOutcome(value: unknown): void {
  const outcome = value as {
    duplicate?: unknown;
    appended?: unknown;
    revision?: unknown;
    load?: unknown;
    stop?: unknown;
  } | null;
  if (typeof outcome !== 'object' || outcome === null) throw new Error('Invalid profile outcome: expected an object');
  if (typeof outcome.duplicate !== 'boolean') throw new Error('Invalid profile outcome duplicate');
  if (!Array.isArray(outcome.appended) || outcome.appended.some((id) => !isValidId(id))) {
    throw new Error('Invalid profile outcome appended');
  }
  if (!isValidRevision(outcome.revision)) {
    throw new Error('Invalid profile outcome revision');
  }
  if (outcome.load !== null && outcome.load !== undefined) validateQueueLoad(outcome.load as never);
  if (typeof outcome.stop !== 'boolean') throw new Error('Invalid profile outcome stop');
}

/** Validate a `CoreCatalogOutcome` (catalog mutation results). */
export function validateCatalogOutcome(value: unknown): void {
  const outcome = value as {
    duplicate?: unknown;
    revision?: unknown;
    media?: unknown;
    bookmark?: unknown;
    root?: unknown;
    scan?: unknown;
  } | null;
  if (typeof outcome !== 'object' || outcome === null) throw new Error('Invalid catalog outcome: expected an object');
  if (typeof outcome.duplicate !== 'boolean') throw new Error('Invalid catalog outcome duplicate');
  if (!isValidRevision(outcome.revision)) {
    throw new Error('Invalid catalog outcome revision');
  }
  if (!Array.isArray(outcome.media) || outcome.media.some((id) => !isValidId(id))) {
    throw new Error('Invalid catalog outcome media');
  }
  for (const field of ['bookmark', 'root'] as const) {
    const id = outcome[field];
    if (id !== null && id !== undefined && !isValidId(id)) {
      throw new Error(`Invalid catalog outcome ${field}`);
    }
  }
  const scan = outcome.scan as { root?: unknown; entries?: unknown; added?: unknown; removed?: unknown } | null | undefined;
  if (scan !== null && scan !== undefined) {
    if (typeof scan !== 'object') throw new Error('Invalid catalog outcome scan');
    validateScanSummary(scan as never);
  }
}

/** Validate a worker→document result payload for a known channel. */
export function validateResultPayload(channel: ProfileWorkerChannel, value: unknown): void {
  switch (channel) {
    case 'roots':
      if (!Array.isArray(value)) throw new Error('Invalid roots result: expected an array');
      for (const root of value) validateManagedRoot(root);
      break;
    case 'begin_scan':
      validateScanPlan(value as never);
      break;
    case 'finish_scan':
      validateScanSummary(value as never);
      break;
    case 'bookmarks':
      if (!Array.isArray(value)) throw new Error('Invalid bookmarks result: expected an array');
      break;
    case 'image_sequence':
      validateImageSequence(value as never);
      break;
    case 'lyrics':
      if (value !== null) validateLyricsDocument(value as never);
      break;
    case 'artwork':
      if (value !== null) validateEncodedArtwork(value as never);
      break;
    case 'rendition':
      validateRenditionResult(value as never);
      break;
    case 'restore':
      if (value !== null) validateQueueLoad(value as never);
      break;
    case 'ingest':
    case 'queue':
      validateProfileOutcome(value);
      break;
    case 'catalog':
    case 'add_root':
    case 'add_files':
      validateCatalogOutcome(value);
      break;
    case 'catalog_groups':
    case 'catalog_query':
    case 'cancel_scan':
    case 'attach':
    case 'context':
    case 'ack':
    case 'output-error':
    case 'profile-init':
    case 'close':
      break;
  }
}

export { validateLyricsDocument, validatePlayCountSnapshot, validateCoreNormalization, validateManagedRoot };
