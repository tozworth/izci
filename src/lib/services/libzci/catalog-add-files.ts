import { validateAddFilesRequest } from './add-files-request';
import {
  buildProbeMediaInput,
  durationSecondsForFacts,
  probeKindForFacts,
  type ProbeAudioFacts,
  type ProbeFacts,
  type ProbeMediaInput
} from './probe-input';

/**
 * Worker-side media builder for the `add_files` catalog channel.
 *
 * Managed scans enumerate directories worker-side (`runScan`); picker Add
 * flows hand the worker loose `File` objects instead. This module pins the
 * probe → normalize → `MediaInput` mapping for one validated upload so the
 * owner worker file stays a thin message router (mirroring the crude
 * `BrowserCatalog.addFiles`):
 *
 * - keys derive from the durable request (`${request}/${index}`), staged
 *   through capabilities when the picker provided a file handle
 *   (`browser_handle`, restorable) and kept as-is otherwise (`ephemeral`);
 * - unknown extensions skip probing when `verifyUnknown` is off (the same
 *   conservatism as `scan-run.ts`); every other probe failure rejects the
 *   batch — a half-added batch would leave the outcome ambiguous;
 * - audio facts normalize through `normalize_metadata` (comments, duration,
 *   display path, gain points), image facts through `image_metadata`;
 * - entries keep their backing `File` plus source kind so the worker can
 *   file ephemeral sources for restores and complete handle capabilities.
 *
 * Nothing here opens workers, stages handles, or writes SQL beyond the
 * injected calls; the core `add` command stays caller-side.
 */

export interface CatalogAddFilesInput {
  readonly files: File[];
  readonly handles: readonly unknown[];
  readonly verifyUnknown: boolean;
  readonly request: string;
}

export interface CatalogAddFilesDeps {
  stage(handle: unknown, key: string): Promise<string>;
  probe(file: File, verifyUnknown: boolean): Promise<ProbeFacts>;
  isKnownExtension(extension: string): boolean;
  normalizeAudio(
    comments: [string, string][],
    durationSeconds: number | undefined,
    displayPath: string,
    normalizationPoints: unknown[]
  ): Record<string, unknown>;
  normalizeImage(imageFacts: Record<string, unknown>, displayPath: string): Record<string, unknown>;
}

export interface CatalogAddFilesEntry {
  readonly input: ProbeMediaInput;
  readonly file: File;
  readonly kind: 'browser_handle' | 'ephemeral';
}

function extensionForName(name: string): string {
  return (name.split('.').pop() ?? '').toLowerCase();
}

/** Probe + normalize one validated upload into catalog `add` entries. */
export async function buildCatalogAddFiles(
  input: CatalogAddFilesInput,
  deps: CatalogAddFilesDeps
): Promise<CatalogAddFilesEntry[]> {
  validateAddFilesRequest({
    files: input.files as File[],
    handles: input.handles as unknown[],
    verifyUnknown: input.verifyUnknown,
    request: input.request
  });
  const entries: CatalogAddFilesEntry[] = [];
  for (let index = 0; index < input.files.length; index += 1) {
    const file = input.files[index]!;
    const handle = input.handles[index];
    if (!input.verifyUnknown && !deps.isKnownExtension(extensionForName(file.name))) {
      continue;
    }
    let key = `${input.request}/${index}`;
    if (handle) key = await deps.stage(handle, key);
    const facts = await deps.probe(file, input.verifyUnknown);
    const kind: 'browser_handle' | 'ephemeral' = handle ? 'browser_handle' : 'ephemeral';
    const source = { key, kind, locator: key, display_path: file.name ?? key };
    if (facts.kind === 'image') {
      entries.push({
        input: buildProbeMediaInput(
          source,
          file,
          'image',
          deps.normalizeImage(facts.facts as Record<string, unknown>, source.display_path)
        ),
        file,
        kind
      });
    } else {
      const audio = facts.facts as ProbeAudioFacts;
      const points = (audio.normalization_points ?? []) as unknown[];
      entries.push({
        input: buildProbeMediaInput(
          source,
          file,
          probeKindForFacts(facts),
          deps.normalizeAudio(
            (audio.comments ?? []) as [string, string][],
            durationSecondsForFacts(audio),
            source.display_path,
            points
          )
        ),
        file,
        kind
      });
    }
  }
  return entries;
}
