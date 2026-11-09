import { defaultScanAdapters, runScan, type ScanRunAdapters, type ScanRunCounts, type ScanRunInput } from './scan-run';
import type { ProbeAudioFacts, ProbeFacts } from './probe-input';

/**
 * Worker-side scan adapters for the future owner scan execution.
 *
 * `runScan` is platform-free; the owner worker must supply the platform
 * pieces (mirroring crude `BrowserCatalog` + `ProfileController` wiring).
 * This module builds those adapters from worker dependencies so the worker
 * file stays a thin message router:
 *
 * - `enumerate`: the shared directory walk (no adapter needed);
 * - `probe`: injected probe worker call (byte decoding stays outside);
 * - `isKnownExtension`/`normalizeAudio`/`normalizeImage`: injected generated
 *   WASM calls (`known_extension`, `normalize_metadata`, `image_metadata`);
 * - `digestPath`: real SHA-256 over the root-relative path (stable scan
 *   file keys; `crypto.subtle` exists in workers and Node);
 * - `stageHandle`: the profile capability registry;
 * - `stageBatch`: core `stage_scan(token, json)` (returns the staged count).
 *
 * Nothing here opens directories, probes bytes, or writes SQL beyond the
 * injected calls.
 */

export interface ScanAdapterHandles {
  stage(handle: unknown, key: string, protect: (key: string) => void): Promise<string>;
}

export interface ScanAdapterCore {
  stage_scan(token: string, media: string): bigint | number;
}

export interface ScanAdapterWasm {
  isKnownExtension(extension: string): boolean;
  normalizeAudio(comments: [string, string][], durationSeconds: number | undefined, displayPath: string, normalizationPoints: unknown[]): Record<string, unknown>;
  normalizeImage(imageFacts: Record<string, unknown>, displayPath: string): Record<string, unknown>;
  probe(file: Pick<File, 'name' | 'size' | 'lastModified'>, verifyUnknown: boolean): Promise<ProbeFacts>;
}

export interface ScanWorkerAdapterOptions {
  handles: ScanAdapterHandles;
  core: ScanAdapterCore;
  wasm: ScanAdapterWasm;
  protect?: (key: string) => void;
}

/** SHA-256 hex digest for a root-relative scan path (stable file keys). */
export async function digestScanPath(path: string): Promise<string> {
  if (typeof path !== 'string' || path.length === 0) throw new Error('Invalid scan path: expected non-empty text');
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(path));
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Build live `runScan` adapters from worker dependencies. */
export function createScanWorkerAdapters(options: ScanWorkerAdapterOptions): ScanRunAdapters {
  const protect = options.protect ?? (() => undefined);
  return {
    enumerate: defaultScanAdapters.enumerate,
    probe: (file, verifyUnknown) => options.wasm.probe(file, verifyUnknown),
    isKnownExtension: (extension) => options.wasm.isKnownExtension(extension),
    normalizeAudio: (facts: ProbeAudioFacts, durationSeconds, displayPath) =>
      options.wasm.normalizeAudio(facts.comments as [string, string][], durationSeconds, displayPath, (facts.normalization_points ?? []) as unknown[]),
    normalizeImage: (imageFacts, displayPath) => options.wasm.normalizeImage(imageFacts, displayPath),
    digestPath: digestScanPath,
    stageHandle: (handle, key) => options.handles.stage(handle as never, key, protect),
    stageBatch: async (token, batch) => {
      options.core.stage_scan(token, JSON.stringify(batch));
    }
  };
}

/** Run one scan with worker adapters (thin wrapper for the worker file). */
export function runWorkerScan(input: ScanRunInput, options: ScanWorkerAdapterOptions): Promise<ScanRunCounts> {
  return runScan(input, createScanWorkerAdapters(options));
}
