import { describe, expect, it } from 'vitest';
import { runScan, type ScanRunAdapters, type ScanRunFileHandle } from './scan-run';
import type { ScanEnumDirectoryHandle } from './scan-enumeration';
import type { ProbeFacts } from './probe-input';

function mockFile(name: string, size = 100, lastModified = 7): ScanRunFileHandle {
  return {
    kind: 'file',
    name,
    getFile: async () => new File(['x'.repeat(Math.min(size, 64))], name, { lastModified })
  } as unknown as ScanRunFileHandle;
}

function mockDir(name: string, entries: (ScanRunFileHandle | ScanEnumDirectoryHandle)[] = []): ScanEnumDirectoryHandle {
  return {
    kind: 'directory',
    name,
    values: async function* () {
      for (const entry of entries) yield entry as never;
    }
  };
}

function opusFacts(): ProbeFacts {
  return {
    kind: 'audio',
    facts: { provider: { id: 'org.xiph.opus' }, rate: 48_000, total: 48_000, comments: [], normalization_points: [] }
  };
}

function moduleFacts(): ProbeFacts {
  return {
    kind: 'audio',
    facts: { provider: { id: 'org.openmpt.libopenmpt' }, rate: 48_000, total: 96_000, comments: [], normalization_points: [] }
  };
}

function adaptersFor(probe: ScanRunAdapters['probe']): {
  adapters: ScanRunAdapters;
  staged: { token: string; count: number }[];
} {
  const staged: { token: string; count: number }[] = [];
  let digest = 0;
  const adapters: ScanRunAdapters = {
    enumerate: async function* (root, options) {
      const { enumerateScanDirectory } = await import('./scan-enumeration');
      for await (const entry of enumerateScanDirectory(root, options)) {
        yield entry as never;
      }
    },
    probe,
    isKnownExtension: (ext) => ['mp3', 'mod', 'png'].includes(ext),
    normalizeAudio: (_facts, _duration, displayPath) => ({ title: displayPath }),
    normalizeImage: (_facts, displayPath) => ({ title: displayPath }),
    digestPath: async () => {
      digest += 1;
      return digest.toString(16).padStart(64, '0');
    },
    stageHandle: async (_handle, key) => key,
    stageBatch: async (token, batch) => {
      staged.push({ token, count: batch.length });
    }
  };
  return { adapters, staged };
}

const input = (root: ScanEnumDirectoryHandle) => ({
  root,
  rootKey: 'cap/root',
  rootDisplayPath: 'Music',
  settings: { recursive: true, verify_unknown: false },
  token: 'token-1'
});

describe('scan run orchestration', () => {
  it('walks, filters, probes, and stages accepted inputs', async () => {
    const root = mockDir('Music', [mockFile('one.mp3'), mockFile('song.mod'), mockFile('notes.xyz'), mockFile('cover.png')]);
    const { adapters, staged } = adaptersFor(async (file) => {
      if (file.name.endsWith('.mod')) return moduleFacts();
      if (file.name.endsWith('.png')) return { kind: 'image', facts: {} };
      return opusFacts();
    });
    const counts = await runScan(input(root), adapters);
    expect(counts).toMatchObject({ visited: 4, accepted: 3, ignored: 1, staged: 3, batches: 1 });
    expect(staged).toEqual([{ token: 'token-1', count: 3 }]);
  });

  it('ignores unknown probe failures but fails known ones', async () => {
    const throwing = (kind: string) => async (file: { name: string }): Promise<ProbeFacts> => {
      if (file.name.endsWith('.xyz')) throw Object.assign(new Error('nope'), { kind });
      return opusFacts();
    };
    const root = mockDir('Music', [mockFile('a.xyz')]);
    const open = adaptersFor(throwing('unsupported'));
    await expect(
      runScan({ ...input(root), settings: { recursive: true, verify_unknown: true } }, open.adapters)
    ).resolves.toMatchObject({ visited: 1, accepted: 0, ignored: 1, staged: 0, batches: 0 });
    const failing = adaptersFor(throwing('decoder-failure'));
    await expect(
      runScan({ ...input(root), settings: { recursive: true, verify_unknown: true } }, failing.adapters)
    ).rejects.toThrow('nope');
    const knownFail = adaptersFor(async () => {
      throw Object.assign(new Error('bad'), { kind: 'corrupt' });
    });
    await expect(runScan(input(mockDir('Music', [mockFile('hit.mp3')])), knownFail.adapters)).rejects.toThrow('bad');
  });

  it('fails when source bytes change during the probe', async () => {
    const handle = mockFile('one.mp3');
    let calls = 0;
    handle.getFile = async () => {
      calls += 1;
      return new File(['x'], 'one.mp3', { lastModified: calls === 1 ? 7 : 8 });
    };
    const { adapters } = adaptersFor(async () => opusFacts());
    await expect(runScan(input(mockDir('Music', [handle])), adapters)).rejects.toThrow('Source changed during scan');
  });

  it('splits large corpora into stage batches and honors cancellation', async () => {
    const files = Array.from({ length: 257 }, (_, index) => mockFile(`t${index}.mp3`));
    const { adapters, staged } = adaptersFor(async () => opusFacts());
    const counts = await runScan(input(mockDir('Music', files)), adapters);
    expect(counts).toMatchObject({ visited: 257, accepted: 257, staged: 257, batches: 2 });
    expect(staged.map((batch) => batch.count)).toEqual([256, 1]);
    const cancelling = adaptersFor(async () => opusFacts());
    await expect(
      runScan({ ...input(mockDir('Music', files)), check: () => { throw new Error('Scan cancelled'); } }, cancelling.adapters)
    ).rejects.toThrow('Scan cancelled');
  });

  it('reports monotonic progress per entry and batch', async () => {
    const root = mockDir('Music', [mockFile('one.mp3'), mockFile('notes.xyz'), mockFile('two.mp3')]);
    const { adapters } = adaptersFor(async () => opusFacts());
    const seen: { visited: number; accepted: number; ignored: number }[] = [];
    const counts = await runScan(
      {
        ...input(root),
        onProgress: ({ visited, accepted, ignored }) => seen.push({ visited, accepted, ignored })
      },
      adapters
    );
    expect(counts).toMatchObject({ visited: 3, accepted: 2, ignored: 1 });
    expect(seen.length).toBeGreaterThan(0);
    const last = seen[seen.length - 1]!;
    expect(last).toEqual({ visited: 3, accepted: 2, ignored: 1 });
    for (let index = 1; index < seen.length; index += 1) {
      expect(seen[index]!.visited).toBeGreaterThanOrEqual(seen[index - 1]!.visited);
      expect(seen[index]!.accepted).toBeGreaterThanOrEqual(seen[index - 1]!.accepted);
      expect(seen[index]!.ignored).toBeGreaterThanOrEqual(seen[index - 1]!.ignored);
    }
  });
});
