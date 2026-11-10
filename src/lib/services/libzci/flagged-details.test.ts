import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from './flagged-binding';
import {
  addFlaggedBookmark,
  queryFlaggedArtwork,
  queryFlaggedBookmarks,
  queryFlaggedImageSequence,
  queryFlaggedLyrics,
  queryFlaggedRendition,
  removeFlaggedBookmark
} from './flagged-details';
import type { CoreProfileStore } from './profile-store';

const LYRICS = { raw: '[00:01]with art', plain: 'with art', lines: [{ time_ms: 1000, text: 'with art' }], offset_ms: 0 };
const ARTWORK = { info: { mime: 'image/png', picture_type: 3, bytes: 3 }, bytes: new Uint8Array([1, 2, 3]) };

function fakeClient(methods: Record<string, ReturnType<typeof vi.fn>>): unknown {
  return methods;
}

function publishFake(client: unknown): void {
  const store = { client } as unknown as CoreProfileStore;
  setFlaggedBinding({ store, close: () => undefined } as unknown as FlaggedBinding);
}

describe('flagged details + entry-reads actions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('rejects while the flag is off', async () => {
    await expect(queryFlaggedLyrics(7)).rejects.toThrow('?libzci-profile=1');
    await expect(queryFlaggedArtwork(7)).rejects.toThrow('?libzci-profile=1');
    await expect(queryFlaggedRendition(7, 'artwork', 256)).rejects.toThrow('?libzci-profile=1');
    await expect(queryFlaggedBookmarks(7)).rejects.toThrow('?libzci-profile=1');
    await expect(queryFlaggedImageSequence()).rejects.toThrow('?libzci-profile=1');
    await expect(addFlaggedBookmark(7, 1.5, 'chorus')).rejects.toThrow('?libzci-profile=1');
    await expect(removeFlaggedBookmark(9)).rejects.toThrow('?libzci-profile=1');
  });

  it('reads lyrics, artwork, and renditions through the pinned intent contract', async () => {
    const queryLyrics = vi.fn(async (..._args: unknown[]) => ({ ...LYRICS }));
    const queryArtwork = vi.fn(async (..._args: unknown[]) => ({ ...ARTWORK }));
    const queryRendition = vi.fn(async (..._args: unknown[]) => ({ cache: 'miss' }));
    publishFake(fakeClient({ queryLyrics, queryArtwork, queryRendition }));
    await expect(queryFlaggedLyrics(7)).resolves.toMatchObject({ plain: 'with art' });
    expect(queryLyrics).toHaveBeenCalledWith(7);
    await expect(queryFlaggedArtwork(7)).resolves.toMatchObject({ info: { mime: 'image/png' } });
    expect(queryArtwork).toHaveBeenCalledWith(7);
    await expect(queryFlaggedRendition(7, 'artwork', 256)).resolves.toMatchObject({ cache: 'miss' });
    expect(queryRendition).toHaveBeenCalledWith(7, 'artwork', 256);
    await expect(queryFlaggedLyrics(0)).rejects.toThrow();
    await expect(queryFlaggedRendition(7, 'tape' as never, 256)).rejects.toThrow();
    await expect(queryFlaggedRendition(7, 'artwork', 0)).rejects.toThrow();
    expect(queryLyrics).toHaveBeenCalledTimes(1);
  });

  it('reads bookmarks and the image sequence with validated queries', async () => {
    const queryBookmarks = vi.fn(async (..._args: unknown[]) => []);
    const queryImageSequence = vi.fn(async (..._args: unknown[]) => ({ revision: 1, media: [7] }));
    publishFake(fakeClient({ queryBookmarks, queryImageSequence }));
    await expect(queryFlaggedBookmarks(7)).resolves.toEqual([]);
    expect(queryBookmarks).toHaveBeenCalledWith(7, null);
    await expect(queryFlaggedImageSequence({ collection: 'all' })).resolves.toMatchObject({ revision: 1, media: [7] });
    await expect(queryFlaggedBookmarks(0)).rejects.toThrow();
    expect(queryBookmarks).toHaveBeenCalledTimes(1);
  });

  it('adds and removes bookmarks through the catalog channel', async () => {
    const catalog = vi.fn(async (..._args: unknown[]) => ({ duplicate: false, revision: 5, media: [], bookmark: 9, root: null, scan: null }));
    publishFake(fakeClient({ catalog }));
    await expect(addFlaggedBookmark(7, 1.5, 'chorus')).resolves.toMatchObject({ bookmark: 9 });
    expect(catalog.mock.calls[0]?.[0]).toMatchObject({ kind: 'bookmark', media: 7, position_seconds: 1.5, label: 'chorus' });
    await expect(removeFlaggedBookmark(9)).resolves.toMatchObject({ revision: 5 });
    expect(catalog.mock.calls[1]?.[0]).toMatchObject({ kind: 'remove_bookmark', id: 9 });
    await expect(addFlaggedBookmark(0, 1.5, 'chorus')).rejects.toThrow();
    await expect(removeFlaggedBookmark(0)).rejects.toThrow();
    expect(catalog).toHaveBeenCalledTimes(2);
  });
});
