import { describe, expect, it } from 'vitest';
import type { TrackItem } from '$lib/types';
import { buildLibraryContextActions, buildFavoritesContextActions, buildCoopLibraryContextActions, buildFreeplayLibraryContextActions, buildQueueContextActions } from './workspace-actions';

describe('image context actions', () => {
  const photo: TrackItem = { id: 'photo', name: 'Photo.png', kind: 'image', extension: 'png', size: 1, lastModified: 1 };
  const song: TrackItem = { ...photo, id: 'song', kind: 'stream' };

  it('offers catalog actions without playback queue commands for images in every mode', () => {
    for (const actions of [
      buildLibraryContextActions([photo], [], ['photo']),
      buildFavoritesContextActions([photo], [photo], ['photo']),
      buildCoopLibraryContextActions([photo], [photo], ['photo']),
      buildFreeplayLibraryContextActions([photo], [photo], ['photo'])
    ]) {
      expect(actions.map((action) => action.id)).not.toEqual(expect.arrayContaining(['add-to-queue']));
      expect(actions.some((action) => ['replace-queue', 'play-next', 'reset-play-count'].includes(action.id))).toBe(false);
      expect(actions.some((action) => action.id === 'track-details')).toBe(true);
    }
  });

  it('keeps queue commands available for mixed selections', () => {
    expect(buildLibraryContextActions([photo, song], [], ['photo', 'song']).map((action) => action.id)).toContain('add-to-queue');
  });

  it('offers the full core-routed menu for fully core-driven selections', () => {
    const occurrence = (id: number): TrackItem => ({
      id: `libzci-occurrence-${id}`,
      name: `track-${id}.mp3`,
      extension: 'mp3',
      kind: 'stream',
      size: 0,
      lastModified: 0,
      path: `track-${id}.mp3`
    });
    const media = (id: number): TrackItem => ({
      id: `libzci-media-${id}`,
      name: `track-${id}.mp3`,
      extension: 'mp3',
      kind: 'stream',
      size: 0,
      lastModified: 0,
      path: `track-${id}.mp3`
    });
    const queueIds = ['libzci-occurrence-1', 'libzci-occurrence-2'];
    const queueActions = buildQueueContextActions(
      [occurrence(1), occurrence(2)],
      [media(1), media(2)],
      queueIds
    ).map((action) => action.id);
    for (const id of ['play-next', 'copy-filename', 'remove', 'randomize-queue', 'toggle-favorite', 'rate']) {
      expect(queueActions).toContain(id);
    }
    const mediaIds = ['libzci-media-1', 'libzci-media-2'];
    const libraryActions = buildLibraryContextActions(
      [media(1), media(2)],
      [media(1)],
      mediaIds
    ).map((action) => action.id);
    for (const id of ['add-to-queue', 'replace-queue', 'play-next', 'toggle-favorite', 'rate', 'remove', 'copy-filename']) {
      expect(libraryActions).toContain(id);
    }
  });

  it('hides actions with no core route for fully core-driven selections', () => {
    const occurrence: TrackItem = {
      id: 'libzci-occurrence-1',
      name: 'track-1.mp3',
      extension: 'mp3',
      kind: 'stream',
      size: 0,
      lastModified: 0,
      path: 'track-1.mp3'
    };
    const media: TrackItem = {
      id: 'libzci-media-1',
      name: 'track-1.mp3',
      extension: 'mp3',
      kind: 'stream',
      size: 0,
      lastModified: 0,
      path: 'track-1.mp3'
    };
    expect(
      buildQueueContextActions([occurrence], [media], ['libzci-occurrence-1']).map((action) => action.id)
    ).not.toContain('toggle-library');
    expect(
      buildLibraryContextActions([media], [], ['libzci-media-1']).map((action) => action.id)
    ).not.toContain('reset-play-count');
    expect(
      buildQueueContextActions(
        [{ ...occurrence, id: 'legacy-1' }],
        [{ ...media, id: 'legacy-lib-1' }],
        ['legacy-1']
      ).map((action) => action.id)
    ).toContain('toggle-library');
    expect(
      buildLibraryContextActions([{ ...media, id: 'legacy-1' }], [], ['legacy-1']).map((action) => action.id)
    ).toContain('reset-play-count');
  });
});
