import { describe, expect, it } from 'vitest';
import { buildAddMediaCommand } from './catalog-commands';
import type { ProbeMediaInput } from './probe-input';
import { CATALOG_ADD_MAX_JSON, encodeAddMediaCommand, splitAddMediaBatches } from './catalog-add';

function entry(index: number, title = `Track ${index}`): ProbeMediaInput {
  return {
    source: { key: `cap/file-${index}`, kind: 'browser_handle', locator: `cap/file-${index}`, display_path: `Music/${index}.mp3` },
    source_revision: '10:3',
    kind: 'audio',
    metadata: { title }
  };
}

describe('catalog add batch splitter', () => {
  it('keeps small corpora in one validated batch', () => {
    const media = [entry(1), entry(2)];
    const batches = splitAddMediaBatches(media);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(2);
    expect(JSON.parse(encodeAddMediaCommand(batches[0]!))).toEqual(buildAddMediaCommand(media));
  });

  it('splits at the 256-entry core bound in stable order', () => {
    const media = Array.from({ length: 257 }, (_, index) => entry(index));
    const batches = splitAddMediaBatches(media);
    expect(batches).toHaveLength(2);
    expect(batches[0]).toHaveLength(256);
    expect(batches[1]).toHaveLength(1);
    expect(batches[0]![0]).toEqual(media[0]);
    expect(batches[1]![0]).toEqual(media[256]);
  });

  it('rejects empty corpora and oversized single entries', () => {
    expect(() => splitAddMediaBatches([])).toThrow('non-empty media array');
    const huge: ProbeMediaInput = {
      ...entry(1),
      metadata: { title: 'x'.repeat(CATALOG_ADD_MAX_JSON) }
    };
    expect(() => splitAddMediaBatches([huge])).toThrow('single entry exceeds 4 MiB');
    expect(() => encodeAddMediaCommand([])).toThrow('1..256');
  });
});
