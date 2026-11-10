import { describe, expect, it } from 'vitest';
import { buildAddRootRequest, buildStagedRootCommand, validateDirectoryHandle } from './add-root-request';

function directory(name = 'music'): unknown {
  return { kind: 'directory', name, isSameEntry: async () => true };
}

describe('managed-root upload request', () => {
  it('accepts genuine directory handles and normalizes settings', () => {
    expect(() => validateDirectoryHandle(directory())).not.toThrow();
    const built = buildAddRootRequest(directory(), { recursive: true, scan_on_launch: true, verify_unknown: false, probe_concurrency: 4 }, 'req-1/add_root');
    expect(built.settings.scan_on_launch).toBe(true);
    expect(built.settings.probe_concurrency).toBe(4);
    expect(built.request).toBe('req-1/add_root');
  });

  it('rejects plain objects as directory handles', () => {
    expect(() => validateDirectoryHandle(null)).toThrow('directory handle');
    expect(() => validateDirectoryHandle({ kind: 'file', name: 'one.mp3', isSameEntry: async () => true })).toThrow('directory handle');
    expect(() => validateDirectoryHandle({ kind: 'directory', name: '', isSameEntry: async () => true })).toThrow('directory handle');
    expect(() => validateDirectoryHandle({ kind: 'directory', name: 'music' })).toThrow('directory handle');
    expect(() => buildAddRootRequest({ kind: 'file', name: 'x', isSameEntry: async () => true }, {}, 'req-1/add_root')).toThrow('directory handle');
  });

  it('rejects invalid settings and request ids', () => {
    expect(() => buildAddRootRequest(directory(), { probe_concurrency: 99 }, 'req-1/add_root')).toThrow('probe_concurrency');
    expect(() => buildAddRootRequest(directory(), {}, '')).toThrow('request id');
  });

  it('builds staged root commands that reuse the catalog root contract', () => {
    const command = buildStagedRootCommand('req-1/add_root/root', 'music', { scan_on_launch: true, verify_unknown: true, probe_concurrency: 2 });
    expect(command.kind).toBe('root');
    if (command.kind !== 'root') throw new Error('expected root');
    expect(command.root.source).toEqual({ key: 'req-1/add_root/root', kind: 'browser_handle', locator: 'req-1/add_root/root', display_path: 'music' });
    expect(command.root.settings.scan_on_launch).toBe(true);
  });

  it('rejects invalid staged keys, display paths, and settings', () => {
    expect(() => buildStagedRootCommand('', 'music', {})).toThrow();
    expect(() => buildStagedRootCommand('k', '', {})).toThrow('display path');
    expect(() => buildStagedRootCommand('k', 'music', { probe_concurrency: 0 })).toThrow();
  });
});
