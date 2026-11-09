import { describe, expect, it } from 'vitest';
import { encodeStageBatch, splitStageBatches } from './scan-staging';
import type { ProbeMediaInput } from './probe-input';

const source = { key: 'cap/file', kind: 'browser_handle' as const, locator: 'cap/file', display_path: 'Music/one.mp3' };

function input(index: number, title = `Track ${index}`): ProbeMediaInput {
  return { source: { ...source, key: `cap/file-${index}` }, source_revision: '10:3', kind: 'audio', metadata: { title } };
}

describe('scan staging splitter', () => {
  it('keeps small corpora in one batch', () => {
    const batches = splitStageBatches([input(1), input(2)], 'token-1');
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(2);
    expect(JSON.parse(encodeStageBatch(batches[0]!, 'token-1'))).toHaveLength(2);
  });

  it('splits at the 256-entry envelope', () => {
    const media = Array.from({ length: 257 }, (_, index) => input(index));
    const batches = splitStageBatches(media, 'token-1');
    expect(batches.map((batch) => batch.length)).toEqual([256, 1]);
  });

  it('splits before the 4 MiB JSON cap', () => {
    const padding = 'x'.repeat(1024 * 1024);
    const first = input(1, padding);
    const second = input(2, padding);
    // Each ~1 MiB entry alone is fine, but pairs must not share one payload
    // once five of them would exceed the cap.
    const media = [first, second, input(3, padding), input(4, padding), input(5, padding)];
    const batches = splitStageBatches(media, 'token-1');
    expect(batches.length).toBeGreaterThan(1);
    for (const batch of batches) {
      expect(JSON.stringify(batch).length).toBeLessThanOrEqual(4 * 1024 * 1024);
    }
    const flattened = batches.flat();
    expect(flattened).toHaveLength(5);
  });

  it('rejects empty corpora, bad tokens, and unstaged singles', () => {
    expect(() => splitStageBatches([], 'token-1')).toThrow('non-empty');
    expect(() => splitStageBatches([input(1)], '')).toThrow();
    const huge = input(1, 'x'.repeat(4 * 1024 * 1024));
    expect(() => splitStageBatches([huge], 'token-1')).toThrow('exceeds 4 MiB');
    expect(() => encodeStageBatch([], 'token-1')).toThrow();
  });
});
