import { describe, expect, it } from 'vitest';
import type { CoreSourceReference } from './queue-snapshot';
import { planRootCommand } from './managed-root-map';

function source(overrides: Partial<CoreSourceReference> = {}): CoreSourceReference {
  return {
    key: 'cap/abc',
    kind: 'browser_handle',
    locator: 'cap/abc',
    display_path: '/music',
    ...overrides
  };
}

describe('managed-root intent dispatcher', () => {
  it('maps addRoot with launch mode opting into startup scans', () => {
    const command = planRootCommand({
      action: 'addRoot',
      input: { source: source(), libraryMode: 'launch', verifyAddedFiles: true }
    });
    expect(command.kind).toBe('root');
    if (command.kind !== 'root') throw new Error('expected root');
    expect(command.root.settings.scan_on_launch).toBe(true);
    expect(command.root.settings.verify_unknown).toBe(true);
    expect(command.root.source).toEqual(source());
  });

  it('maps addRoot with manual mode staying out of startup scans', () => {
    const command = planRootCommand({
      action: 'addRoot',
      input: { source: source(), libraryMode: 'manual', verifyAddedFiles: false }
    });
    if (command.kind !== 'root') throw new Error('expected root');
    expect(command.root.settings.scan_on_launch).toBe(false);
    expect(command.root.settings.verify_unknown).toBe(false);
  });

  it('maps removeRoot to remove_root', () => {
    expect(planRootCommand({ action: 'removeRoot', rootId: 12 })).toEqual({ kind: 'remove_root', root: 12 });
  });

  it('rejects invalid roots', () => {
    expect(() =>
      planRootCommand({ action: 'addRoot', input: { source: source({ key: '' }), libraryMode: null, verifyAddedFiles: false } })
    ).toThrow();
    expect(() => planRootCommand({ action: 'removeRoot', rootId: 0 })).toThrow('managed root id');
  });

  it('rejects unknown intents', () => {
    expect(() => planRootCommand({ action: 'rescan' } as never)).toThrow('managed-root intent');
  });
});
