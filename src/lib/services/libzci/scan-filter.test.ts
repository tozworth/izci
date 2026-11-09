import { describe, expect, it } from 'vitest';
import { classifyProbeFailure, scanExtensionForName, shouldProbeExtension } from './scan-filter';

const known = new Set(['mp3', 'flac', 'ogg', 'opus', 'wav', 'mod']);
const isKnown = (ext: string): boolean => known.has(ext);

describe('scan extension filter', () => {
  it('extracts lowercase extensions', () => {
    expect(scanExtensionForName('one.MP3')).toBe('mp3');
    expect(scanExtensionForName('archive.tar.gz')).toBe('gz');
    expect(scanExtensionForName('Makefile')).toBe('makefile');
    expect(() => scanExtensionForName('')).toThrow();
  });

  it('gates probing on verify_unknown for unknown extensions', () => {
    expect(shouldProbeExtension('mp3', false, isKnown)).toBe(true);
    expect(shouldProbeExtension('mp3', true, isKnown)).toBe(true);
    expect(shouldProbeExtension('xyz', true, isKnown)).toBe(true);
    expect(shouldProbeExtension('xyz', false, isKnown)).toBe(false);
  });

  it('ignores unknown-extension probe failures, fails everything else', () => {
    expect(classifyProbeFailure('xyz', true, 'unsupported', isKnown)).toBe('ignore');
    expect(classifyProbeFailure('xyz', true, 'corrupt', isKnown)).toBe('ignore');
    expect(classifyProbeFailure('xyz', true, 'decoder-failure', isKnown)).toBe('fail');
    expect(classifyProbeFailure('mp3', true, 'corrupt', isKnown)).toBe('fail');
    // Skipped before probing counts as ignored without a probe outcome.
    expect(classifyProbeFailure('xyz', false, 'unsupported', isKnown)).toBe('ignore');
  });
});
