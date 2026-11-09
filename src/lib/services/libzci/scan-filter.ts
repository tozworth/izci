/**
 * Scan extension filter for managed-root scans.
 *
 * Enumeration yields every file; probing is bounded work, so unknown
 * extensions skip before any probe unless the root opts into verification
 * (`settings.verify_unknown`, mirroring the crude `BrowserCatalog.run`).
 * Probe failures on unknown extensions with `unsupported`/`corrupt` outcomes
 * count as ignored rather than failing the scan; every other failure aborts
 * it. This module pins the pure filter so enumeration, probing, and staging
 * agree before workers or SQL are involved.
 *
 * The known-extension predicate itself stays injected: production passes the
 * generated `known_extension` from `libzci_web.js`, tests pass a stub.
 * Nothing here enumerates, probes bytes, stages media, or writes SQL.
 */

/** Lowercase extension for a file name (`archive.tar.gz` → `gz`, `Makefile` → `makefile`). */
export function scanExtensionForName(name: string): string {
  if (typeof name !== 'string' || name.length === 0 || name.includes('\0')) {
    throw new Error('Invalid scan file name: expected non-empty text without NUL');
  }
  const dot = name.lastIndexOf('.');
  const ext = (dot < 0 ? name : name.slice(dot + 1)).toLowerCase();
  if (ext.includes('\0')) throw new Error('Invalid scan extension: unexpected NUL');
  return ext;
}

/**
 * True when the file must be probed: known extensions always probe;
 * unknown extensions probe only under `verify_unknown`.
 */
export function shouldProbeExtension(extension: string, verifyUnknown: boolean, isKnownExtension: (ext: string) => boolean): boolean {
  if (typeof extension !== 'string' || extension.includes('\0')) {
    throw new Error('Invalid scan extension: expected text without NUL');
  }
  if (typeof verifyUnknown !== 'boolean') throw new Error('Invalid verify_unknown: expected boolean');
  if (isKnownExtension(extension)) return true;
  return verifyUnknown;
}

export type ProbeFailureDisposition = 'ignore' | 'fail';

/**
 * Classify a probe failure: unknown extensions that fail as `unsupported` or
 * `corrupt` are ignored (counted, scan continues); everything else fails the
 * scan. Known extensions always fail the scan on probe error.
 */
export function classifyProbeFailure(
  extension: string,
  verifyUnknown: boolean,
  failureKind: string,
  isKnownExtension: (ext: string) => boolean
): ProbeFailureDisposition {
  if (shouldProbeExtension(extension, verifyUnknown, isKnownExtension) === false) return 'ignore';
  if (!isKnownExtension(extension) && (failureKind === 'unsupported' || failureKind === 'corrupt')) {
    return 'ignore';
  }
  return 'fail';
}
