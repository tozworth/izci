import { describe, expect, it } from 'vitest';
import { clearLaunchQueue, launchRootIds, nextLaunchRoot } from './scan-launch';
import type { CoreManagedRoot } from './scan-roots';

function root(id: number, scanOnLaunch: boolean): CoreManagedRoot {
  return {
    id,
    revision: 1,
    config: {
      source: { key: `cap/root-${id}`, kind: 'browser_handle', locator: `cap/root-${id}`, display_path: `Music ${id}` },
      settings: { recursive: true, scan_on_launch: scanOnLaunch, verify_unknown: true, probe_concurrency: 2 }
    }
  };
}

describe('launch-scan ordering', () => {
  it('queues launch roots in root order', () => {
    expect(launchRootIds([root(3, true), root(1, false), root(2, true)])).toEqual([3, 2]);
    expect(launchRootIds([])).toEqual([]);
    expect(launchRootIds([root(1, false)])).toEqual([]);
  });

  it('drains one root at a time', () => {
    const first = nextLaunchRoot([3, 2]);
    expect(first).toEqual({ id: 3, rest: [2] });
    const second = nextLaunchRoot(first!.rest);
    expect(second).toEqual({ id: 2, rest: [] });
    expect(nextLaunchRoot(second!.rest)).toBeNull();
    expect(nextLaunchRoot([])).toBeNull();
  });

  it('clears pending launches on manual start and rejects bad roots', () => {
    expect(clearLaunchQueue()).toEqual([]);
    expect(() => launchRootIds([{ ...root(1, true), id: 0 }])).toThrow();
  });
});
