import { getFlaggedProfileStore } from './flagged-binding';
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
 *   `add_files` owner channel; the worker probes, normalizes, stages, and
 *   issues the core `add` command, then files ephemeral sources for
 *   restores and completes handle capabilities.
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
  return store.client.addFiles(files, handles, verifyUnknown);
}
