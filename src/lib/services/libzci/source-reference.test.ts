import { describe, expect, it } from 'vitest';
import { CORE_MAX_SOURCE_TEXT, validateSourceReference } from './source-reference';

const reference = { key: 'cap/file', kind: 'browser_handle' as const, locator: 'cap/file', display_path: 'Music/one.mp3' };

describe('core source reference leaf', () => {
  it('pins the 8192-char text bound', () => {
    expect(CORE_MAX_SOURCE_TEXT).toBe(8_192);
    expect(() => validateSourceReference(reference)).not.toThrow();
  });

  it('rejects malformed references', () => {
    expect(() => validateSourceReference({ ...reference, key: '' })).toThrow('1..8192');
    expect(() => validateSourceReference({ ...reference, locator: 'x'.repeat(8193) })).toThrow();
    expect(() => validateSourceReference({ ...reference, display_path: 'has\0nul' })).toThrow();
    expect(() => validateSourceReference({ ...reference, kind: 'tape' as never })).toThrow('source kind');
  });

  it('accepts every platform source kind', () => {
    for (const kind of ['native_path', 'browser_handle', 'ephemeral'] as const) {
      expect(() => validateSourceReference({ ...reference, kind })).not.toThrow();
    }
  });

  it('rejects unknown source kinds', () => {
    for (const kind of ['', 'tape', 'BROWSER_HANDLE', 'Ephemeral', 0, null, undefined] as unknown[]) {
      expect(() => validateSourceReference({ ...reference, kind: kind as never })).toThrow('source kind');
    }
    // The valid fixture still validates after the rejection sweep.
    expect(() => validateSourceReference(reference)).not.toThrow();
  });

  it('holds every text field to 1..8192 chars without NUL', () => {
    for (const field of ['key', 'locator', 'display_path'] as const) {
      expect(() => validateSourceReference({ ...reference, [field]: 'x'.repeat(8192) })).not.toThrow();
      for (const value of ['', 'x'.repeat(8193), 'has\0nul', 7 as unknown, null as unknown, undefined as unknown] as unknown[]) {
        expect(() => validateSourceReference({ ...reference, [field]: value })).toThrow('1..8192');
      }
    }
    // The valid fixture still validates after the field sweep.
    expect(() => validateSourceReference(reference)).not.toThrow();
  });
});
