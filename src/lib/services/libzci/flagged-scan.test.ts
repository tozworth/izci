import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from './flagged-binding';
import { addFlaggedRoot, beginFlaggedScan, cancelFlaggedScan, removeFlaggedRoot } from './flagged-scan';
import type { CoreOwnerClient } from './owner-client';
import type { CoreProfileStore } from './profile-store';

function fakeClient(methods: Record<string, ReturnType<typeof vi.fn>>): CoreOwnerClient {
  return methods as unknown as CoreOwnerClient;
}

function publishFake(client: CoreOwnerClient): void {
  const store = { client } as unknown as CoreProfileStore;
  setFlaggedBinding({ store, close: () => undefined } as unknown as FlaggedBinding);
}

describe('flagged managed-scan actions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('rejects while the flag is off', async () => {
    const handle = { kind: 'directory', name: 'music', isSameEntry: async () => true };
    await expect(addFlaggedRoot(handle)).rejects.toThrow('?libzci-profile=1');
    await expect(beginFlaggedScan(3)).rejects.toThrow('?libzci-profile=1');
    await expect(cancelFlaggedScan('scan-1-abc')).rejects.toThrow('?libzci-profile=1');
    await expect(removeFlaggedRoot(3)).rejects.toThrow('?libzci-profile=1');
  });

  it('adds a picked folder through the owner addRoot', async () => {
    const addRoot = vi.fn(async () => ({ duplicate: false, revision: 8, media: [], bookmark: null, root: 5, scan: null }));
    publishFake(fakeClient({ addRoot }));
    const handle = { kind: 'directory', name: 'music', isSameEntry: async () => true };
    await expect(addFlaggedRoot(handle, { libraryMode: 'launch', verifyAddedFiles: true })).resolves.toMatchObject({ root: 5 });
    expect(addRoot).toHaveBeenCalledTimes(1);
    const [passedHandle, passedSettings] = addRoot.mock.calls[0] as unknown as [unknown, { scan_on_launch: boolean; verify_unknown: boolean }];
    expect((passedHandle as { name: string }).name).toBe('music');
    expect(passedSettings.scan_on_launch).toBe(true);
    expect(passedSettings.verify_unknown).toBe(true);
  });

  it('begins and cancels scans through the pinned intent contract', async () => {
    const beginScan = vi.fn(async () => ({ token: 'scan-1-abc', root: { id: 3 } }));
    const cancelScan = vi.fn(async () => undefined);
    publishFake(fakeClient({ beginScan, cancelScan }));
    await expect(beginFlaggedScan(3)).resolves.toMatchObject({ token: 'scan-1-abc' });
    expect(beginScan).toHaveBeenCalledWith(3);
    await cancelFlaggedScan('scan-1-abc');
    expect(cancelScan).toHaveBeenCalledWith('scan-1-abc');
    await expect(beginFlaggedScan(0)).rejects.toThrow();
    await expect(cancelFlaggedScan('')).rejects.toThrow();
    const catalog = vi.fn(async () => ({ duplicate: false, revision: 9, media: [], bookmark: null, root: null, scan: null }));
    publishFake(fakeClient({ catalog }));
    await expect(removeFlaggedRoot(12)).resolves.toMatchObject({ revision: 9 });
    expect(catalog).toHaveBeenCalledTimes(1);
    await expect(removeFlaggedRoot(0)).rejects.toThrow();
  });
});
