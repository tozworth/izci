import { enumerateScanDirectory, type ScanEnumDirectoryHandle, type ScanEnumFileHandle } from './scan-enumeration';
import { classifyProbeFailure, scanExtensionForName, shouldProbeExtension } from './scan-filter';
import {
  buildProbeMediaInput,
  durationSecondsForFacts,
  probeKindForFacts,
  type ProbeAudioFacts,
  type ProbeFacts,
  type ProbeMediaInput
} from './probe-input';
import { splitStageBatches } from './scan-staging';
import { makeScanFileKey } from './capability-keys';

/**
 * Pure scan-run orchestration for managed-root scans.
 *
 * Composes the pinned scan seams (walk → filter → probe → input → staging)
 * before any worker or SQL is involved. The future owner worker supplies the
 * platform adapters; this module owns the order, budgets, and failure policy
 * so every adapter run agrees (mirrors crude `BrowserCatalog.run`):
 *
 * - enumerate the root (recursion gate, depth 64, 1M visited, `check()`
 *   cancellation);
 * - skip unknown extensions unless `verify_unknown` (ignored, not staged);
 * - probe each file, re-read it, and fail on byte change during the probe
 *   (`size`/`lastModified` mismatch);
 * - unknown-extension `unsupported`/`corrupt` probe failures are ignored;
 *   every other probe failure aborts the run;
 * - build `MediaInput` entries (stable `<rootKey>/file/<sha256>` capability
 *   keys, `${size}:${lastModified}` revisions, metadata documents from the
 *   injected normalizer) and stage greedy 256-entry / 4 MiB batches.
 *
 * `finish_scan` reconciliation and `cancel_scan` rollback stay caller-side
 * (core owns them). Nothing here opens workers, directories, or SQL.
 */

export interface ScanRunFileHandle extends ScanEnumFileHandle {
  getFile(): Promise<Pick<File, 'name' | 'size' | 'lastModified'>>;
}

export interface ScanRunEntry {
  handle: ScanRunFileHandle;
  path: string;
}

export interface ScanRunSettings {
  recursive: boolean;
  verify_unknown: boolean;
}

export interface ScanRunCounts {
  visited: number;
  accepted: number;
  ignored: number;
  staged: number;
  batches: number;
}

export interface ScanRunAdapters {
  enumerate(
    root: ScanEnumDirectoryHandle,
    options: { recursive: boolean; check: () => void }
  ): AsyncGenerator<ScanRunEntry>;
  probe(file: Pick<File, 'name' | 'size' | 'lastModified'>, verifyUnknown: boolean): Promise<ProbeFacts>;
  isKnownExtension(extension: string): boolean;
  normalizeAudio(
    facts: ProbeAudioFacts,
    durationSeconds: number | undefined,
    displayPath: string
  ): Record<string, unknown>;
  normalizeImage(imageFacts: Record<string, unknown>, displayPath: string): Record<string, unknown>;
  digestPath(path: string): Promise<string>;
  stageHandle(handle: ScanRunFileHandle, key: string): Promise<string>;
  stageBatch(token: string, batch: ProbeMediaInput[]): Promise<void>;
}

export interface ScanRunInput {
  root: ScanEnumDirectoryHandle;
  rootKey: string;
  rootDisplayPath: string;
  settings: ScanRunSettings;
  token: string;
  check?: () => void;
  /**
   * Live progress reports (visited/accepted/ignored/staged snapshot after
   * each entry and batch). Callers throttle snapshot publishing; the runner
   * only reports.
   */
  onProgress?: (counts: ScanRunCounts) => void;
}

function defaultEnumerate(
  root: ScanEnumDirectoryHandle,
  options: { recursive: boolean; check: () => void }
): AsyncGenerator<ScanRunEntry> {
  const source = enumerateScanDirectory(root, options) as AsyncGenerator<{
    handle: ScanEnumFileHandle;
    path: string;
  }>;
  return (async function* () {
    for await (const entry of source) {
      yield entry as ScanRunEntry;
    }
  })();
}

export const defaultScanAdapters: Pick<ScanRunAdapters, 'enumerate'> = { enumerate: defaultEnumerate };

/** Execute one scan run, staging every accepted input through the adapters. */
export async function runScan(
  input: ScanRunInput,
  adapters: ScanRunAdapters
): Promise<ScanRunCounts> {
  const check = input.check ?? (() => undefined);
  const report = (): void => input.onProgress?.({ ...counts });
  const counts: ScanRunCounts = { visited: 0, accepted: 0, ignored: 0, staged: 0, batches: 0 };
  const staged: ProbeMediaInput[] = [];
  for await (const entry of adapters.enumerate(input.root, { recursive: input.settings.recursive, check })) {
    check();
    counts.visited += 1;
    const extension = scanExtensionForName(entry.handle.name);
    if (!shouldProbeExtension(extension, input.settings.verify_unknown, adapters.isKnownExtension)) {
      counts.ignored += 1;
      report();
      continue;
    }
    let facts: ProbeFacts;
    let file: Pick<File, 'name' | 'size' | 'lastModified'>;
    try {
      file = await entry.handle.getFile();
      check();
      facts = await adapters.probe(file, input.settings.verify_unknown);
      check();
      const after = await entry.handle.getFile();
      check();
      if (after.size !== file.size || after.lastModified !== file.lastModified) {
        throw new Error(`Source changed during scan: ${entry.path}`);
      }
    } catch (error) {
      const kind = (error as { kind?: string }).kind ?? (error instanceof Error ? '' : '');
      const message = error instanceof Error ? error.message : String(error);
      if (message.startsWith('Source changed during scan:')) throw error;
      const disposition = classifyProbeFailure(extension, input.settings.verify_unknown, kind || 'decoder-failure', adapters.isKnownExtension);
      if (disposition === 'ignore') {
        counts.ignored += 1;
        report();
        continue;
      }
      throw error;
    }
    const displayPath = `${input.rootDisplayPath}/${entry.path}`;
    // Stable path candidates make ordinary rescans a direct lookup (real
    // `isSameEntry` still arbitrates identity worker-side).
    const digest = await adapters.digestPath(entry.path);
    check();
    const key = makeScanFileKey(input.rootKey, digest);
    const locator = await adapters.stageHandle(entry.handle, key);
    check();
    const source = { key, kind: 'browser_handle' as const, locator, display_path: displayPath };
    if (facts.kind === 'image') {
      staged.push(
        buildProbeMediaInput(source, file, 'image', adapters.normalizeImage(facts.facts as Record<string, unknown>, displayPath))
      );
    } else {
      const audio = facts.facts as ProbeAudioFacts;
      staged.push(
        buildProbeMediaInput(source, file, probeKindForFacts(facts), adapters.normalizeAudio(audio, durationSecondsForFacts(audio), displayPath))
      );
    }
    counts.accepted += 1;
    report();
  }
  if (staged.length > 0) {
    const batches = splitStageBatches(staged, input.token);
    for (const batch of batches) {
      check();
      await adapters.stageBatch(input.token, batch);
      counts.staged += batch.length;
      counts.batches += 1;
      report();
    }
  }
  return counts;
}
