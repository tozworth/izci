import { describe, expect, it, vi } from 'vitest';
import { createScanWorkerAdapters, digestScanPath, runWorkerScan } from './scan-worker-adapters';
import type { ScanEnumDirectoryHandle } from './scan-enumeration';
import type { ProbeFacts } from './probe-input';

function opusFacts(): ProbeFacts {
  return {
    kind: 'audio',
    facts: { provider: { id: 'org.xiph.opus' }, rate: 48_000, total: 48_000, comments: [], normalization_points: [] }
  };
}

describe('scan worker adapters', () => {
  it('digests scan paths with stable SHA-256 hex', async () => {
    // SHA-256("abc") reference vector.
    await expect(digestScanPath('abc')).resolves.toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const first = await digestScanPath('live/two.flac');
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    await expect(digestScanPath('live/two.flac')).resolves.toBe(first);
    await expect(digestScanPath('')).rejects.toThrow();
  });

  it('runs scans through worker dependencies', async () => {
    const stage = vi.fn(async (_handle: unknown, key: string) => key);
    const stageScan = vi.fn(() => BigInt(1));
    const root: ScanEnumDirectoryHandle = {
      kind: 'directory',
      name: 'Music',
      values: async function* () {
        yield {
          kind: 'file',
          name: 'one.mp3',
          getFile: async () => new File(['audio'], 'one.mp3', { lastModified: 7 })
        } as never;
        yield { kind: 'file', name: 'notes.xyz' } as never;
      }
    };
    const counts = await runWorkerScan(
      {
        root,
        rootKey: 'cap/root',
        rootDisplayPath: 'Music',
        settings: { recursive: true, verify_unknown: false },
        token: 'token-1'
      },
      {
        handles: { stage },
        core: { stage_scan: stageScan },
        wasm: {
          isKnownExtension: (ext) => ext === 'mp3',
          normalizeAudio: (_comments, _duration, displayPath) => ({ title: displayPath }),
          normalizeImage: (_facts, displayPath) => ({ title: displayPath }),
          probe: async () => opusFacts()
        }
      }
    );
    expect(counts).toMatchObject({ visited: 2, accepted: 1, ignored: 1, staged: 1, batches: 1 });
    expect(stage).toHaveBeenCalledOnce();
    expect(stageScan).toHaveBeenCalledOnce();
    const [token, payload] = stageScan.mock.calls[0] as unknown as [string, string];
    expect(token).toBe('token-1');
    expect(JSON.parse(payload)).toHaveLength(1);
  });

  it('delegates enumerate/probe/normalize to the injected adapters', async () => {
    const adapters = createScanWorkerAdapters({
      handles: { stage: async (_handle, key) => key },
      core: { stage_scan: () => BigInt(0) },
      wasm: {
        isKnownExtension: () => true,
        normalizeAudio: () => ({ title: 'audio' }),
        normalizeImage: () => ({ title: 'image' }),
        probe: async () => opusFacts()
      }
    });
    expect(adapters.isKnownExtension('mp3')).toBe(true);
    await expect(
      adapters.probe({ name: 'one.mp3', size: 5, lastModified: 7 } as File, true)
    ).resolves.toMatchObject({ kind: 'audio' });
    expect(adapters.normalizeAudio({ provider: { id: 'x' }, rate: 48_000, total: 1, comments: [] }, 1, 'Music/one.mp3')).toEqual({
      title: 'audio'
    });
  });
});
