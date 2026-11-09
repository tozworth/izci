import { describe, expect, it } from 'vitest';
import { buildAddMediaCommand, type CoreCatalogCommand } from './catalog-commands';
import type { ProbeMediaInput } from './probe-input';
import { buildAddInputs, CATALOG_ADD_MAX_JSON, encodeAddMediaCommand, postAddMediaBatches, splitAddMediaBatches } from './catalog-add';
import type { CoreOwnerClient } from './owner-client';
import type { CoreQueueCommand } from './queue-commands';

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

/** Stub owner client: records catalog commands, refuses the queue channel. */
function stubClient(failOn = -1) {
  const posted: CoreCatalogCommand[] = [];
  const client = {
    queue: (_command: CoreQueueCommand) => {
      throw new Error('add posts catalog-channel only');
    },
    catalog: (command: CoreCatalogCommand) => {
      posted.push(command);
      if (posted.length === failOn) return Promise.reject(new Error('owner add failed'));
      return Promise.resolve({ added: posted.length, revision: posted.length });
    }
  } as unknown as CoreOwnerClient;
  return { client, posted };
}

describe('add batch posting', () => {
  it('posts one batch to the catalog channel and collects the outcome', async () => {
    const { client, posted } = stubClient();
    const outcomes = await postAddMediaBatches(client, [entry(1), entry(2)]);
    expect(posted).toHaveLength(1);
    expect(posted[0]?.kind).toBe('add');
    expect(outcomes).toHaveLength(1);
  });

  it('posts oversized corpora batch by batch in input order', async () => {
    const { client, posted } = stubClient();
    const media = Array.from({ length: 257 }, (_, index) => entry(index));
    const outcomes = await postAddMediaBatches(client, media);
    expect(posted).toHaveLength(2);
    const first = posted[0];
    const second = posted[1];
    if (first?.kind !== 'add' || second?.kind !== 'add') throw new Error('expected add');
    expect(first.media).toHaveLength(256);
    expect(second.media).toHaveLength(1);
    expect(outcomes).toHaveLength(2);
  });

  it('validates before posting anything', async () => {
    const { client, posted } = stubClient();
    await expect(postAddMediaBatches(client, [])).rejects.toThrow('non-empty media array');
    expect(posted).toEqual([]);
  });

  it('propagates batch failures after earlier batches landed', async () => {
    const { client, posted } = stubClient(2);
    const media = Array.from({ length: 257 }, (_, index) => entry(index));
    await expect(postAddMediaBatches(client, media)).rejects.toThrow('owner add failed');
    expect(posted).toHaveLength(2);
  });
});
