/**
 * Shared core source-reference shape and validation (leaf module).
 *
 * Domain rows persist only `{key,kind,locator,display_path}`; handles, blobs
 * and URLs never enter domain storage. Both the queue-command builders
 * (`queue-commands.ts`) and the snapshot validators (`queue-snapshot.ts`)
 * import from here so those boundaries cannot form an import cycle; the type
 * and validator are re-exported through both for existing importers.
 * Nothing here posts messages, touches handles, or writes storage.
 */

export type CoreSourceKind = 'native_path' | 'browser_handle' | 'ephemeral';

export interface CoreSourceReference {
  key: string;
  kind: CoreSourceKind;
  locator: string;
  display_path: string;
}

export const CORE_MAX_SOURCE_TEXT = 8_192;

function isNonEmptyBoundedText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= CORE_MAX_SOURCE_TEXT &&
    !value.includes('\0')
  );
}

/** Mirror of `libzci::queue::SourceReference::validate`. */
export function validateSourceReference(source: CoreSourceReference): void {
  if (
    !isNonEmptyBoundedText(source.key) ||
    !isNonEmptyBoundedText(source.locator) ||
    !isNonEmptyBoundedText(source.display_path)
  ) {
    throw new Error('Invalid source reference: key/locator/display_path must be 1..8192 chars');
  }
  if (source.kind !== 'native_path' && source.kind !== 'browser_handle' && source.kind !== 'ephemeral') {
    throw new Error(`Invalid source kind: ${String(source.kind)}`);
  }
}
