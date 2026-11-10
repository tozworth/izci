import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from './flagged-binding';
import { addFlaggedFiles } from './flagged-catalog-add';
import { buildAddFilesRequest } from './add-files-request';
import type { CoreProfileStore } from './profile-store';

const CATALOG_OUTCOME = { duplicate: false, revision: 5, media: [7], bookmark: null, root: null, scan: null };

function publishFake(): { addFiles: ReturnType<typeof vi.fn> } {
  const addFiles = vi.fn(async (files: File[], handles: unknown[] = [], verifyUnknown = true) => {
    buildAddFilesRequest(files, handles, verifyUnknown, 'test/add_files');
    return { ...CATALOG_OUTCOME };
  });
  const store = { client: { addFiles } } as unknown as CoreProfileStore;
  setFlaggedBinding({ store, close: () => undefined } as unknown as FlaggedBinding);
  return { addFiles };
}

function wav(name = 'tone.wav'): File {
  return new File([new Uint8Array(16)], name, { type: 'audio/wav' });
}

describe('flagged catalog add action', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('rejects while the flag is off', async () => {
    await expect(addFlaggedFiles([wav()])).rejects.toThrow('?libzci-profile=1');
  });

  it('posts picked files through the add_files channel', async () => {
    const { addFiles } = publishFake();
    await expect(addFlaggedFiles([wav(), wav('b.opus')])).resolves.toMatchObject({ revision: 5 });
    expect(addFiles).toHaveBeenCalledTimes(1);
    expect(addFiles.mock.calls[0]?.[0]).toHaveLength(2);
    expect(addFiles.mock.calls[0]?.[2]).toBe(true);
  });

  it('carries handles and the verify flag through', async () => {
    const { addFiles } = publishFake();
    const handle = { kind: 'file', name: 'tone.wav', isSameEntry: async () => true };
    await addFlaggedFiles([wav()], [handle], false);
    expect(addFiles.mock.calls[0]?.[1]).toEqual([handle]);
    expect(addFiles.mock.calls[0]?.[2]).toBe(false);
  });

  it('validates before posting anything', async () => {
    const { addFiles } = publishFake();
    await expect(addFlaggedFiles([])).rejects.toThrow('1..256');
    await expect(addFlaggedFiles(['nope' as never])).rejects.toThrow('genuine File');
  });
});
