import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from './flagged-binding';
import { queryFlaggedGroups } from './flagged-browse';
import type { CoreProfileStore } from './profile-store';

function publishFake(client: unknown): void {
  const store = { client } as unknown as CoreProfileStore;
  setFlaggedBinding({ store, close: () => undefined } as unknown as FlaggedBinding);
}

describe('flagged catalog browsing', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('rejects while the flag is off', async () => {
    await expect(queryFlaggedGroups('kind')).rejects.toThrow('?libzci-profile=1');
  });

  it('rolls catalog rows up through the pinned intent contract', async () => {
    const queryGroups = vi.fn(async (..._args: unknown[]) => ({ revision: 3, total: 2, groups: [{ key: ['audio'], count: 1 }] }));
    publishFake({ queryGroups });
    await expect(queryFlaggedGroups('kind')).resolves.toMatchObject({ total: 2 });
    expect(queryGroups).toHaveBeenCalledTimes(1);
    const [by, query] = queryGroups.mock.calls[0] as unknown as [string, { collection: string }];
    expect(by).toBe('kind');
    expect(query.collection).toBe('library');
    await expect(queryFlaggedGroups('mood' as never)).rejects.toThrow();
    await expect(queryFlaggedGroups('kind', { limit: 0 })).rejects.toThrow();
    expect(queryGroups).toHaveBeenCalledTimes(1);
  });
});
