import { afterEach, describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';
import type { TrackItem } from '$lib/types';
import {
  coreArtworkToBlob,
  fitArtworkRenditionSize,
  getArtworkRenditionKey,
  getArtworkSourceFingerprint,
  getCachedArtworkThumbnail,
  resolveCoreThumbnailMedia
} from './artwork-cache';
import {
  closeFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from './libzci/flagged-binding';

const thumbnailChannels = vi.hoisted(() => ({
  queryArtwork: vi.fn()
}));

vi.mock('./libzci/flagged-details', () => ({
  queryFlaggedArtwork: thumbnailChannels.queryArtwork
}));

function item(overrides: Partial<TrackItem> = {}): TrackItem {
  return {
    id: 'track',
    name: 'Track.flac',
    extension: 'flac',
    kind: 'stream',
    size: 1234,
    lastModified: 5678,
    ...overrides
  };
}

describe('artwork cache helpers', () => {
  it('fits renditions within the requested edge without upscaling', () => {
    expect(fitArtworkRenditionSize(1200, 600, 96)).toEqual({ width: 96, height: 48 });
    expect(fitArtworkRenditionSize(48, 24, 96)).toEqual({ width: 48, height: 24 });
    expect(fitArtworkRenditionSize(0, 24, 96)).toEqual({ width: 0, height: 0 });
  });

  it('changes the source fingerprint when file content indicators change', () => {
    const original = getArtworkSourceFingerprint(item());

    expect(getArtworkSourceFingerprint(item({ size: 1235 }))).not.toBe(original);
    expect(getArtworkSourceFingerprint(item({ lastModified: 5679 }))).not.toBe(original);
    expect(getArtworkSourceFingerprint(item({ extension: 'opus' }))).not.toBe(original);
  });

  it('keeps rendition size in the cache key', () => {
    expect(getArtworkRenditionKey('asset', 96)).not.toBe(getArtworkRenditionKey('asset', 512));
  });
});

afterEach(() => {
  vi.clearAllMocks();
  closeFlaggedBinding('test teardown');
});

describe('core thumbnails through the owner queries', () => {
  const coreTrack = (id: string, extension = 'flac') => ({
    id,
    name: `${id}.${extension}`,
    extension,
    kind: 'stream',
    size: 0,
    lastModified: 0,
    path: `${id}.${extension}`,
    metadata: {}
  }) as never;

  const encodedArtwork = (mime: string, bytes: Uint8Array) => ({
    info: { mime, picture_type: 3, bytes: bytes.byteLength },
    bytes
  });

  function observe(queueMedia: Array<{ occurrence: number; key: string }>, catalogMedia: Array<{ media: number; key: string }>): void {
    setFlaggedBinding({
      store: {
        observation: writable({
          queue: {
            revision: 1,
            catalogRevision: 1,
            rows: queueMedia.map(({ occurrence, key }) => ({
              occurrenceId: occurrence,
              title: key,
              displayPath: key,
              restorable: true,
              source: { key, kind: 'browser_handle', locator: key, display_path: key },
              subsong: null,
              isCurrent: false
            })),
            currentId: null,
            upNext: [],
            positionSeconds: 0,
            settings: null
          },
          catalog: {
            revision: 1,
            total: catalogMedia.length,
            rows: catalogMedia.map(({ media, key }) => ({ mediaId: media, sourceKey: key }))
          },
          access: 'granted',
          scan: { state: 'idle', root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
        })
      }
    } as unknown as FlaggedBinding);
  }

  it('resolves media ids for library rows and joined occurrences', () => {
    const queueRows = [
      { occurrenceId: 3, source: { key: 'cap/1', kind: 'browser_handle', locator: 'cap/1', display_path: 'a.flac' } }
    ] as never;
    const catalogRows = [{ mediaId: 9, sourceKey: 'cap/1' }] as never;

    expect(resolveCoreThumbnailMedia('libzci-media-7', null, null)).toBe(7);
    expect(resolveCoreThumbnailMedia('libzci-occurrence-3', queueRows, catalogRows)).toBe(9);
    expect(resolveCoreThumbnailMedia('libzci-occurrence-12', [], [])).toBeNull();
    expect(resolveCoreThumbnailMedia('legacy-9', queueRows, catalogRows)).toBeNull();
  });

  it('maps core bytes to blobs', async () => {
    const blob = coreArtworkToBlob(encodedArtwork('image/jpeg', new Uint8Array([1, 2, 3])));

    expect(blob).toBeInstanceOf(Blob);
    expect(blob?.size).toBe(3);
    expect(blob?.type).toBe('image/jpeg');
    expect(coreArtworkToBlob(encodedArtwork('image/jpeg', new Uint8Array(0)))).toBeNull();
    expect(coreArtworkToBlob(null)).toBeNull();
  });

  it('queries covers for library rows through the cache layer', async () => {
    observe([], []);
    thumbnailChannels.queryArtwork.mockResolvedValueOnce(encodedArtwork('image/jpeg', new Uint8Array([1, 2, 3])));

    // No bitmap/canvas in unit tests, so the render step resolves null — the
    // routing pin is the owner query itself.
    await expect(getCachedArtworkThumbnail(coreTrack('libzci-media-7'), 96)).resolves.toBeNull();
    expect(thumbnailChannels.queryArtwork).toHaveBeenCalledWith(7);
  });

  it('joins queue occurrences to catalog media', async () => {
    observe([{ occurrence: 3, key: 'cap/1' }], [{ media: 9, key: 'cap/1' }]);
    thumbnailChannels.queryArtwork.mockResolvedValueOnce(encodedArtwork('image/jpeg', new Uint8Array([4])));

    await expect(getCachedArtworkThumbnail(coreTrack('libzci-occurrence-3'), 96)).resolves.toBeNull();
    expect(thumbnailChannels.queryArtwork).toHaveBeenCalledWith(9);
  });

  it('records misses without touching files', async () => {
    observe([], []);
    thumbnailChannels.queryArtwork.mockResolvedValueOnce(null);

    await expect(getCachedArtworkThumbnail(coreTrack('libzci-media-8'), 96)).resolves.toBeNull();
    expect(thumbnailChannels.queryArtwork).toHaveBeenCalledWith(8);
  });

  it('skips core queries for unmapped occurrences while flagged', async () => {
    observe([], []);
    thumbnailChannels.queryArtwork.mockClear();

    await expect(getCachedArtworkThumbnail(coreTrack('libzci-occurrence-12'), 96)).resolves.toBeNull();
    expect(thumbnailChannels.queryArtwork).not.toHaveBeenCalled();
  });

  it('skips core queries while the flag is off', async () => {
    await expect(getCachedArtworkThumbnail(coreTrack('libzci-media-10'), 96)).resolves.toBeNull();
    expect(thumbnailChannels.queryArtwork).not.toHaveBeenCalled();
  });
});
