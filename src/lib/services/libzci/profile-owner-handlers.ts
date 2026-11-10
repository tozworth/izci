import { serializeCatalogQuery } from './catalog-query';
import { validateBookmarkTarget } from './bookmarks';
import { validateImageSequence } from './image-sequence';
import { validateScanSummary } from './scan-roots';
import { validateCatalogOutcome, validateProfileOutcome } from './profile-protocol';
import { validateQueueLoad } from './source-registry';
import { serializeQueueCommand } from './queue-commands';
import { serializeCatalogCommand } from './catalog-commands';

/**
 * Pure owner-worker request routing (profile-only, no OPFS/SQLite/audio).
 *
 * The live `profile-owner.worker.ts` owns the real `WebProfile`,
 * `SvelteCapabilities`, file map, and staging; this module owns only the
 * JSON/BigInt boundary so routing is unit-testable with a mocked core:
 *
 * - serializes document commands/queries with the existing Svelte boundaries
 *   (fail-fast before touching core);
 * - converts `number` ids to `BigInt` at the WASM boundary where the
 *   generated `WebProfile` expects `u64`;
 * - parses core JSON responses and validates outcome shapes before the worker
 *   publishes them.
 *
 * Nothing here opens workers, locks, channels, databases, or audio nodes.
 */

export interface OwnerWorkerCore {
  request(commandJson: string, request?: string | null): string;
  catalog_request(commandJson: string, request?: string | null): string;
  catalog_query(queryJson: string): string;
  catalog_groups(by: string, queryJson: string): string;
  bookmarks(media: bigint, subsong?: number | null): string;
  image_sequence(queryJson: string): string;
  managed_roots(): string;
  begin_scan(root: bigint): string;
  cancel_scan(token: string): void;
  restore(): string;
  snapshot(): string;
}

function parseJson(value: string, what: string): unknown {
  try {
    return JSON.parse(value);
  } catch (error) {
    throw new Error(`Invalid core ${what}: ${String(error)}`);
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

/** `queue` channel: core queue mutation, validated outcome. */
export function routeQueueRequest(
  core: OwnerWorkerCore,
  command: unknown,
  request: string
): unknown {
  checkCommandKind(command, QUEUE_COMMAND_KINDS, 'queue command');
  serializeQueueCommand(command as never);
  const raw = core.request(JSON.stringify(command), request);
  const outcome = parseJson(raw, 'queue outcome');
  validateProfileOutcome(outcome);
  return outcome;
}

/** `catalog` channel: core catalog mutation, validated outcome. */
export function routeCatalogRequest(
  core: OwnerWorkerCore,
  command: unknown,
  request: string
): unknown {
  checkCommandKind(command, CATALOG_COMMAND_KINDS, 'catalog command');
  serializeCatalogCommand(command as never);
  const raw = core.catalog_request(JSON.stringify(command), request);
  const outcome = parseJson(raw, 'catalog outcome');
  validateCatalogOutcome(outcome);
  return outcome;
}

/** `catalog_query` channel: validated page (facade feeding stays document-side). */
export function routeCatalogQuery(core: OwnerWorkerCore, query: unknown): unknown {
  serializeCatalogQuery(query as never);
  return parseJson(core.catalog_query(JSON.stringify(query)), 'catalog page');
}

/**
 * `catalog_groups` channel: validated group page. The core binding
 * JSON-wraps the selector itself (mirroring the crude's bare
 * pass-through), so the worker must pass the validated bare variant —
 * stringifying here would double-encode it and core would reject the
 * quoted variant.
 */
export function routeCatalogGroups(core: OwnerWorkerCore, by: unknown, query: unknown): unknown {
  serializeCatalogQuery(query as never);
  if (by !== 'artist' && by !== 'album' && by !== 'genre' && by !== 'kind') {
    throw new Error(`Invalid catalog group-by: ${String(by)}`);
  }
  return parseJson(core.catalog_groups(by, JSON.stringify(query)), 'catalog groups');
}

/** `bookmarks` channel: validated rows (sorting stays document-side). */
export function routeBookmarks(core: OwnerWorkerCore, media: unknown, subsong: unknown): unknown {
  const normalized = (subsong as number | null | undefined) ?? null;
  validateBookmarkTarget(media as number, normalized);
  const raw = core.bookmarks(BigInt(media as number), normalized ?? undefined);
  const rows = parseJson(raw, 'bookmarks');
  if (!Array.isArray(rows)) throw new Error('Invalid bookmarks result: expected an array');
  return rows;
}

/** `image_sequence` channel: validated captured sequence. */
export function routeImageSequence(core: OwnerWorkerCore, query: unknown): unknown {
  serializeCatalogQuery(query as never);
  const sequence = parseJson(core.image_sequence(JSON.stringify(query)), 'image sequence');
  validateImageSequence(sequence as never);
  return sequence;
}

/** `roots` channel: validated managed roots. */
export function routeRoots(core: OwnerWorkerCore): unknown {
  return parseJson(core.managed_roots(), 'managed roots');
}

/** `begin_scan` channel: validated scan plan. */
export function routeBeginScan(core: OwnerWorkerCore, root: unknown): unknown {
  if (!Number.isSafeInteger(root) || (root as number) <= 0) {
    throw new Error(`Invalid scan root id: ${String(root)}`);
  }
  return parseJson(core.begin_scan(BigInt(root as number)), 'scan plan');
}

/** `cancel_scan` channel: acknowledgement only. */
export function routeCancelScan(core: OwnerWorkerCore, token: unknown): null {
  if (typeof token !== 'string' || token.length === 0) throw new Error('Invalid scan token');
  core.cancel_scan(token);
  return null;
}

/** `finish_scan` channel: validated scan summary via catalog `finish_scan`. */
export function routeFinishScan(core: OwnerWorkerCore, token: unknown, request: string): unknown {
  if (typeof token !== 'string' || token.length === 0) throw new Error('Invalid scan token');
  const raw = core.catalog_request(JSON.stringify({ kind: 'finish_scan', token }), request);
  const outcome = parseJson(raw, 'catalog finish outcome') as { scan?: unknown };
  // `finish_scan` returns a full catalog outcome; the summary is the gate.
  if (outcome && typeof outcome === 'object' && 'scan' in outcome) {
    validateCatalogOutcome(outcome);
    const scan = (outcome as { scan: unknown }).scan;
    if (scan === null || scan === undefined) throw new Error('Invalid finish_scan result: missing scan summary');
    validateScanSummary(scan as never);
    return scan;
  }
  validateScanSummary(outcome as never);
  return outcome;
}

/** `restore` channel: validated `QueueLoad` or null. */
export function routeRestore(core: OwnerWorkerCore): unknown {
  const raw = core.restore();
  const load = parseJson(raw, 'restore load');
  if (load !== null) validateQueueLoad(load as never);
  return load;
}

/** Parse and validate a core snapshot for publication. */
export function routeSnapshot(core: OwnerWorkerCore): unknown {
  return parseJson(core.snapshot(), 'snapshot');
}
