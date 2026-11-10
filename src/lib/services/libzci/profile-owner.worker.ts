/// <reference lib="webworker" />
import initWasm, {
  image_cache_key,
  image_cache_plan,
  image_metadata,
  known_extension,
  normalize_metadata
} from '../../../../libzci/generated/libzci_web.js';
import { validateDocumentMessage, validateResultPayload } from './profile-protocol';
import { validateProfileName } from './profile-names';
import { openSvelteProfile } from './profile-storage';
import { SvelteCapabilities, SvelteCapabilityStaging, type SvelteDirectoryHandle } from './profile-capabilities';
import { idleScanObservation, type CoreScanObservation } from './scan-observation';
import { runWorkerScan } from './scan-worker-adapters';
import { ScanProbePool } from './scan-probe';
import { LyricsJobPool } from './lyrics-job';
import { ArtworkJobPool } from './artwork-job';
import { RenditionJobPool, validateRenditionResult, type CoreRenditionResult } from './rendition-job';
import { buildRenditionRequest, type CoreRenditionKind } from './rendition-request';
import {
  RENDITION_CACHE_BYTES,
  RENDITION_CACHE_ENTRIES,
  SvelteRenditionCache
} from './rendition-cache';
import { clearLaunchQueue, launchRootIds, nextLaunchRoot } from './scan-launch';
import { buildScanSettings } from './scan-roots';
import { buildStagedRootCommand } from './add-root-request';
import { validateAddFilesRequest } from './add-files-request';
import { buildCatalogAddFiles } from './catalog-add-files';
import { PendingInitQueue } from './pending-init';
import { validateCatalogPage, type CoreCatalogPage } from './catalog-snapshot';
import type { CoreManagedRoot, CoreScanPlan, CoreScanSummary } from './scan-roots';
import type { ScanEnumDirectoryHandle, ScanEnumFileHandle } from './scan-enumeration';
import type { ScanRunFileHandle } from './scan-run';
import {
  routeBeginScan,
  routeBookmarks,
  routeCancelScan,
  routeCatalogGroups,
  routeCatalogQuery,
  routeCatalogRequest,
  routeFinishScan,
  routeImageSequence,
  routeQueueRequest,
  routeRestore,
  routeRoots,
  type OwnerWorkerCore
} from './profile-owner-handlers';

/**
 * Live Svelte profile owner worker (scan execution live, no AudioContext).
 *
 * Owns one `WebProfile` (OPFS/SQLite via `profile-storage.ts`), one
 * `SvelteCapabilities` registry, live `File` map, staging refcounts, a
 * facts-only probe pool, and the launch queue behind the pinned `izci-v1`
 * names. `begin_scan` enumerates the staged directory, probes files through
 * pooled `scan-probe.worker.ts` children, normalizes metadata with generated
 * WASM, stages `MediaInput` batches, and finishes through core; launch roots
 * drain automatically. On-demand lyric documents, encoded artwork, and
 * bounded PNG renditions (separate revision-keyed cache) resolve media ids
 * to live files and read through pooled job workers (transient, never
 * persisted). Documents talk to it only through the 22-channel
 * `profile-protocol.ts` envelope; snapshots publish `{profile, access,
 * scan}` for the document `CoreOwnerClient`.
 *
 * Transport attachment (`attach`/`context`) lands
 * next; materialization (`QueueLoad` → transport) stays
 * document-side via `resolveQueuePlayback`. Nothing here touches Svelte
 * stores or the audio graph directly.
 */

type CoreProfile = OwnerWorkerCore & {
  snapshot(): string;
  stage_scan?(token: string, media: string): bigint;
  references_browser_capability?(locator: string): boolean;
  references_source?(key: string): boolean;
};

let core: CoreProfile | null = null;
let handles: SvelteCapabilities | null = null;
const files = new Map<string, File>();
const staging = new SvelteCapabilityStaging();
let access = '';
let scan: CoreScanObservation = idleScanObservation();
let profileName = '';

interface ActiveScan {
  token: string;
  root: number;
  cancelled: boolean;
  pool: ScanProbePool | null;
  staged: Set<string>;
}

let activeScan: ActiveScan | null = null;
let launchQueue: number[] = [];
let lyricPool: LyricsJobPool | null = null;
let artworkPool: ArtworkJobPool | null = null;
let renditionPool: RenditionJobPool | null = null;
let renditionCache: SvelteRenditionCache | null = null;
let wasmReady = false;
// Requests arriving before profile-init completes (election settles faster
// than WASM + OPFS reopen on cold boot). Drained in order on ready.
const pendingInit = new PendingInitQueue();

async function ensureWasm(): Promise<void> {
  if (!wasmReady) {
    await initWasm();
    wasmReady = true;
  }
}

/** Supersede the active run (pool close rejects in-flight probes). */
function stopActiveScan(rollback: boolean): void {
  const active = activeScan;
  activeScan = null;
  if (!active) return;
  active.cancelled = true;
  try {
    active.pool?.close();
  } catch {
    // Best effort.
  }
  if (rollback) {
    // Core clears same-root jobs on begin, but cross-root orphans would leak
    // TEMP staging toward the 8-job budget — roll them back best-effort.
    try {
      if (core) routeCancelScan(core, active.token);
    } catch {
      // Best effort: the connection drop cleans TEMP staging anyway.
    }
  }
  staging.release(active.staged);
}

function isLiveKey(key: string): boolean {
  try {
    return (
      (core as CoreProfile | null)?.references_browser_capability?.(key) === true ||
      (core as CoreProfile | null)?.references_source?.(key) === true
    );
  } catch {
    return true;
  }
}

function asScanDirectory(handle: SvelteDirectoryHandle): ScanEnumDirectoryHandle {
  return {
    kind: 'directory',
    name: handle.name,
    async *values(): AsyncGenerator<ScanEnumFileHandle | ScanEnumDirectoryHandle> {
      for await (const entry of handle.values()) {
        if (entry.kind === 'file') yield entry as unknown as ScanRunFileHandle;
        else yield asScanDirectory(entry as SvelteDirectoryHandle);
      }
    }
  };
}

/**
 * Resolve a catalog media id to its live `File` for transient jobs (lyrics,
 * artwork, renditions). Handle-backed sources resolve through capabilities
 * (permission-checked); ephemeral sources resolve through the live file map.
 * Failures carry `{kind, detail}` for access mapping.
 */
async function resolveJobRow(media: number): Promise<CoreCatalogPage['rows'][number]> {
  if (!core || !handles) throw new Error('Profile is not initialized');
  const page = routeCatalogQuery(core, { collection: 'all', media, limit: 1 }) as CoreCatalogPage;
  validateCatalogPage(page);
  const row = page.rows[0];
  if (!row) throw new Error('Unknown media');
  return row;
}

async function resolveJobFile(media: number): Promise<File> {
  if (!handles) throw new Error('Profile is not initialized');
  const row = await resolveJobRow(media);
  if (row.source.kind === 'browser_handle') return handles.resolve(row.source.locator);
  const file = files.get(row.source.key);
  if (!file) throw Object.assign(new Error('Media source is not currently accessible'), { kind: 'access-required' });
  return file;
}

/** Drain one launch root (no-op when the queue is empty or unowned). */
function drainLaunch(): void {
  if (!core || !handles || activeScan) return;
  const next = nextLaunchRoot(launchQueue);
  if (!next) return;
  launchQueue = next.rest;
  void (async () => {
    try {
      if (!core) return;
      const plan = routeBeginScan(core, next.id) as CoreScanPlan;
      await executeScanPlan(plan);
    } catch (error) {
      scan = { ...idleScanObservation(), state: 'failed', detail: `Launch scan failed: ${failureDetail(error)}` };
      publish();
      drainLaunch();
    }
  })();
}

/** Execute a begun plan end to end (caller owns the `begin_scan` reply). */
async function executeScanPlan(plan: CoreScanPlan): Promise<void> {
  if (!core || !handles) throw new Error('Profile is not initialized');
  const active: ActiveScan = { token: plan.token, root: plan.root.id, cancelled: false, pool: null, staged: new Set<string>() };
  activeScan = active;
  scan = { state: 'scanning', root: plan.root.id, visited: 0, accepted: 0, ignored: 0, detail: 'Checking directory access' };
  publish();
  const check = (): void => {
    if (active.cancelled || activeScan !== active) {
      throw Object.assign(new Error('Scan cancelled'), { kind: 'cancelled' });
    }
  };
  try {
    await ensureWasm();
    const registry = handles;
    const directory = await registry.directory(plan.root.config.source.locator);
    check();
    const concurrency = Math.min(8, Math.max(1, plan.root.config.settings.probe_concurrency ?? 2));
    const pool = new ScanProbePool(concurrency);
    active.pool = pool;
    const protect = (key: string): void => staging.protect(key, active.staged);
    const counts = await runWorkerScan(
      {
        root: asScanDirectory(directory),
        rootKey: plan.root.config.source.key,
        rootDisplayPath: plan.root.config.source.display_path,
        settings: {
          recursive: plan.root.config.settings.recursive,
          verify_unknown: plan.root.config.settings.verify_unknown
        },
        token: plan.token,
        check,
        onProgress: (progress) => {
          if (activeScan !== active) return;
          scan = {
            state: 'scanning',
            root: plan.root.id,
            visited: progress.visited,
            accepted: progress.accepted,
            ignored: progress.ignored,
            detail: scan.detail
          };
          // One snapshot per 32 accepted files: a stalled document never
          // grows a message queue behind a large scan.
          if (progress.accepted % 32 === 0) publish();
        }
      },
      {
        handles: { stage: (handle, key) => registry.stage(handle as never, key, protect) },
        core: {
          stage_scan: (token, media) => {
            if (!core?.stage_scan) throw new Error('stage_scan is unavailable');
            return core.stage_scan(token, media);
          }
        },
        wasm: {
          isKnownExtension: (extension) => known_extension(extension),
          normalizeAudio: (comments, durationSeconds, displayPath, points) =>
            JSON.parse(
              normalize_metadata(JSON.stringify(comments), durationSeconds, displayPath, JSON.stringify(points ?? []))
            ) as Record<string, unknown>,
          normalizeImage: (imageFacts, displayPath) =>
            JSON.parse(image_metadata(JSON.stringify(imageFacts), displayPath)) as Record<string, unknown>,
          probe: (file, verifyUnknown) => pool.inspect(file as File, verifyUnknown)
        }
      }
    );
    check();
    const summary = routeFinishScan(core, plan.token, `${plan.token}/finish-scan`) as CoreScanSummary;
    scan = {
      state: 'idle',
      root: plan.root.id,
      visited: counts.visited,
      accepted: counts.accepted,
      ignored: counts.ignored,
      detail: `Scan complete: ${summary.entries} media, ${summary.added} added, ${summary.removed} removed`
    };
  } catch (error) {
    if (activeScan === active) {
      try {
        if (core) routeCancelScan(core, plan.token);
      } catch (cleanupError) {
        self.postMessage({ type: 'error', detail: `Scan staging cleanup failed: ${failureDetail(cleanupError)}` });
      }
      const kind = (error as { kind?: string }).kind ?? 'scan-failed';
      scan = { ...scan, state: 'failed', detail: `${kind}: ${failureDetail(error)}` };
    }
  } finally {
    try {
      active.pool?.close();
    } catch {
      // Best effort.
    }
    staging.release(active.staged);
    if (activeScan === active) {
      activeScan = null;
      try {
        if (handles) await handles.recoverReferenced(isLiveKey, staging);
      } catch (error) {
        scan = { ...scan, detail: `${scan.detail}; capability cleanup: ${failureDetail(error)}` };
      }
      publish();
      drainLaunch();
    }
  }
}

function failureDetail(error: unknown): string {
  const typed = error as { kind?: unknown; detail?: unknown; message?: unknown };
  if (typeof typed?.detail === 'string') return `${String(typed.kind ?? 'error')}: ${typed.detail}`;
  return String(typed?.message ?? error);
}

function publish(): void {
  if (!core) return;
  let profile: unknown = null;
  try {
    profile = JSON.parse(core.snapshot());
  } catch {
    return;
  }
  self.postMessage({ type: 'snapshot', profile, access, scan });
}

function reply(request: unknown, value: unknown, channel: Parameters<typeof validateResultPayload>[0]): void {
  try {
    validateResultPayload(channel, value);
  } catch (error) {
    self.postMessage({ type: 'result', request, error: String(error) });
    return;
  }
  self.postMessage({ type: 'result', request, value });
}

function fail(request: unknown, error: unknown): void {
  // Result-only: every requester tracks its request id, so the rejection
  // always reaches its caller. Broadcasting an error message on top would
  // double-report each routine request failure — including requests racing
  // worker init — into the document onError/console path. Worker-level issues
  // without a requester keep their own `error` posts at the call sites.
  self.postMessage({ type: 'result', request, error: failureDetail(error) });
}

async function handleIngest(message: {
  files?: unknown;
  handles?: unknown;
  open?: unknown;
  request: string;
}): Promise<void> {
  if (!core || !handles) throw new Error('Profile is not initialized');
  const incomingFiles = (message.files ?? []) as File[];
  const incomingHandles = (message.handles ?? []) as unknown[];
  const open = (message.open as boolean | undefined) ?? true;
  if (!Array.isArray(incomingFiles) || incomingFiles.length === 0 || incomingFiles.length > 10_000) {
    throw new Error('Invalid source batch');
  }
  if (incomingHandles.length !== 0 && incomingHandles.length !== incomingFiles.length) {
    throw new Error('Invalid source batch');
  }
  const staged = new Set<string>();
  try {
    const sources: { key: string; kind: string; locator: string; display_path: string }[] = [];
    for (let index = 0; index < incomingFiles.length; index += 1) {
      const file = incomingFiles[index]!;
      const handle = incomingHandles[index];
      let key = `${message.request}/${index}`;
      if (handle) {
        staging.protect(key, staged);
        key = await handles.stage(
          handle as never,
          key,
          (resolved) => staging.protect(resolved, staged)
        );
      }
      sources.push({
        key,
        kind: handle ? 'browser_handle' : 'ephemeral',
        locator: key,
        display_path: (file as File)?.name ?? key
      });
    }
    const outcome = routeQueueRequest(core, { kind: 'append', sources }, `${message.request}/append`) as {
      appended: number[];
      load: unknown;
      stop: boolean;
    };
    sources.forEach((source, index) => files.set(source.key, incomingFiles[index]!));
    for (const source of sources) {
      if (source.kind === 'browser_handle') await handles.complete(source.locator);
    }
    if (open && sources.length > 0) {
      const id = (outcome.appended as number[])[0];
      if (id !== undefined) {
        const selected = routeQueueRequest(core, { kind: 'play', id }, `${message.request}/select`) as {
          load: unknown;
        };
        // Profile-only: report the selection load through the outcome; the
        // document materializes it via `resolveQueuePlayback`.
        void selected;
      }
    }
    access = 'granted';
    publish();
    reply(message.request, outcome, 'ingest');
  } catch (error) {
    // Staged handles without a SQL commit would orphan as pending entries:
    // release this batch first so recovery can see them, then drop whatever
    // core does not reference (in-flight keys of concurrent ops stay
    // protected by the shared staging counts).
    staging.release(staged);
    try {
      await handles.recoverReferenced(isLiveKey, staging);
    } catch (recoveryError) {
      self.postMessage({ type: 'error', detail: `Ingest capability cleanup failed: ${failureDetail(recoveryError)}` });
    }
    throw error;
  } finally {
    staging.release(staged);
  }
}

async function handleRestore(request: string): Promise<void> {
  if (!core) throw new Error('Profile is not initialized');
  const load = routeRestore(core);
  // Document resolves the load through its source registry; a null file
  // means `access-required` there.
  reply(request, load, 'restore');
}

self.onmessage = (event: MessageEvent<{ type: string; [key: string]: unknown }>) => {
  void (async () => {
    const message = event.data;
    try {
      validateDocumentMessage(message);
    } catch (error) {
      self.postMessage({ type: 'error', detail: String(error) });
      return;
    }
    // Request/response traffic before ready waits instead of failing; only
    // messages carrying a request id queue (fire-and-forget stays immediate).
    const pendingRequest = (message as { request?: unknown }).request;
    if (message.type !== 'profile-init' && !core && pendingRequest !== undefined) {
      if (pendingInit.offer(message)) return;
      fail(pendingRequest, new Error('Owner init overloaded: try again after profile-ready'));
      return;
    }
    try {
      switch (message.type) {
        case 'profile-init': {
          const name = message.name as string;
          try {
            validateProfileName(name);
          } catch (error) {
            self.postMessage({ type: 'profile-failed', error: String(error) });
            return;
          }
          profileName = name;
          try {
            await ensureWasm();
            const opened = await openSvelteProfile(name);
            core = opened.profile as unknown as CoreProfile;
            handles = new SvelteCapabilities(name);
            // Recover orphaned capabilities against live SQL references.
            try {
              await handles.recoverReferenced(isLiveKey, staging);
            } catch (error) {
              self.postMessage({ type: 'error', detail: `Capability recovery: ${String(error)}` });
            }
            access = '';
            scan = idleScanObservation();
            launchQueue = [];
            self.postMessage({ type: 'profile-ready' });
            publish();
            // Release requests that arrived during init, in arrival order.
            // Redispatch preserves exact handling (validation passes through,
            // core is set so the gate lets them run).
            for (const queued of pendingInit.drain()) {
              self.onmessage?.({ data: queued } as MessageEvent);
            }
            // Launch scans for roots that opt in, without prompting.
            try {
              const roots = routeRoots(core) as CoreManagedRoot[];
              launchQueue = launchRootIds(roots);
            } catch {
              launchQueue = [];
            }
            drainLaunch();
          } catch (error) {
            for (const queued of pendingInit.clear()) {
              fail((queued as { request?: unknown }).request, error);
            }
            self.postMessage({ type: 'profile-failed', error: failureDetail(error) });
          }
          return;
        }
        case 'queue': {
          if (!core) throw new Error('Profile is not initialized');
          const outcome = routeQueueRequest(core, message.command, message.request as string);
          // Drop files no longer referenced by core (mirrors `references_source` GC).
          try {
            const snapshot = JSON.parse(core.snapshot()) as { sources?: { key: string }[] };
            const live = new Set((snapshot.sources ?? []).map((source) => source.key));
            for (const key of [...files.keys()]) if (!live.has(key)) files.delete(key);
          } catch {
            // GC is best effort; the outcome is already validated.
          }
          publish();
          reply(message.request, outcome, 'queue');
          return;
        }
        case 'catalog': {
          if (!core) throw new Error('Profile is not initialized');
          const outcome = routeCatalogRequest(core, message.command, message.request as string);
          publish();
          reply(message.request, outcome, 'catalog');
          return;
        }
        case 'catalog_query': {
          if (!core) throw new Error('Profile is not initialized');
          reply(message.request, routeCatalogQuery(core, message.query), 'catalog_query');
          return;
        }
        case 'catalog_groups': {
          if (!core) throw new Error('Profile is not initialized');
          reply(message.request, routeCatalogGroups(core, message.by, message.query), 'catalog_groups');
          return;
        }
        case 'bookmarks': {
          if (!core) throw new Error('Profile is not initialized');
          reply(
            message.request,
            routeBookmarks(core, message.media, (message.subsong as number | null | undefined) ?? null),
            'bookmarks'
          );
          return;
        }
        case 'image_sequence': {
          if (!core) throw new Error('Profile is not initialized');
          reply(message.request, routeImageSequence(core, message.query), 'image_sequence');
          return;
        }
        case 'lyrics': {
          if (!core || !handles) throw new Error('Profile is not initialized');
          const file = await resolveJobFile(message.media as number);
          lyricPool ??= new LyricsJobPool();
          const document = await lyricPool.inspect(file);
          reply(message.request, document, 'lyrics');
          return;
        }
        case 'artwork': {
          if (!core || !handles) throw new Error('Profile is not initialized');
          const file = await resolveJobFile(message.media as number);
          artworkPool ??= new ArtworkJobPool();
          const artwork = await artworkPool.inspect(file);
          reply(message.request, artwork, 'artwork');
          return;
        }
        case 'rendition': {
          if (!core || !handles) throw new Error('Profile is not initialized');
          const job = buildRenditionRequest(
            message.kind as CoreRenditionKind,
            message.max_edge as number
          );
          const row = await resolveJobRow(message.media as number);
          const file = await resolveJobFile(message.media as number);
          renditionCache ??= new SvelteRenditionCache(profileName, (entries, key, bytes, budget) =>
            JSON.parse(image_cache_plan(JSON.stringify(entries), key, bytes, JSON.stringify(budget)))
          );
          renditionPool ??= new RenditionJobPool();
          const revision = `${file.size}:${file.lastModified}`;
          const key = image_cache_key(row.source.key, revision, JSON.stringify(job));
          const cached = await renditionCache.get(key).catch(() => null);
          if (cached) {
            const verify = await resolveJobFile(message.media as number).catch(() => null);
            if (verify && `${verify.size}:${verify.lastModified}` === revision) {
              const stored = cached.metadata as {
                facts: Record<string, unknown> | null;
                rendition: CoreRenditionResult['rendition'];
                metadata: Record<string, unknown> | null;
                displayPath?: string;
              };
              const hit: CoreRenditionResult = {
                facts: stored.facts,
                rendition: stored.rendition,
                metadata: stored.metadata,
                png: new Uint8Array(await cached.png.arrayBuffer()),
                displayPath: row.source.display_path,
                cache: 'hit'
              };
              reply(message.request, hit, 'rendition');
              return;
            }
          }
          const rendered = await renditionPool.render(file, job);
          const result: CoreRenditionResult = {
            ...rendered,
            displayPath: row.source.display_path,
            cache: 'miss'
          };
          validateRenditionResult(result);
          try {
            await renditionCache.put(
              key,
              { facts: result.facts, rendition: result.rendition, metadata: result.metadata, displayPath: result.displayPath },
              result.png
            );
          } catch {
            result.cache = 'unavailable';
          }
          const verify = await resolveJobFile(message.media as number).catch(() => null);
          if (!verify || `${verify.size}:${verify.lastModified}` !== revision) {
            throw Object.assign(new Error('Visual source changed during rendition'), { kind: 'unavailable' });
          }
          reply(message.request, result, 'rendition');
          return;
        }
        case 'roots': {
          if (!core) throw new Error('Profile is not initialized');
          reply(message.request, routeRoots(core), 'roots');
          return;
        }
        case 'add_root': {
          if (!core || !handles) throw new Error('Profile is not initialized');
          const settings = buildScanSettings(message.settings as never);
          const staged = new Set<string>();
          try {
            const handle = message.handle as SvelteDirectoryHandle;
            const key = await handles.stage(handle, `${String(message.request)}/root`, (resolved) =>
              staging.protect(resolved, staged)
            );
            const command = buildStagedRootCommand(key, handle.name, settings);
            const outcome = routeCatalogRequest(core, command, message.request as string);
            await handles.complete(key);
            publish();
            reply(message.request, outcome, 'add_root');
          } catch (error) {
            staging.release(staged);
            try {
              if (handles) await handles.recoverReferenced(isLiveKey, staging);
            } catch (recoveryError) {
              self.postMessage({ type: 'error', detail: `Add-root capability cleanup failed: ${failureDetail(recoveryError)}` });
            }
            throw error;
          } finally {
            staging.release(staged);
          }
          return;
        }
        case 'add_files': {
          if (!core || !handles) throw new Error('Profile is not initialized');
          const incomingFiles = (message.files ?? []) as File[];
          const incomingHandles = (message.handles ?? []) as unknown[];
          const verifyUnknown = message.verify_unknown !== false;
          const addRequest = String(message.request);
          validateAddFilesRequest({ files: incomingFiles, handles: incomingHandles, verifyUnknown, request: addRequest });
          await ensureWasm();
          const registry = handles;
          const staged = new Set<string>();
          const pool = new ScanProbePool(Math.min(4, Math.max(1, incomingFiles.length)));
          try {
            const entries = await buildCatalogAddFiles(
              { files: incomingFiles, handles: incomingHandles, verifyUnknown, request: addRequest },
              {
                stage: (handle, key) => registry.stage(handle as never, key, (resolved) => staging.protect(resolved, staged)),
                probe: (file, verify) => pool.inspect(file as File, verify),
                isKnownExtension: (extension) => known_extension(extension),
                normalizeAudio: (comments, durationSeconds, displayPath, points) =>
                  JSON.parse(normalize_metadata(JSON.stringify(comments), durationSeconds, displayPath, JSON.stringify(points ?? []))) as Record<string, unknown>,
                normalizeImage: (imageFacts, displayPath) =>
                  JSON.parse(image_metadata(JSON.stringify(imageFacts), displayPath)) as Record<string, unknown>
              }
            );
            if (entries.length === 0) {
              throw new Error('No addable files: every file was skipped as an unknown extension');
            }
            const outcome = routeCatalogRequest(core, { kind: 'add', media: entries.map((entry) => entry.input) }, addRequest);
            for (const entry of entries) {
              if (entry.kind === 'ephemeral') files.set(entry.input.source.key, entry.file);
              else await registry.complete(entry.input.source.locator);
            }
            publish();
            reply(message.request, outcome, 'add_files');
          } catch (error) {
            staging.release(staged);
            try {
              if (handles) await handles.recoverReferenced(isLiveKey, staging);
            } catch (recoveryError) {
              self.postMessage({ type: 'error', detail: `Add-files capability cleanup failed: ${failureDetail(recoveryError)}` });
            }
            throw error;
          } finally {
            try {
              pool.close();
            } catch {
              // Best effort.
            }
            staging.release(staged);
          }
          return;
        }
        case 'begin_scan': {
          if (!core) throw new Error('Profile is not initialized');
          // Manual scans preempt pending launch runs and supersede live ones.
          launchQueue = clearLaunchQueue();
          stopActiveScan(true);
          let plan: CoreScanPlan;
          try {
            plan = routeBeginScan(core, message.root) as CoreScanPlan;
          } catch (error) {
            scan = { ...scan, state: 'failed', detail: `Scan start failed: ${failureDetail(error)}` };
            publish();
            throw error;
          }
          reply(message.request, plan, 'begin_scan');
          await executeScanPlan(plan);
          return;
        }
        case 'cancel_scan': {
          if (!core) throw new Error('Profile is not initialized');
          routeCancelScan(core, message.token);
          if (activeScan && message.token === activeScan.token) stopActiveScan(false);
          scan = { ...scan, state: 'idle', detail: 'Scan cancelled; prior Library preserved' };
          publish();
          reply(message.request, null, 'cancel_scan');
          drainLaunch();
          return;
        }
        case 'finish_scan': {
          if (!core) throw new Error('Profile is not initialized');
          // A racing run for this token yields so staged rows can reconcile.
          if (activeScan && message.token === activeScan.token) stopActiveScan(false);
          const summary = routeFinishScan(core, message.token, message.request as string);
          scan = { ...scan, state: 'idle', detail: 'Scan complete' };
          publish();
          reply(message.request, summary, 'finish_scan');
          return;
        }
        case 'ingest': {
          await handleIngest(message as unknown as { files?: unknown; handles?: unknown; open?: unknown; request: string });
          return;
        }
        case 'restore': {
          await handleRestore(message.request as string);
          return;
        }
        case 'attach':
        case 'context':
        case 'ack':
          // Transport attachment lands with the engine-link slice; snapshots
          // already carry the profile state for the document.
          return;
        case 'output-error': {
          self.postMessage({ type: 'error', detail: `Output: ${String(message.detail)}` });
          return;
        }
        case 'close': {
          pendingInit.clear();
          const request = (message as { request?: string }).request ?? null;
          try {
            self.postMessage({ type: 'result', request, value: null });
          } finally {
            stopActiveScan(false);
            try {
              lyricPool?.close();
            } catch {
              // Best effort.
            }
            lyricPool = null;
            try {
              artworkPool?.close();
            } catch {
              // Best effort.
            }
            artworkPool = null;
            try {
              renditionPool?.close();
            } catch {
              // Best effort.
            }
            renditionPool = null;
            renditionCache = null;
            launchQueue = [];
            core = null;
            handles = null;
            files.clear();
            access = '';
            scan = idleScanObservation();
            profileName = '';
          }
          return;
        }
      }
    } catch (error) {
      const request = (message as { request?: string }).request;
      if (request !== undefined) fail(request, error);
      else self.postMessage({ type: 'error', detail: failureDetail(error) });
    }
  })();
};
