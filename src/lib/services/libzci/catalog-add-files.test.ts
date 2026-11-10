import { describe, expect, it, vi } from 'vitest';
import { buildCatalogAddFiles, type CatalogAddFilesDeps } from './catalog-add-files';
import type { ProbeFacts } from './probe-input';

function file(name = 'tone.wav', size = 16): File {
  return new File([new Uint8Array(size)], name, { type: 'audio/wav' });
}

function audioFacts(): ProbeFacts {
  return {
    kind: 'audio',
    facts: { provider: { id: 'org.xiph.opus' }, rate: 48_000, total: 96_000, comments: [['TITLE', 'Tone']] }
  };
}

function deps(overrides: Partial<CatalogAddFilesDeps> = {}): CatalogAddFilesDeps & { staged: string[] } {
  const staged: string[] = [];
  return {
    staged,
    stage: vi.fn(async (handle: unknown, key: string) => {
      staged.push(key);
      return `staged:${key}`;
    }),
    probe: vi.fn(async () => audioFacts()),
    isKnownExtension: (extension: string) => ['wav', 'opus', 'png'].includes(extension),
    normalizeAudio: vi.fn(() => ({ title: 'Tone' })),
    normalizeImage: vi.fn(() => ({ title: 'Pic' })),
    ...overrides
  };
}

describe('worker-side add_files media builder', () => {
  it('builds ephemeral entries with normalized metadata', async () => {
    const built = deps();
    const entries = await buildCatalogAddFiles(
      { files: [file(), file('b.opus')], handles: [], verifyUnknown: true, request: 'req-1/add_files' },
      built
    );
    expect(entries).toHaveLength(2);
    expect(entries[0]?.kind).toBe('ephemeral');
    expect(entries[0]?.input.source).toMatchObject({
      key: 'req-1/add_files/0',
      kind: 'ephemeral',
      locator: 'req-1/add_files/0'
    });
    expect(entries[0]?.input.kind).toBe('audio');
    expect(entries[0]?.input.metadata).toEqual({ title: 'Tone' });
    expect(entries[0]?.input.source_revision).toBe(`${16}:${entries[0]?.file.lastModified}`);
    expect(built.stage).not.toHaveBeenCalled();
    expect(built.probe).toHaveBeenCalledTimes(2);
  });

  it('stages handle-backed sources as restorable capabilities', async () => {
    const built = deps();
    const handle = { kind: 'file', name: 'tone.wav', isSameEntry: async () => true };
    const entries = await buildCatalogAddFiles(
      { files: [file()], handles: [handle], verifyUnknown: true, request: 'req-2/add_files' },
      built
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.kind).toBe('browser_handle');
    expect(entries[0]?.input.source).toMatchObject({
      key: 'staged:req-2/add_files/0',
      kind: 'browser_handle',
      locator: 'staged:req-2/add_files/0'
    });
  });

  it('maps module providers and images to catalog kinds', async () => {
    const built = deps({
      probe: vi.fn(async (candidate: File): Promise<ProbeFacts> =>
        candidate.name.endsWith('.png')
          ? { kind: 'image', facts: { width: 4, height: 4 } }
          : { kind: 'audio', facts: { provider: { id: 'org.openmpt.libopenmpt' }, rate: 48_000, total: null, comments: [] } }
      )
    });
    const entries = await buildCatalogAddFiles(
      { files: [file('song.mod'), file('pic.png')], handles: [], verifyUnknown: true, request: 'r/a' },
      built
    );
    expect(entries.map((entry) => entry.input.kind)).toEqual(['module', 'image']);
    expect(built.normalizeImage).toHaveBeenCalledTimes(1);
  });

  it('skips unknown extensions when verification is off', async () => {
    const built = deps();
    const entries = await buildCatalogAddFiles(
      { files: [file('notes.txt'), file('tone.wav')], handles: [], verifyUnknown: false, request: 'r/a' },
      built
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.file.name).toBe('tone.wav');
    expect(built.probe).toHaveBeenCalledTimes(1);
  });

  it('rejects bad uploads and failing probes before any command', async () => {
    const built = deps();
    await expect(
      buildCatalogAddFiles({ files: [], handles: [], verifyUnknown: true, request: 'r/a' }, built)
    ).rejects.toThrow('1..256');
    const failing = deps({ probe: vi.fn(async () => { throw new Error('nope'); }) });
    await expect(
      buildCatalogAddFiles({ files: [file()], handles: [], verifyUnknown: true, request: 'r/a' }, failing)
    ).rejects.toThrow('nope');
    expect(failing.stage).not.toHaveBeenCalled();
  });
});
