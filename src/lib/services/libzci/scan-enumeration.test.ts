import { describe, expect, it } from 'vitest';
import {
  SCAN_ENUM_MAX_DEPTH,
  SCAN_ENUM_MAX_VISITED,
  enumerateScanDirectory,
  type ScanEnumDirectoryHandle,
  type ScanEnumFileHandle
} from './scan-enumeration';

function file(name: string): ScanEnumFileHandle {
  return { kind: 'file', name };
}

function directory(name: string, entries: (ScanEnumFileHandle | ScanEnumDirectoryHandle)[] = []): ScanEnumDirectoryHandle {
  return {
    kind: 'directory',
    name,
    values: async function* () {
      for (const entry of entries) yield entry;
    }
  };
}

async function collect(root: ScanEnumDirectoryHandle, options?: Parameters<typeof enumerateScanDirectory>[1]): Promise<string[]> {
  const paths: string[] = [];
  for await (const entry of enumerateScanDirectory(root, options)) paths.push(entry.path);
  return paths;
}

describe('scan enumeration boundary', () => {
  it('pins depth and visited budgets', () => {
    expect(SCAN_ENUM_MAX_DEPTH).toBe(64);
    expect(SCAN_ENUM_MAX_VISITED).toBe(1_000_000);
  });

  it('yields root-relative file paths', async () => {
    const root = directory('Music', [file('one.mp3'), directory('live', [file('two.flac')])]);
    await expect(collect(root)).resolves.toEqual(['one.mp3', 'live/two.flac']);
    await expect(collect(root, { recursive: false })).resolves.toEqual(['one.mp3']);
  });

  it('aborts on cancellation without further yields', async () => {
    let calls = 0;
    const root = directory('Music', [file('one.mp3'), file('two.mp3'), file('three.mp3')]);
    const paths: string[] = [];
    await expect(async () => {
      for await (const entry of enumerateScanDirectory(root, {
        check: () => {
          calls += 1;
          if (calls > 1) throw new Error('Scan cancelled');
        }
      })) {
        paths.push(entry.path);
      }
    }).rejects.toThrow('Scan cancelled');
    expect(paths).toEqual(['one.mp3']);
  });

  it('enforces depth and visited budgets', async () => {
    let deep: ScanEnumDirectoryHandle = directory('leaf', [file('deep.mp3')]);
    for (let depth = 0; depth < SCAN_ENUM_MAX_DEPTH; depth += 1) {
      deep = directory(`level-${depth}`, [deep]);
    }
    await expect(collect(directory('Music', [deep]))).rejects.toThrow('depth exceeds 64');
    const wide = directory('Music', [file('a.mp3'), file('b.mp3'), file('c.mp3')]);
    await expect(collect(wide, { maxVisited: 2 })).rejects.toThrow('visited-entry budget exceeded');
    await expect(collect(wide, { maxVisited: 3 })).resolves.toEqual(['a.mp3', 'b.mp3', 'c.mp3']);
  });

  it('rejects malformed handles', async () => {
    await expect(collect({ kind: 'file', name: 'x' } as never)).rejects.toThrow('expected a directory');
    await expect(collect(directory('Music', [{ kind: 'file', name: '' }]))).rejects.toThrow('plain file name');
  });
});
