import { describe, expect, it } from 'vitest';
import type { ResolvedQueuePlayback } from './queue-playback';
import {
  buildTrackItemForPlayback,
  CORE_DRIVEN_TRACK_ID_PREFIX,
  isCoreDrivenTrackId,
  parseCoreDrivenTrackId
} from './queue-track-adapter';

function resolved(overrides: Partial<ResolvedQueuePlayback> = {}): ResolvedQueuePlayback {
  return {
    file: new File(['audio'], 'one.mp3'),
    occurrence: 3,
    positionSeconds: 2.5,
    subsong: null,
    autoplay: true,
    displayPath: '/music/one.mp3',
    extension: 'mp3',
    kind: 'stream',
    ...overrides
  };
}

describe('queue-load to TrackItem playback adapter', () => {
  it('builds a stream TrackItem with load options and catalog metadata', () => {
    const { track, initialPosition, autoPlay } = buildTrackItemForPlayback(resolved(), {
      metadata: { title: 'One', artist: 'Artist', album: 'Album', durationSeconds: 200 }
    });
    expect(track.id).toBe('libzci-occurrence-3');
    expect(track.file).toBeInstanceOf(File);
    expect(track.name).toBe('one.mp3');
    expect(track.extension).toBe('mp3');
    expect(track.kind).toBe('stream');
    expect(track.size).toBe(track.file!.size);
    expect(track.metadata).toEqual({ title: 'One', artist: 'Artist', album: 'Album', duration: 200 });
    expect(track.subsong).toBeUndefined();
    expect(track.objectUrl).toBeUndefined();
    expect(initialPosition).toBe(2.5);
    expect(autoPlay).toBe(true);
  });

  it('carries module subsongs and honors the id factory', () => {
    const file = new File(['module'], 'song.mod');
    const { track } = buildTrackItemForPlayback(
      resolved({ file, occurrence: 9, extension: 'mod', kind: 'module', subsong: 2, autoplay: false, displayPath: '/mods/song.mod' }),
      { idFactory: (occurrence) => `test-${occurrence}` }
    );
    expect(track.id).toBe('test-9');
    expect(track.kind).toBe('module');
    expect(track.subsong).toBe(2);
  });

  it('allows video kinds through the native-element bridge', () => {
    const file = new File(['video'], 'clip.mp4');
    const { track } = buildTrackItemForPlayback(
      resolved({ file, extension: 'mp4', kind: 'video', displayPath: '/video/clip.mp4' })
    );
    expect(track.kind).toBe('video');
    expect(track.name).toBe('clip.mp4');
  });

  it('falls back to the display path when the File name is empty', () => {
    const file = new File(['audio'], '');
    const { track } = buildTrackItemForPlayback(
      resolved({ file, displayPath: '/music/fallback-name.ogg', extension: 'ogg' })
    );
    expect(track.name).toBe('fallback-name.ogg');
  });

  it('omits metadata when the catalog carries none', () => {
    const { track } = buildTrackItemForPlayback(resolved());
    expect(track.metadata).toBeUndefined();
  });

  it('rejects images and unknown kinds', () => {
    expect(() => buildTrackItemForPlayback(resolved({ kind: 'image' }))).toThrow('image viewer');
    expect(() => buildTrackItemForPlayback(resolved({ kind: null, extension: '' }))).toThrow('Unsupported');
  });

  it('rejects invalid occurrences', () => {
    expect(() => buildTrackItemForPlayback(resolved({ occurrence: 0 }))).toThrow('occurrence');
    expect(() => buildTrackItemForPlayback(resolved({ occurrence: -4 }))).toThrow('occurrence');
  });

  it('identifies core-driven track ids by prefix', () => {
    expect(CORE_DRIVEN_TRACK_ID_PREFIX).toBe('libzci-occurrence-');
    expect(isCoreDrivenTrackId('libzci-occurrence-3')).toBe(true);
    expect(isCoreDrivenTrackId('queue-track-3')).toBe(false);
    expect(isCoreDrivenTrackId('')).toBe(false);
    expect(isCoreDrivenTrackId(null)).toBe(false);
    expect(isCoreDrivenTrackId(undefined)).toBe(false);
  });

  it('parses core-driven ids back to occurrences for display routing', () => {
    expect(parseCoreDrivenTrackId('libzci-occurrence-3')).toBe(3);
    expect(parseCoreDrivenTrackId('libzci-occurrence-9007199254740991')).toBe(9007199254740991);
    expect(parseCoreDrivenTrackId('queue-track-3')).toBeNull();
    expect(parseCoreDrivenTrackId('libzci-occurrence-0')).toBeNull();
    expect(parseCoreDrivenTrackId('libzci-occurrence-007')).toBeNull();
    expect(parseCoreDrivenTrackId('libzci-occurrence-')).toBeNull();
    expect(parseCoreDrivenTrackId('libzci-occurrence-1.5')).toBeNull();
    expect(parseCoreDrivenTrackId('libzci-occurrence-abc')).toBeNull();
    expect(parseCoreDrivenTrackId('')).toBeNull();
    expect(parseCoreDrivenTrackId(null)).toBeNull();
    expect(parseCoreDrivenTrackId(undefined)).toBeNull();
  });
});
