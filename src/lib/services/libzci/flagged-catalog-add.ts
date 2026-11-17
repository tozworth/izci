import { getFlaggedProfileStore } from './flagged-binding';
import { ADD_FILES_MAX_FILES, validateAddFilesUpload } from './add-files-request';
import type { CoreCatalogOutcome } from './owner-client';

/**
 * Flag-gated catalog Add action for the Svelte adoption.
 *
 * Ingest (`ingest-sources.ts`) files queue occurrences but never touches the
 * `media` table by core design, so ingested files stayed invisible to the
 * Library section until a managed scan covered them. This module owns the
 * experiment action that closes that loop without opening channels, probing
 * bytes, or touching storage:
 *
 * - `addFlaggedFiles` posts picked `File` objects (plus parallel picker
 *   file handles when present, else ephemeral sources) through the
 *   `add_files` owner channel in 256-capped sequential requests; the
 *   worker probes, normalizes, stages, and issues the core `add` command,
 *   then files ephemeral sources for restores and completes handle
 *   capabilities. Oversized drops split with one merged outcome (a bad
 *   file anywhere fails the whole upload before the first post), so
 *   large picker/drag-drop/file-association selections no longer die on
 *   the per-request file cap.
 *
 * Validation throws before anything posts; results stay caller-local while
 * snapshots update the shared observation for all subscribers. Callers reset
 * the catalog/roots sections to `idle` after a successful add so they
 * re-query (mirroring the scan-completion refresh).
 */

function requireStore(): NonNullable<ReturnType<typeof getFlaggedProfileStore>> {
  const store = getFlaggedProfileStore();
  if (!store) throw new Error('Profile binding is off: open with ?libzci-profile=1');
  return store;
}

/** Probe picked files worker-side and add them to the catalog library. */
export async function addFlaggedFiles(
  files: File[],
  handles: unknown[] = [],
  verifyUnknown = true
): Promise<CoreCatalogOutcome> {
  const store = requireStore();
  // Fail fast on the whole upload: a bad file at index 300 must not
  // half-add the first 256 before the channel rejects the rest.
  validateAddFilesUpload(files, handles, verifyUnknown);
  const outcomes: CoreCatalogOutcome[] = [];
  for (let offset = 0; offset < files.length; offset += ADD_FILES_MAX_FILES) {
    const chunk = files.slice(offset, offset + ADD_FILES_MAX_FILES);
    const chunkHandles = handles.length === 0 ? [] : handles.slice(offset, offset + ADD_FILES_MAX_FILES);
    outcomes.push(await store.client.addFiles(chunk, chunkHandles, verifyUnknown));
  }
  const last = outcomes[outcomes.length - 1]!;
  return {
    ...last,
    duplicate: outcomes.some((outcome) => outcome.duplicate),
    media: outcomes.flatMap((outcome) => outcome.media)
  };
}
