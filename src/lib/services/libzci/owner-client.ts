import { get } from 'svelte/store';
import { EngineRequestTable } from './runtime';
import {
  makeQueueRequestId,
  serializeQueueCommand,
  validateQueueRequestId
} from './queue-commands';
import { makeDurableRequestId } from './durable-request';
import { validateQueueLoad, type QueueLoadLike } from './source-registry';
import { serializeCatalogCommand, type CoreCatalogCommand } from './catalog-commands';
import { buildCatalogQuery, serializeCatalogQuery, type CoreCatalogQuery } from './catalog-query';
import {
  validateCatalogGroupBy,
  validateCatalogGroupPage,
  type CoreCatalogGroupBy,
  type CoreCatalogGroupPage
} from './catalog-groups';
import {
  sortCoreBookmarks,
  validateBookmarkTarget,
  validateCoreBookmark,
  type CoreBookmark
} from './bookmarks';
import { validateImageSequence, type CoreImageSequence } from './image-sequence';
import { validateEncodedArtwork, type CoreEncodedArtwork } from './artwork-job';
import { validateRenditionResult, type CoreRenditionResult } from './rendition-job';
import { buildRenditionRequest, type CoreRenditionKind } from './rendition-request';
import { validateLyricsDocument, type CoreLyricsDocument } from './lyrics-document';
import { validateScanObservation, type CoreScanObservation } from './scan-observation';
import { buildIngestRequest } from './ingest-request';
import { buildAddRootRequest } from './add-root-request';
import { buildAddFilesRequest } from './add-files-request';
import {
  SCAN_MAX_ID,
  SCAN_MAX_TOKEN,
  validateManagedRoot,
  validateScanPlan,
  validateScanSummary,
  type CoreManagedRoot,
  type CoreScanPlan,
  type CoreScanSettings,
  type CoreScanSummary
} from './scan-roots';
import type { CoreQueueCommand } from './queue-commands';
import type { CoreQueueFacade } from './queue-facade';
import type { CoreCatalogFacade } from './catalog-facade';
import { validateCatalogPage, type CoreCatalogPage } from './catalog-snapshot';
import { validateCatalogOutcome, validateProfileOutcome } from './profile-protocol';
import { validateQueueSnapshot, type CoreProfileQueueState } from './queue-snapshot';

/**
 * Minimal owner-client for the future Svelte profile owner worker.
 *
 * The worker will own `WebProfile` + `WebEngine` (OPFS/SQLite, capabilities,
 * checkpoints) behind a Web-Lock + BroadcastChannel single-owner protocol
 * (see the crude `browser-runtime`/`engine-worker`). This client pins the
 * document-side wire before any worker file exists:
 *
 * - `queue(command)` posts `{type:'queue', command, request}` with a bounded
 *   durable id (`${uuid}/${scope}` before the first snapshot,
 *   `${revision}:${uuid}/${scope}` after, enabling core receipt-age checks)
 *   and multiplexes the `result` through the shared `EngineRequestTable`.
 * - `catalog(command)` posts `{type:'catalog', command, request}` for core
 *   catalog mutations (favorite/rate/bookmark/remove, plus `add` built by
 *   `buildAddMediaCommand` and root commands) through the same table.
 *   Worker-owned `finish_scan` stays on the `finishScan` helper.
 * - `queryCatalog(query)` posts `{type:'catalog_query', query, request}` and
 *   feeds the returned page into the read-only catalog facade (newer
 *   revisions win). Rows are projected to the facade's snapshot subset
 *   (identity, display path, metadata, facts, source references).
 * - `queryCatalogAll(base, revision)` walks the same channel across offsets
 *   (revision pinned, sequential) and feeds one merged page to the facade,
 *   so collections past one 500-row page still reach the panels.
 * - `queryGroups(by, query)` posts `{type:'catalog_groups', by, query,
 *   request}` and validates the returned group page. No groups facade exists
 *   yet; callers render from the returned page.
 * - `queryBookmarks(media, subsong)` posts `{type:'bookmarks', media,
 *   subsong, request}` and validates/sorts the returned rows in core order.
 * - `queryImageSequence(query)` posts `{type:'image_sequence', query,
 *   request}` and validates the returned captured sequence. No image facade
 *   exists yet; callers render from the returned sequence.
 * - `queryLyrics(media)` posts `{type:'lyrics', media, request}` and
 *   validates the returned transient document (`null` when the entry
 *   carries none).
 * - `queryArtwork(media)` posts `{type:'artwork', media, request}` and
 *   validates the returned encoded payload (`null` when the entry carries
 *   no cover).
 * - `queryRendition(media, kind, maxEdge)` posts `{type:'rendition', media,
 *   kind, max_edge, request}` and validates the returned PNG result.
 * - `queryRoots()` posts `{type:'roots', request}` and validates the
 *   returned managed roots. `beginScan(root)` posts `{type:'begin_scan',
 *   root, request}` and validates the returned scan plan.
 *   `cancelScan(token)` posts `{type:'cancel_scan', token, request}`;
 *   `finishScan(token)` posts `{type:'finish_scan', token, request}` and
 *   validates the returned summary. Staging, enumeration, and reconciliation
 *   belong to the future scan slice.
 * - `handleMessage` routes `snapshot` into the read-only queue facade
 *   (newer revisions win), tracks the `access` string and `scan` observation
 *   with `onAccess`/`onScan` callbacks, and routes `result`/`error` into
 *   pending requests.
 *
 * Budgets mirror the crude owner: at most 32 in-flight requests shared by
 * all channels. Transport/materialization remain open A2 work.
 * `ingest` carries `File`/handle objects and `addRoot` carries one directory handle;
 * no other method touches handles or audio nodes (structured cloning).
 */

export const OWNER_MAX_IN_FLIGHT = 32;

/**
 * Upper bound on pages per multi-page catalog read (128 × 500 rows). Totals
 * are owner-reported, so an unbounded loop would chase a lying total
 * forever; the read stops early here and the panels render what landed.
 */
export const CATALOG_ALL_MAX_PAGES = 128;

/** Validated page size for a catalog read (1..500, mirroring the query bounds). */
function validatedPageLimit(base: CoreCatalogQuery): number {
  return buildCatalogQuery(base).limit;
}

function validateScanToken(token: string): void {
  if (typeof token !== 'string' || token.length === 0 || token.length > SCAN_MAX_TOKEN || token.includes('\0')) {
    throw new Error('Invalid scan token: expected 1..128 chars without NUL');
  }
}

export interface CoreProfileOutcome {
  duplicate: boolean;
  appended: number[];
  revision: number;
  load: {
    occurrence: number;
    source: { key: string; kind: string; locator: string; display_path: string };
    position_seconds: number;
    subsong: number | null;
    autoplay: boolean;
  } | null;
  stop: boolean;
}

/** Ingest result: the validated worker outcome plus the filed key namespace. */
export interface CoreIngestResult {
  readonly outcome: CoreProfileOutcome;
  readonly request: string;
}

export interface CoreCatalogOutcome {
  duplicate: boolean;
  revision: number;
  media: number[];
  bookmark: number | null;
  root: number | null;
  scan: { root: number; entries: number; added: number; removed: number } | null;
}

export type OwnerOutgoingMessage =
  | {
      type: 'queue';
      command: CoreQueueCommand;
      request: string;
    }
  | {
      type: 'catalog';
      command: CoreCatalogCommand;
      request: string;
    }
  | {
      type: 'catalog_query';
      query: CoreCatalogQuery;
      request: string;
    }
  | {
      type: 'catalog_groups';
      by: CoreCatalogGroupBy;
      query: CoreCatalogQuery;
      request: string;
    }
  | {
      type: 'bookmarks';
      media: number;
      subsong: number | null;
      request: string;
    }
  | {
      type: 'image_sequence';
      query: CoreCatalogQuery;
      request: string;
    }
  | {
      type: 'lyrics';
      media: number;
      request: string;
    }
  | {
      type: 'artwork';
      media: number;
      request: string;
    }
  | {
      type: 'rendition';
      media: number;
      kind: CoreRenditionKind;
      max_edge: number;
      request: string;
    }
  | {
      type: 'roots';
      request: string;
    }
  | {
      type: 'add_root';
      handle: unknown;
      settings: CoreScanSettings;
      request: string;
    }
  | {
      type: 'add_files';
      files: File[];
      handles: unknown[];
      verify_unknown: boolean;
      request: string;
    }
  | {
      type: 'begin_scan';
      root: number;
      request: string;
    }
  | {
      type: 'cancel_scan';
      token: string;
      request: string;
    }
  | {
      type: 'finish_scan';
      token: string;
      request: string;
    }
  | {
      type: 'ingest';
      files: File[];
      handles: unknown[];
      open: boolean;
      request: string;
    }
  | {
      type: 'restore';
      request: string;
    }
  | {
      type: 'attach';
      control: unknown;
      decode: unknown;
      rate: number;
      latency: number;
    }
  | {
      type: 'context';
      state: 'running' | 'suspended' | 'closed';
      request?: string;
    }
  | {
      type: 'ack';
    }
  | {
      type: 'output-error';
      detail: string;
    }
  | {
      type: 'close';
      request?: string;
    };

export type OwnerIncomingMessage =
  | { type: 'snapshot'; profile: CoreProfileQueueState; access?: string; scan?: CoreScanObservation }
  | { type: 'result'; request: string; value?: unknown; error?: string }
  | { type: 'error'; detail: string; kind?: string };

export interface OwnerClientOptions {
  post: (message: OwnerOutgoingMessage) => void;
  queueFacade?: CoreQueueFacade;
  catalogFacade?: CoreCatalogFacade;
  onError?: (error: Error) => void;
  onAccess?: (access: string) => void;
  onScan?: (scan: CoreScanObservation) => void;
}

export class CoreOwnerClient {
  readonly #post: (message: OwnerOutgoingMessage) => void;
  readonly #queueFacade?: CoreQueueFacade;
  readonly #catalogFacade?: CoreCatalogFacade;
  readonly #onError?: (error: Error) => void;
  readonly #onAccess?: (access: string) => void;
  readonly #onScan?: (scan: CoreScanObservation) => void;
  readonly #table = new EngineRequestTable();
  #access = '';
  #scan: CoreScanObservation | null = null;

  constructor(options: OwnerClientOptions) {
    this.#post = options.post;
    this.#queueFacade = options.queueFacade;
    this.#catalogFacade = options.catalogFacade;
    this.#onError = options.onError;
    this.#onAccess = options.onAccess;
    this.#onScan = options.onScan;
  }

  get pending(): number {
    return this.#table.size;
  }

  /** Latest owner access string (`''` before the first snapshot). */
  get access(): string {
    return this.#access;
  }

  /** Latest scan observation (`null` before the first snapshot carrying one). */
  get scan(): CoreScanObservation | null {
    return this.#scan;
  }

  /**
   * New request id: revision-prefixed once a profile snapshot has been
   * observed (enabling core receipt-age checks), prefix-less before that.
   * Both shapes satisfy the `1..256 chars` bound and end with `/scope`.
   */
  #newRequest(scope: string): string {
    const revision = this.#queueFacade ? get(this.#queueFacade.revision) : null;
    const request = revision === null ? makeQueueRequestId(scope) : makeDurableRequestId(revision, scope);
    validateQueueRequestId(request);
    return request;
  }

  #issue<T>(type: 'queue' | 'catalog', command: CoreQueueCommand | CoreCatalogCommand, scope: string): Promise<T> {
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    const request = this.#newRequest(scope);
    if (type === 'queue') serializeQueueCommand(command as CoreQueueCommand);
    else serializeCatalogCommand(command as CoreCatalogCommand);
    // Post before registering: a throwing transport leaves no orphaned
    // request behind (results always arrive asynchronously later).
    this.#post({ type, command, request } as OwnerOutgoingMessage);
    const pending = new Promise<T>((resolve, reject) => {
      this.#table.add(request, {
        resolve: (value) => resolve(value as T),
        reject
      });
    });
    return pending;
  }

  /**
   * Issue a core queue command. Throws synchronously when more than 32
   * requests are already in flight so a stalled owner cannot grow an
   * unbounded queue. The returned outcome is validated before it reaches
   * callers (validation failures reject the promise).
   */
  queue(command: CoreQueueCommand, scope = 'queue'): Promise<CoreProfileOutcome> {
    return this.#issue<CoreProfileOutcome>('queue', command, scope).then((outcome) => {
      validateProfileOutcome(outcome);
      return outcome;
    });
  }

  /**
   * Issue a core catalog mutation (favorite/rate/bookmark/remove, `add`,
   * root commands). Shares the 32-request budget with the queue channel
   * (synchronous overflow throw). The returned outcome is validated before
   * it reaches callers.
   */
  catalog(command: CoreCatalogCommand, scope = 'catalog'): Promise<CoreCatalogOutcome> {
    return this.#issue<CoreCatalogOutcome>('catalog', command, scope).then((outcome) => {
      validateCatalogOutcome(outcome);
      return outcome;
    });
  }

  /**
   * Query core bookmarks for one media/subson and validate/sort the rows.
   * Shares the 32-request budget with all other channels.
   */
  async queryBookmarks(
    media: number,
    subsong: number | null | undefined,
    scope = 'bookmarks'
  ): Promise<CoreBookmark[]> {
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    const normalizedSubsong = subsong ?? null;
    validateBookmarkTarget(media, normalizedSubsong);
    const request = this.#newRequest(scope);
    this.#post({ type: 'bookmarks', media, subsong: normalizedSubsong, request });
    const pending = new Promise<CoreBookmark[]>((resolve, reject) => {
      this.#table.add(request, {
        resolve: (value) => resolve(value as CoreBookmark[]),
        reject
      });
    });
    const rows = await pending;
    if (!Array.isArray(rows)) throw new Error('Invalid bookmarks result: expected an array');
    for (const row of rows) validateCoreBookmark(row);
    return sortCoreBookmarks(rows);
  }

  /**
   * Query managed scan roots and validate each row.
   * Shares the 32-request budget with all other channels.
   */
  async queryRoots(scope = 'roots'): Promise<CoreManagedRoot[]> {
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    const request = this.#newRequest(scope);
    this.#post({ type: 'roots', request });
    const pending = new Promise<CoreManagedRoot[]>((resolve, reject) => {
      this.#table.add(request, {
        resolve: (value) => resolve(value as CoreManagedRoot[]),
        reject
      });
    });
    const roots = await pending;
    if (!Array.isArray(roots)) throw new Error('Invalid roots result: expected an array');
    for (const root of roots) validateManagedRoot(root);
    return roots;
  }

  /**
   * Stage one picked directory handle worker-side and create its managed root.
   * Shares the 32-request budget with all other channels.
   */
  async addRoot(
    handle: unknown,
    settings: Partial<CoreScanSettings> | CoreScanSettings = {},
    scope = 'add_root'
  ): Promise<CoreCatalogOutcome> {
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    const built = buildAddRootRequest(handle, settings, this.#newRequest(scope));
    this.#post({ type: 'add_root', handle: built.handle, settings: built.settings, request: built.request });
    const pending = new Promise<CoreCatalogOutcome>((resolve, reject) => {
      this.#table.add(built.request, {
        resolve: (value) => resolve(value as CoreCatalogOutcome),
        reject
      });
    });
    const outcome = await pending;
    validateCatalogOutcome(outcome);
    return outcome;
  }

  /**
   * Probe picked files worker-side and add them to the catalog.
   * Plain batches stay ephemeral; handle-backed batches become restorable
   * browser_handle sources. Shares the 32-request budget with all other
   * channels.
   */
  async addFiles(
    files: File[],
    handles: unknown[] = [],
    verifyUnknown = true,
    scope = 'add_files'
  ): Promise<CoreCatalogOutcome> {
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    const built = buildAddFilesRequest(files, handles, verifyUnknown, this.#newRequest(scope));
    this.#post({ type: 'add_files', files: built.files, handles: built.handles, verify_unknown: built.verifyUnknown, request: built.request });
    const pending = new Promise<CoreCatalogOutcome>((resolve, reject) => {
      this.#table.add(built.request, {
        resolve: (value) => resolve(value as CoreCatalogOutcome),
        reject
      });
    });
    const outcome = await pending;
    validateCatalogOutcome(outcome);
    return outcome;
  }

  /**
   * Begin a managed scan and validate the returned plan.
   * Shares the 32-request budget with all other channels.
   */
  async beginScan(root: number, scope = 'begin_scan'): Promise<CoreScanPlan> {
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    if (!Number.isSafeInteger(root) || root <= 0 || root > SCAN_MAX_ID) {
      throw new Error(`Invalid scan root id: ${String(root)}`);
    }
    const request = this.#newRequest(scope);
    this.#post({ type: 'begin_scan', root, request });
    const pending = new Promise<CoreScanPlan>((resolve, reject) => {
      this.#table.add(request, {
        resolve: (value) => resolve(value as CoreScanPlan),
        reject
      });
    });
    const plan = await pending;
    validateScanPlan(plan);
    return plan;
  }

  /**
   * Cancel a managed scan. Resolves when the worker acknowledges; scan
   * staging is rolled back by core and prior Library state is preserved.
   * Shares the 32-request budget with all other channels.
   */
  async cancelScan(token: string, scope = 'cancel_scan'): Promise<void> {
    validateScanToken(token);
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    const request = this.#newRequest(scope);
    this.#post({ type: 'cancel_scan', token, request });
    const pending = new Promise<void>((resolve, reject) => {
      this.#table.add(request, {
        resolve: () => resolve(),
        reject
      });
    });
    await pending;
  }

  /**
   * Finish a managed scan and validate the returned summary. Only a
   * successfully scanned root reconciles; cancelled/failed scans never erase
   * prior Library state. Shares the 32-request budget with all channels.
   */
  async finishScan(token: string, scope = 'finish_scan'): Promise<CoreScanSummary> {
    validateScanToken(token);
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    const request = this.#newRequest(scope);
    this.#post({ type: 'finish_scan', token, request });
    const pending = new Promise<CoreScanSummary>((resolve, reject) => {
      this.#table.add(request, {
        resolve: (value) => resolve(value as CoreScanSummary),
        reject
      });
    });
    const summary = await pending;
    validateScanSummary(summary);
    return summary;
  }

  /**
   * Ingest files through the owner worker. Genuine `File` objects (and
   * parallel genuine handles when the picker provided them) are posted for
   * structured cloning; the worker stages capability keys, probes, commits,
   * and completes handles. Plain batches become `ephemeral`; handle batches
   * become `browser_handle`. Resolves with the queue outcome plus the core
   * request id, which namespaces the worker-assigned source keys
   * (`${request}/${index}`) so the document can register its files for later
   * restores; restores the current load when the worker reports one. Shares
   * the 32-request budget. This is the only client method that carries `File`
   * objects.
   */
  async ingest(
    files: File[],
    handles: unknown[] = [],
    open = true,
    scope = 'ingest'
  ): Promise<CoreIngestResult> {
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    const built = buildIngestRequest(files, handles, open, this.#newRequest(scope));
    this.#post({ type: 'ingest', files: built.files, handles: built.handles, open: built.open, request: built.request });
    const pending = new Promise<CoreProfileOutcome>((resolve, reject) => {
      this.#table.add(built.request, {
        resolve: (value) => resolve(value as CoreProfileOutcome),
        reject
      });
    });
    const outcome = await pending;
    validateProfileOutcome(outcome);
    return { outcome, request: built.request };
  }

  /**
   * Restore the current queue load (cold start, reload, owner handoff).
   * Resolves with the `QueueLoad` to materialize, or `null` when there is
   * no current occurrence. Feed the load to `resolveQueuePlayback` with the
   * source registry; a `null` file means `access-required`. Shares the
   * 32-request budget with all other channels.
   */
  async restore(scope = 'restore'): Promise<QueueLoadLike | null> {
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    const request = this.#newRequest(scope);
    this.#post({ type: 'restore', request });
    const pending = new Promise<QueueLoadLike | null>((resolve, reject) => {
      this.#table.add(request, {
        resolve: (value) => resolve(value as QueueLoadLike | null),
        reject
      });
    });
    const load = await pending;
    if (load !== null) validateQueueLoad(load);
    return load;
  }

  /**
   * Attach output ports and rate/latency after AudioContext creation.
   * Fire-and-forget: the worker acknowledges through snapshots, not results.
   * Ports are passed through for structured cloning; only their presence and
   * the numeric rate/latency are validated here.
   */
  attach(control: unknown, decode: unknown, rate: number, latency: number): void {
    if (typeof control !== 'object' || control === null) {
      throw new Error('Invalid attach control port: expected an object');
    }
    if (typeof decode !== 'object' || decode === null) {
      throw new Error('Invalid attach decode port: expected an object');
    }
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
      throw new Error(`Invalid attach rate: ${String(rate)}`);
    }
    if (typeof latency !== 'number' || !Number.isFinite(latency) || latency < 0) {
      throw new Error(`Invalid attach latency: ${String(latency)}`);
    }
    this.#post({ type: 'attach', control, decode, rate, latency });
  }

  /**
   * Forward AudioContext state (`running`/`suspended`/`closed`) so the worker
   * can suspend/resume output without dropping the session. Fire-and-forget.
   */
  notifyContextState(state: 'running' | 'suspended' | 'closed'): void {
    if (state !== 'running' && state !== 'suspended' && state !== 'closed') {
      throw new Error(`Invalid context state: ${String(state)}`);
    }
    this.#post({ type: 'context', state });
  }

  /**
   * Acknowledge a snapshot so the worker can coalesce the next one.
   * Fire-and-forget; unknown or duplicate acks are harmless worker-side.
   */
  acknowledge(): void {
    this.#post({ type: 'ack' });
  }

  /**
   * Report an output/worklet failure to the worker so it can fail the session
   * instead of stalling silently. Fire-and-forget.
   */
  reportOutputError(detail: string): void {
    if (typeof detail !== 'string' || detail.length === 0) {
      throw new Error('Invalid output-error detail: expected non-empty string');
    }
    this.#post({ type: 'output-error', detail });
  }

  /**
   * Query a captured core image sequence and validate it.
   * Shares the 32-request budget with all other channels.
   */
  async queryImageSequence(
    query: CoreCatalogQuery,
    scope = 'image_sequence'
  ): Promise<CoreImageSequence> {
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    const request = this.#newRequest(scope);
    serializeCatalogQuery(query);
    this.#post({ type: 'image_sequence', query, request });
    const pending = new Promise<CoreImageSequence>((resolve, reject) => {
      this.#table.add(request, {
        resolve: (value) => resolve(value as CoreImageSequence),
        reject
      });
    });
    const sequence = await pending;
    validateImageSequence(sequence);
    return sequence;
  }

  /**
   * Read one media entry's lyric document (`null` when it carries none).
   * Results stay transient and never enter queue/catalog records. Shares the
   * 32-request budget with all other channels.
   */
  async queryLyrics(media: number, scope = 'lyrics'): Promise<CoreLyricsDocument | null> {
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    if (!Number.isSafeInteger(media) || media <= 0) {
      throw new Error(`Invalid lyric media: ${String(media)}`);
    }
    const request = this.#newRequest(scope);
    this.#post({ type: 'lyrics', media, request });
    const pending = new Promise<CoreLyricsDocument | null>((resolve, reject) => {
      this.#table.add(request, {
        resolve: (value) => resolve(value as CoreLyricsDocument | null),
        reject
      });
    });
    const document = await pending;
    if (document !== null) validateLyricsDocument(document);
    return document;
  }

  /**
   * Read one media entry's encoded artwork (`null` when it carries no
   * cover). Payloads stay transient and never enter queue/catalog records.
   * Shares the 32-request budget with all other channels.
   */
  async queryArtwork(media: number, scope = 'artwork'): Promise<CoreEncodedArtwork | null> {
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    if (!Number.isSafeInteger(media) || media <= 0) {
      throw new Error(`Invalid artwork media: ${String(media)}`);
    }
    const request = this.#newRequest(scope);
    this.#post({ type: 'artwork', media, request });
    const pending = new Promise<CoreEncodedArtwork | null>((resolve, reject) => {
      this.#table.add(request, {
        resolve: (value) => resolve(value as CoreEncodedArtwork | null),
        reject
      });
    });
    const artwork = await pending;
    if (artwork !== null) validateEncodedArtwork(artwork);
    return artwork;
  }

  /**
   * Render one media entry's bounded PNG rendition. Results stay transient
   * and never enter queue/catalog records. Shares the 32-request budget
   * with all other channels.
   */
  async queryRendition(
    media: number,
    kind: CoreRenditionKind,
    maxEdge: number,
    scope = 'rendition'
  ): Promise<CoreRenditionResult> {
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    if (!Number.isSafeInteger(media) || media <= 0) {
      throw new Error(`Invalid rendition media: ${String(media)}`);
    }
    const job = buildRenditionRequest(kind, maxEdge);
    const request = this.#newRequest(scope);
    this.#post({ type: 'rendition', media, kind: job.kind, max_edge: job.spec.max_edge, request });
    const pending = new Promise<CoreRenditionResult>((resolve, reject) => {
      this.#table.add(request, {
        resolve: (value) => resolve(value as CoreRenditionResult),
        reject
      });
    });
    const result = await pending;
    validateRenditionResult(result);
    return result;
  }

  /**
   * Query core catalog groups and validate the returned page.
   * Shares the 32-request budget with all other channels.
   */
  async queryGroups(
    by: CoreCatalogGroupBy,
    query: CoreCatalogQuery,
    scope = 'catalog_groups'
  ): Promise<CoreCatalogGroupPage> {
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    const request = this.#newRequest(scope);
    validateCatalogGroupBy(by);
    serializeCatalogQuery(query);
    this.#post({ type: 'catalog_groups', by, query, request });
    const pending = new Promise<CoreCatalogGroupPage>((resolve, reject) => {
      this.#table.add(request, {
        resolve: (value) => resolve(value as CoreCatalogGroupPage),
        reject
      });
    });
    const page = await pending;
    validateCatalogGroupPage(page);
    return page;
  }

  /**
   * Query a core catalog page, validate it, and feed it to the catalog
   * facade. Shares the 32-request budget with all other channels.
   */
  async queryCatalog(query: CoreCatalogQuery, scope = 'catalog_query'): Promise<CoreCatalogPage> {
    const page = await this.#requestCatalogPage(query, scope);
    this.#catalogFacade?.pushObservation(page);
    return page;
  }

  /**
   * Read one bounded library collection across pages and feed the merged
   * page to the catalog facade once. The main-window library/favorites
   * panels render a single 500-row page, so libraries past one page would
   * silently lose tracks from panels, search, and grouping; this walks
   * offsets until the rows run out or the total lands (revision pinned on
   * every request, so a mid-read mutation rejects through the core
   * stale-query guard and the caller retries on the next revision like any
   * other refresh failure). Requests stay sequential (one in flight), and
   * the page cap backstops owner-reported totals.
   */
  async queryCatalogAll(
    base: CoreCatalogQuery,
    revision: number,
    scope = 'catalog_query_all'
  ): Promise<CoreCatalogPage> {
    if (!Number.isSafeInteger(revision) || revision < 0) {
      throw new Error(`Invalid catalog revision: ${String(revision)}`);
    }
    const first = await this.#requestCatalogPage({ ...base, offset: 0, revision }, scope);
    if (first.revision !== revision) {
      throw new Error(`Catalog revision moved during paged read: ${first.revision} !== ${revision}`);
    }
    const limit = validatedPageLimit(base);
    const pages = [first];
    let accumulated = first.rows.length;
    while (
      accumulated < first.total &&
      pages.length < CATALOG_ALL_MAX_PAGES &&
      pages[pages.length - 1]!.rows.length === limit
    ) {
      const next = await this.#requestCatalogPage({ ...base, offset: accumulated, revision }, scope);
      if (next.revision !== revision) {
        throw new Error(`Catalog revision moved during paged read: ${next.revision} !== ${revision}`);
      }
      pages.push(next);
      accumulated += next.rows.length;
    }
    const merged: CoreCatalogPage = {
      revision,
      total: first.total,
      rows: pages.flatMap((page) => page.rows)
    };
    validateCatalogPage(merged);
    this.#catalogFacade?.pushObservation(merged);
    return merged;
  }

  /** Raw page request without facade delivery (shared by single- and multi-page reads). */
  async #requestCatalogPage(query: CoreCatalogQuery, scope: string): Promise<CoreCatalogPage> {
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    const request = this.#newRequest(scope);
    serializeCatalogQuery(query);
    this.#post({ type: 'catalog_query', query, request });
    const pending = new Promise<CoreCatalogPage>((resolve, reject) => {
      this.#table.add(request, {
        resolve: (value) => resolve(value as CoreCatalogPage),
        reject
      });
    });
    const page = await pending;
    validateCatalogPage(page);
    return page;
  }

  /** Route one owner-worker message. Unknown result ids stay harmless. */
  handleMessage(message: OwnerIncomingMessage): void {
    if (message.type === 'snapshot') {
      validateQueueSnapshot(message.profile);
      this.#queueFacade?.pushObservation(message.profile);
      if (typeof message.access === 'string') {
        this.#access = message.access;
        this.#onAccess?.(message.access);
      }
      if (message.scan !== undefined) {
        validateScanObservation(message.scan);
        this.#scan = message.scan;
        this.#onScan?.(message.scan);
      }
      return;
    }
    if (message.type === 'result') {
      if (message.error !== undefined) {
        this.#table.reject(message.request, new Error(message.error));
      } else {
        this.#table.resolve(message.request, message.value);
      }
      return;
    }
    if (message.type === 'error') {
      this.#onError?.(new Error(message.detail));
    }
  }

  /**
   * Forward a follower's owner message through the local worker, preserving
   * the follower's core `request` id for `WebProfile.request` idempotency
   * across handoff. Rejects when the budget is exhausted; throwing transports
   * leave no orphaned entry (post runs before registering). Returns the raw
   * worker result (per-channel validation stays caller-side, since followers
   * revalidate in their method continuations).
   */
  forward(message: OwnerOutgoingMessage): Promise<unknown> {
    const request = (message as { request?: unknown }).request;
    if (typeof request !== 'string') {
      throw new Error('Invalid forwarded message: missing request id');
    }
    validateQueueRequestId(request);
    if (this.#table.size >= OWNER_MAX_IN_FLIGHT) {
      throw new Error('Owner request budget exhausted: 32 in-flight owner requests');
    }
    this.#post(message);
    const pending = new Promise<unknown>((resolve, reject) => {
      this.#table.add(request, {
        resolve: (value) => resolve(value as unknown),
        reject
      });
    });
    return pending;
  }

  /**
   * Close the owner binding: notify the worker so it can release ports and
   * locks, then reject every outstanding request locally. Fire-and-forget
   * worker notification; local rejection carries the reason.
   */
  close(reason = 'libzci owner closed'): void {
    try {
      this.#post({ type: 'close' });
    } catch {
      // Terminating below still releases local requests.
    }
    this.#table.rejectAll(new Error(reason));
  }
}
