import { describe, expect, it } from 'vitest';
import { buildAddMediaCommand } from './catalog-commands';
import type { ProbeMediaInput } from './probe-input';
import { buildAddInputs, CATALOG_ADD_MAX_JSON, encodeAddMediaCommand, splitAddMediaBatches } from './catalog-add';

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

  it('builds add inputs from probe facts and normalized metadata', () => {
    const source = { key: 'cap/file', kind: 'browser_handle' as const, locator: 'cap/file', display_path: 'Music/one.mp3' };
    const file = { size: 10, lastModified: 3 };
    const audio = buildAddInputs([
      {
        file,
        source,
        facts: { kind: 'audio', facts: { provider: { id: 'org.xiph.opus' }, rate: 48_000, total: 96_000, comments: [] } },
        metadata: { title: 'One' }
      }
    ]);
    expect(audio).toHaveLength(1);
    expect(audio[0]).toMatchObject({ kind: 'audio', source_revision: '10:3', metadata: { title: 'One' } });

    const module = buildAddInputs([
      {
        file,
        source,
        facts: { kind: 'audio', facts: { provider: { id: 'org.openmpt.libopenmpt' }, rate: 48_000, total: 96_000, comments: [] } },
        metadata: { title: 'Mod' }
      }
    ]);
    expect(module[0]!.kind).toBe('module');

    const image = buildAddInputs([
      { file, source, facts: { kind: 'image', facts: { width: 10 } }, metadata: { title: 'Cover' } }
    ]);
    expect(image[0]!.kind).toBe('image');

    expect(() => buildAddInputs([])).toThrow('non-empty probe array');
    expect(() =>
      buildAddInputs([{ file, source, facts: { kind: 'audio', facts: { provider: { id: 'org.xiph.opus' }, rate: 48_000, total: 96_000, comments: [] } }, metadata: [] as never }])
    ).toThrow('expected an object document');
  });
});
