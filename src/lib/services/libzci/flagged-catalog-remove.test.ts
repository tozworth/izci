import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from './flagged-binding';
import { removeFlaggedMedia } from './flagged-catalog-remove';
import type { CoreProfileStore } from './profile-store';

const CATALOG_OUTCOME = { duplicate: false, revision: 6, media: [], bookmark: null, root: null, scan: null };

function publishFake(): { catalog: ReturnType<typeof vi.fn> } {
  const catalog = vi.fn(async (..._args: unknown[]) => ({ ...CATALOG_OUTCOME }));
  const store = { client: { catalog } } as unknown as CoreProfileStore;
  setFlaggedBinding({ store, close: () => undefined } as unknown as FlaggedBinding);
  return { catalog };
}

describe('flagged catalog remove action', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('rejects while the flag is off', async () => {
    await expect(removeFlaggedMedia([3])).rejects.toThrow('?libzci-profile=1');
  });

  it('posts media ids through the catalog remove channel', async () => {
    const { catalog } = publishFake();
    await expect(removeFlaggedMedia([3, 1])).resolves.toHaveLength(1);
    expect(catalog).toHaveBeenCalledTimes(1);
    expect(catalog.mock.calls[0]?.[0]).toMatchObject({ kind: 'remove', media: [3, 1] });
  });

  it('validates before posting anything', async () => {
    const { catalog } = publishFake();
    await expect(removeFlaggedMedia([])).rejects.toThrow('1..256');
    await expect(removeFlaggedMedia([0])).rejects.toThrow('media id');
    expect(catalog).not.toHaveBeenCalled();
  });
});
