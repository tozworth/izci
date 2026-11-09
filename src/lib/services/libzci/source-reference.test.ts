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
});
