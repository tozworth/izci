import { validateSourceReference } from './queue-commands';
import { validateStageBatch } from './scan-batch';
import type { CoreSourceReference } from './queue-snapshot';

/**
 * Probe-to-catalog input boundary for scans and `Add` flows.
 *
 * Adapters enumerate files and probe provider facts; the owner stages bounded
 * `MediaInput` batches (`1..256` entries, 4 MiB JSON per `stage_scan` call)
 * before `finish_scan` reconciles. This module pins the pure input
 * construction so malformed stages fail fast before workers or SQL:
 *
 * - provider → catalog kind (`org.openmpt.libopenmpt` /
 *   `hivelytracker.replay` → `module`, image facts → `image`, else `audio`;
 *   mirrors the crude `BrowserCatalog.media`);
 * - `source_revision` from live file bytes (`${size}:${lastModified}`);
 * - audio duration from probe timeline (`total == null` → unknown duration);
 * - `metadata` passthrough of the worker's `normalize_metadata` /
 *   `image_metadata` document (normalization itself runs worker-side in
 *   generated WASM; nothing here calls it).
 *
 * Nothing here enumerates directories, probes bytes, opens workers, or
 * writes SQL.
 */

export type ProbeCatalogKind = 'audio' | 'module' | 'image';

export interface ProbeAudioFacts {
  provider: { id: string };
  rate: number;
  total: number | null;
  comments: [string, string][];
  normalization_points?: unknown[];
}

export interface ProbeFacts {
  kind: 'audio' | 'image';
  facts: ProbeAudioFacts | Record<string, unknown>;
}

export interface ProbeMediaInput {
  source: CoreSourceReference;
  source_revision: string;
  kind: 'audio' | 'module' | 'image';
  metadata: Record<string, unknown>;
}

export const PROBE_MODULE_PROVIDER_IDS: ReadonlySet<string> = new Set([
  'org.openmpt.libopenmpt',
  'hivelytracker.replay'
]);
export const PROBE_MAX_BATCH_JSON = 4 * 1024 * 1024;
export const PROBE_MAX_REVISION = 8_192;

function checkRevision(revision: string): void {
  if (typeof revision !== 'string' || revision.length === 0 || revision.length > PROBE_MAX_REVISION || revision.includes('\0')) {
    throw new Error('Invalid probe source revision: expected 1..8192 chars without NUL');
  }
}

/** Catalog kind for probed facts (module providers → `module`). */
export function probeKindForFacts(probe: ProbeFacts): ProbeCatalogKind {
  if (probe.kind === 'image') return 'image';
  const provider = (probe.facts as ProbeAudioFacts).provider?.id;
  if (typeof provider === 'string' && PROBE_MODULE_PROVIDER_IDS.has(provider)) return 'module';
  return 'audio';
}

/** `${size}:${lastModified}` revision binding bytes to the staged input. */
export function sourceRevisionForFile(file: Pick<File, 'size' | 'lastModified'>): string {
  if (!Number.isSafeInteger(file.size) || file.size < 0) {
    throw new Error(`Invalid probe file size: ${String(file.size)}`);
  }
  if (!Number.isSafeInteger(file.lastModified) || file.lastModified < 0) {
    throw new Error(`Invalid probe file lastModified: ${String(file.lastModified)}`);
  }
  return `${file.size}:${file.lastModified}`;
}

/** Audio duration seconds from the probe timeline (`null` total → unknown). */
export function durationSecondsForFacts(facts: ProbeAudioFacts): number | undefined {
  if (facts.total === null || facts.total === undefined) return undefined;
  if (!Number.isSafeInteger(facts.total) || facts.total < 0) {
    throw new Error(`Invalid probe total: ${String(facts.total)}`);
  }
  if (!Number.isFinite(facts.rate) || facts.rate <= 0) {
    throw new Error(`Invalid probe rate: ${String(facts.rate)}`);
  }
  return facts.total / facts.rate;
}

/** Build one staged catalog input from a source ref, live file, and metadata document. */
export function buildProbeMediaInput(
  source: CoreSourceReference,
  file: Pick<File, 'size' | 'lastModified'>,
  kind: 'audio' | 'module' | 'image',
  metadata: Record<string, unknown>
): ProbeMediaInput {
  validateSourceReference(source as CoreSourceReference);
  if (kind !== 'audio' && kind !== 'module' && kind !== 'image') {
    throw new Error(`Invalid probe kind: ${String(kind)}`);
  }
  if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) {
    throw new Error('Invalid probe metadata: expected an object document');
  }
  const revision = sourceRevisionForFile(file);
  checkRevision(revision);
  return { source: source as CoreSourceReference, source_revision: revision, kind, metadata };
}

/** Validate one staged catalog input before batching. */
export function validateProbeMediaInput(input: ProbeMediaInput): void {
  validateSourceReference(input.source);
  if (input.kind !== 'audio' && input.kind !== 'module' && input.kind !== 'image') {
    throw new Error(`Invalid probe kind: ${String(input.kind)}`);
  }
  checkRevision(input.source_revision);
  if (typeof input.metadata !== 'object' || input.metadata === null || Array.isArray(input.metadata)) {
    throw new Error('Invalid probe metadata: expected an object document');
  }
}

/** Validate a `stage_scan` JSON batch (envelope + per-entry + 4 MiB cap). */
export function validateStageMediaBatch(token: string, media: readonly ProbeMediaInput[]): void {
  validateStageBatch(token, media);
  for (const entry of media) validateProbeMediaInput(entry);
  const encoded = JSON.stringify(media);
  if (encoded.length > PROBE_MAX_BATCH_JSON) {
    throw new Error(`Invalid scan batch: encoded media exceeds 4 MiB (${encoded.length} chars)`);
  }
}
