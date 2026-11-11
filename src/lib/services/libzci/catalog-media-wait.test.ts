import { afterEach, describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';
import { waitForCatalogMedia } from './catalog-media-wait';
import { closeFlaggedBinding, setFlaggedBinding, type FlaggedBinding } from './flagged-binding';
import type { CoreProfileObservation } from './profile-observation';
import type { CatalogSnapshotRow } from './catalog-snapshot';

function media(mediaId: number): CatalogSnapshotRow {
  return {
    mediaId,
    title: `track-${mediaId}.mp3`,
    artist: 'Artist',
    album: 'Album',
    kind: 'audio',
    inLibrary: true,
    favorite: false,
    rating: undefined,
    playCount: 0,
    durationSeconds: null,
    displayPath: `track-${mediaId}.mp3`,
    sourceKey: `key-${mediaId}`,
    sourceKind: 'browser_handle',
    locator: `fs:key-${mediaId}`,
    restorable: true
  };
}

function observation(catalogRows: CatalogSnapshotRow[]): CoreProfileObservation {
  return {
    queue: {
      revision: 7,
      catalogRevision: 3,
      rows: [],
      currentId: null,
      upNext: [],
      positionSeconds: 0,
      settings: null
    },
    catalog: { revision: 11, total: catalogRows.length, rows: catalogRows },
    access: 'granted',
    scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
  };
}

function bind(catalogRows: CatalogSnapshotRow[]) {
  const store = { observation: writable(observation(catalogRows)) };
  setFlaggedBinding({ store } as unknown as FlaggedBinding);
  return store;
}

afterEach(() => {
  vi.clearAllMocks();
  closeFlaggedBinding('test teardown');
});

describe('catalog media wait', () => {
  it('resolves immediately when the live snapshot already contains every id', async () => {
    bind([media(7), media(8)]);
    await expect(waitForCatalogMedia([8, 7], 50)).resolves.toEqual([media(7), media(8)]);
  });

  it('resolves on the first snapshot that contains every id', async () => {
    const store = bind([media(7)]);
    const pending = waitForCatalogMedia([7, 8], 1000);
    store.observation.set(observation([media(7), media(8)]));
    await expect(pending).resolves.toEqual([media(7), media(8)]);
  });

  it('resolves null on timeout when the ids never land', async () => {
    bind([media(7)]);
    await expect(waitForCatalogMedia([8], 10)).resolves.toBeNull();
  });

  it('resolves null without a live binding', async () => {
    await expect(waitForCatalogMedia([7], 10)).resolves.toBeNull();
  });
});
