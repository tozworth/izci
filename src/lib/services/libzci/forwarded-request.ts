import {
  serializeCatalogCommand,
  type CoreCatalogCommand
} from './catalog-commands';
import {
  validateCatalogGroupBy,
  type CoreCatalogGroupBy
} from './catalog-groups';
import { serializeCatalogQuery, type CoreCatalogQuery } from './catalog-query';
import { validateBookmarkTarget } from './bookmarks';
import { validateQueueRequestId, serializeQueueCommand, type CoreQueueCommand } from './queue-commands';
import { validateIngestRequest } from './ingest-request';
import { buildScanSettings, SCAN_MAX_ID, SCAN_MAX_TOKEN } from './scan-roots';
import { validateDirectoryHandle } from './add-root-request';
import { validateAddFilesRequest } from './add-files-request';
import { buildRenditionRequest, type CoreRenditionKind } from './rendition-request';
import type { OwnerOutgoingMessage } from './owner-client';

/**
 * Follower-to-owner forwarded request contract for the A2 Svelte adoption.
 *
 * Followers own no worker (`elected-binding.ts` fail-fasts today); the cutover
 * forwards their `OwnerOutgoingMessage`s over the election channel
 * (`owner-channel.ts`) as `request(action, args)` and routes results back.
 * Election ids (`from`/`id`, no `:` or `/`) differ from durable core request
 * ids (`${revision}:${uuid}/scope` or `${uuid}/scope`); the forwarded body
 * therefore carries the follower's core `request` verbatim so the owner
 * reuses it for `WebProfile.request` idempotency across handoff, while the
 * election envelope dedups channel retries.
 *
 * This module pins the pure mapping without executing anything:
 *
 * - forwardable types are the request/response profile channels (`queue`,
 *   `catalog`, `catalog_query`, `catalog_groups`, `bookmarks`,
 *   `image_sequence`, `lyrics`, `artwork`, `rendition`, `roots`, `add_root`,
 *   `add_files`, `begin_scan`, `cancel_scan`, `finish_scan`, `ingest`, `restore`);
 *   transport-local fire-and-forget (`attach`, `context`, `ack`,
 *   `output-error`, `close`) never forwards;
 * - `action` is `profile:<type>` (1..64 chars, mirroring the election
 *   `action` bound); `args` is `[body]` where `body` is the owner message
 *   without `type` (request included);
 * - bodies revalidate with the existing owner-client serializers before
 *   they reach the channel.
 *
 * Execution (owner worker round-trip) and result validation stay caller-side.
 * Nothing here opens channels, workers, or storage.
 */

export const FORWARDABLE_OWNER_TYPES = [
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
  'restore'
] as const;

export type ForwardableOwnerType = (typeof FORWARDABLE_OWNER_TYPES)[number];

const FORWARDABLE = new Set<string>(FORWARDABLE_OWNER_TYPES);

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

export interface ForwardedOwnerRequest {
  readonly action: string;
  readonly args: [Record<string, unknown>];
}

/** Election action for a forwardable owner type (`profile:<type>`). */
export function forwardedActionForOwnerType(type: string): string {
  if (!FORWARDABLE.has(type)) {
    throw new Error(`Invalid forwarded owner type: ${String(type)}`);
  }
  const action = `profile:${type}`;
  if (action.length === 0 || action.length > 64) {
    throw new Error(`Invalid forwarded action: expected 1..64 chars (${action.length})`);
  }
  return action;
}

function checkRequest(request: unknown): void {
  if (typeof request !== 'string') throw new Error('Invalid forwarded request id: expected string');
  validateQueueRequestId(request);
}

/** Build the election `(action, args)` for one owner message (validates the body). */
export function buildForwardedRequest(message: OwnerOutgoingMessage): ForwardedOwnerRequest {
  const type = (message as { type?: unknown }).type;
  if (typeof type !== 'string' || !FORWARDABLE.has(type)) {
    throw new Error(`Invalid forwarded owner type: ${String(type)}`);
  }
  const { type: _dropped, ...body } = message as Record<string, unknown>;
  void _dropped;
  checkRequest((body as { request?: unknown }).request);
  validateForwardedBody(type as ForwardableOwnerType, body);
  return { action: forwardedActionForOwnerType(type), args: [body as Record<string, unknown>] };
}

/** Rebuild the owner message from an election `(action, args)` (validates both). */
export function ownerMessageForForwardedRequest(action: unknown, args: unknown): OwnerOutgoingMessage {
  if (typeof action !== 'string' || !action.startsWith('profile:')) {
    throw new Error(`Invalid forwarded action: ${String(action)}`);
  }
  const type = action.slice('profile:'.length);
  if (!FORWARDABLE.has(type)) {
    throw new Error(`Invalid forwarded owner type: ${String(type)}`);
  }
  if (!Array.isArray(args) || args.length !== 1 || typeof args[0] !== 'object' || args[0] === null) {
    throw new Error('Invalid forwarded args: expected [body]');
  }
  const body = args[0] as Record<string, unknown>;
  checkRequest(body.request);
  validateForwardedBody(type as ForwardableOwnerType, body);
  return { type, ...body } as unknown as OwnerOutgoingMessage;
}

function validateForwardedBody(type: ForwardableOwnerType, body: Record<string, unknown>): void {
  switch (type) {
    case 'queue': {
      const kind = (body.command as { kind?: unknown } | null)?.kind;
      if (typeof kind !== 'string' || !QUEUE_COMMAND_KINDS.has(kind)) {
        throw new Error(`Invalid forwarded queue command kind: ${String(kind)}`);
      }
      serializeQueueCommand(body.command as CoreQueueCommand);
      break;
    }
    case 'catalog': {
      const kind = (body.command as { kind?: unknown } | null)?.kind;
      if (typeof kind !== 'string' || !CATALOG_COMMAND_KINDS.has(kind)) {
        throw new Error(`Invalid forwarded catalog command kind: ${String(kind)}`);
      }
      serializeCatalogCommand(body.command as CoreCatalogCommand);
      break;
    }
    case 'catalog_query':
    case 'image_sequence':
      serializeCatalogQuery(body.query as CoreCatalogQuery);
      break;
    case 'catalog_groups':
      validateCatalogGroupBy(body.by);
      serializeCatalogQuery(body.query as CoreCatalogQuery);
      break;
    case 'bookmarks':
      validateBookmarkTarget(body.media as number, (body.subsong as number | null | undefined) ?? null);
      break;
    case 'lyrics':
    case 'artwork':
      if (!Number.isSafeInteger(body.media as number) || (body.media as number) <= 0) {
        throw new Error(`Invalid forwarded media: ${String(body.media)}`);
      }
      break;
    case 'rendition':
      buildRenditionRequest(body.kind as CoreRenditionKind, body.max_edge as number);
      break;
    case 'roots':
    case 'restore':
      break;
    case 'add_root':
      validateDirectoryHandle(body.handle);
      buildScanSettings(body.settings as never);
      break;
    case 'add_files':
      validateAddFilesRequest({
        files: body.files as never,
        handles: body.handles as never,
        verifyUnknown: body.verify_unknown as never,
        request: body.request as never
      });
      break;
    case 'begin_scan':
      if (!Number.isSafeInteger(body.root) || (body.root as number) <= 0 || (body.root as number) > SCAN_MAX_ID) {
        throw new Error(`Invalid forwarded scan root: ${String(body.root)}`);
      }
      break;
    case 'cancel_scan':
    case 'finish_scan':
      if (typeof body.token !== 'string' || body.token.length === 0 || body.token.length > SCAN_MAX_TOKEN) {
        throw new Error('Invalid forwarded scan token: expected 1..128 chars');
      }
      break;
    case 'ingest':
      validateIngestRequest({
        files: body.files as never,
        handles: body.handles as never,
        open: body.open as never,
        request: body.request as never
      });
      break;
  }
}
