import { validateQueueRequestId } from './queue-commands';
import { validateCapabilityKey } from './capability-keys';
import { buildScanSettings, validateRootInput, type CoreScanSettings } from './scan-roots';
import { buildAddRootCommand, type CoreCatalogCommand } from './catalog-commands';

/**
 * Document-side boundary for the handle-carrying managed-root upload.
 *
 * JSON `catalog` `root` commands already pin reusable references
 * (`browser_handle` / `native_path`) but give a Svelte document no way to
 * move a genuine `FileSystemDirectoryHandle` into the worker-owned
 * `SvelteCapabilities` registry — the registry lives worker-side, and the
 * `catalog` channel carries JSON only. The crude avoids this by staging the
 * picked directory worker-side (`browser-catalog.ts` `addRoot`) before
 * issuing the core `root` command. This module pins the same contract for
 * the Svelte owner worker without opening handles, IDB, or SQL:
 *
 * - `validateDirectoryHandle` duck-types a genuine directory handle
 *   (`kind === 'directory'`, non-empty `name`, `isSameEntry` function) so
 *   plain objects fail fast before touching the channel;
 * - `buildAddRootRequest` validates one upload (`handle` + resolved
 *   `CoreScanSettings` + durable request id) for the `add_root` channel;
 * - `buildStagedRootCommand` builds the core `root` command from a staged
 *   capability key plus display path (worker-side, after `stage()`), reusing
 *   the catalog root validation so staged keys cannot drift from the JSON
 *   path.
 *
 * Nothing here stages handles, posts messages, or touches storage; the
 * worker owns staging/completion/GC and the owner client owns posting.
 */

export interface CoreAddRootRequest {
  readonly handle: unknown;
  readonly settings: CoreScanSettings;
  readonly request: string;
}

function isDirectoryHandle(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const handle = value as { kind?: unknown; name?: unknown; isSameEntry?: unknown };
  return (
    handle.kind === 'directory' &&
    typeof handle.name === 'string' &&
    handle.name.length > 0 &&
    typeof handle.isSameEntry === 'function'
  );
}

/** Fail fast unless `handle` looks like a genuine directory handle. */
export function validateDirectoryHandle(handle: unknown): void {
  if (!isDirectoryHandle(handle)) {
    throw new Error('Invalid directory handle: expected a genuine FileSystemDirectoryHandle');
  }
}

/** Validate one `add_root` upload before it reaches the channel. */
export function validateAddRootRequest(input: CoreAddRootRequest): void {
  validateDirectoryHandle(input.handle);
  buildScanSettings(input.settings);
  validateQueueRequestId(input.request);
}

/** Build a validated `add_root` upload (settings normalized, request kept). */
export function buildAddRootRequest(
  handle: unknown,
  settings: Partial<CoreScanSettings> | CoreScanSettings,
  request: string
): CoreAddRootRequest {
  const resolved = buildScanSettings(settings);
  const built: CoreAddRootRequest = { handle, settings: resolved, request };
  validateAddRootRequest(built);
  return built;
}

/**
 * Build the core `root` command for a staged directory capability.
 * `key` is the worker-assigned stage key (`${request}/root`);
 * `displayPath` is the picked directory name. Validation reuses the catalog
 * root path so staged uploads cannot drift from JSON root commands.
 */
export function buildStagedRootCommand(
  key: string,
  displayPath: string,
  settings: Partial<CoreScanSettings> | CoreScanSettings
): CoreCatalogCommand {
  validateCapabilityKey(key);
  if (typeof displayPath !== 'string' || displayPath.length === 0 || displayPath.includes('\0')) {
    throw new Error('Invalid staged root display path: expected non-empty string without NUL');
  }
  const resolved = buildScanSettings(settings);
  const command = buildAddRootCommand({
    source: { key, kind: 'browser_handle', locator: key, display_path: displayPath },
    libraryMode: resolved.scan_on_launch ? 'launch' : 'manual',
    verifyAddedFiles: resolved.verify_unknown
  });
  // Keep probe concurrency caller-supplied: the Svelte folder mapper pins 2,
  // while handle uploads may carry a tuned value through `settings`.
  if (command.kind === 'root') {
    command.root.settings = resolved;
    validateRootInput(command.root);
  }
  return command;
}
