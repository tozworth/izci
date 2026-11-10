import { describe, expect, it } from 'vitest';
import { buildAddFilesRequest, validateAddFilesRequest, validateFileHandle } from './add-files-request';

function file(name = 'tone.wav', size = 1024): File {
  return new File([new Uint8Array(size)], name, { type: 'audio/wav' });
}

function fileHandle(name = 'tone.wav'): unknown {
  return { kind: 'file', name, isSameEntry: async () => true };
}

describe('catalog add_files upload', () => {
  it('accepts ephemeral batches and handle-backed batches', () => {
    const ephemeral = buildAddFilesRequest([file(), file('b.opus')], [], true, 'req-1/add_files');
    expect(ephemeral.files).toHaveLength(2);
    expect(ephemeral.handles).toEqual([]);
    expect(ephemeral.verifyUnknown).toBe(true);
    const backed = buildAddFilesRequest([file()], [fileHandle()], false, 'req-2/add_files');
    expect(backed.handles).toHaveLength(1);
    expect(backed.verifyUnknown).toBe(false);
  });

  it('rejects empty/oversized batches and non-File entries', () => {
    expect(() => buildAddFilesRequest([], [], true, 'req-1/add_files')).toThrow('1..256');
    expect(() =>
      buildAddFilesRequest(new Array(257).fill(file()), [], true, 'req-1/add_files')
    ).toThrow('1..256');
    expect(() =>
      buildAddFilesRequest(['nope' as never], [], true, 'req-1/add_files')
    ).toThrow('genuine File');
    const big = new File([new Uint8Array(8)], 'big.wav');
    Object.defineProperty(big, 'size', { value: 2_147_483_648 });
    expect(() => buildAddFilesRequest([big], [], true, 'req-1/add_files')).toThrow('1 GiB');
  });

  it('rejects mismatched handles and non-file handles', () => {
    expect(() => buildAddFilesRequest([file(), file()], [fileHandle()], true, 'r/a')).toThrow(
      'one per file'
    );
    expect(() => buildAddFilesRequest([file()], [{ kind: 'directory', name: 'd', isSameEntry: async () => true }], true, 'r/a')).toThrow(
      'FileSystemFileHandle'
    );
    expect(() => validateFileHandle(null)).toThrow('FileSystemFileHandle');
    expect(() => validateAddFilesRequest({ files: [file()], handles: [], verifyUnknown: 'yes' as never, request: 'r/a' })).toThrow(
      'verifyUnknown'
    );
    expect(() => buildAddFilesRequest([file()], [], true, '')).toThrow('request id');
  });
});
