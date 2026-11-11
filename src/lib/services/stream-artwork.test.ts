import { afterEach, describe, expect, it, vi } from 'vitest';

import { getTrackArtworkLoadKey, loadTrackArtwork, loadTrackMetadata } from './stream-artwork';
import type { TrackItem } from '$lib/types';
import { writable } from 'svelte/store';
import {
  closeFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from './libzci/flagged-binding';
import type { CoreEncodedArtwork } from './libzci/artwork-job';

const artworkChannels = vi.hoisted(() => ({
  queryArtwork: vi.fn()
}));

vi.mock('./libzci/flagged-details', () => ({
  queryFlaggedArtwork: artworkChannels.queryArtwork
}));

const textEncoder = new TextEncoder();

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const totalLength = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  const bytes = new Uint8Array(totalLength);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function uint32LE(value: number): Uint8Array {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, true);
  return bytes;
}

function uint16LE(value: number): Uint8Array {
  const bytes = new Uint8Array(2);
  new DataView(bytes.buffer).setUint16(0, value, true);
  return bytes;
}

function uint32BE(value: number): Uint8Array {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
}

function synchsafeUint32(value: number): Uint8Array {
  return new Uint8Array([
    (value >> 21) & 0x7f,
    (value >> 14) & 0x7f,
    (value >> 7) & 0x7f,
    value & 0x7f
  ]);
}

function vorbisCommentPacket(comments: string[]): Uint8Array {
  const vendor = textEncoder.encode('izci-test');
  const encodedComments = comments.map((comment) => textEncoder.encode(comment));
  const commentChunks = encodedComments.flatMap((comment) => [uint32LE(comment.byteLength), comment]);

  return concatBytes(uint32LE(vendor.byteLength), vendor, uint32LE(encodedComments.length), ...commentChunks);
}

function flacFile(comments: string[]): File {
  const block = vorbisCommentPacket(comments);
  const header = new Uint8Array([
    0x80 | 4,
    (block.byteLength >> 16) & 0xff,
    (block.byteLength >> 8) & 0xff,
    block.byteLength & 0xff
  ]);

  return new File([toArrayBuffer(concatBytes(textEncoder.encode('fLaC'), header, block))], 'Tagged.flac', {
    type: 'audio/flac'
  });
}

function oggPage(packets: Uint8Array[], granule = 0): Uint8Array {
  const header = new Uint8Array(27);
  header.set(textEncoder.encode('OggS'), 0);
  header[26] = packets.length;
  const view = new DataView(header.buffer);
  view.setBigUint64(6, BigInt(granule), true);
  view.setUint32(14, 1, true);

  return concatBytes(header, new Uint8Array(packets.map((packet) => packet.byteLength)), ...packets);
}

function opusFile(comments: string[]): File {
  const opusHead = textEncoder.encode('OpusHead');
  const opusTags = concatBytes(textEncoder.encode('OpusTags'), vorbisCommentPacket(comments));

  return new File([toArrayBuffer(oggPage([opusHead, opusTags]))], 'Tagged.opus', {
    type: 'audio/opus'
  });
}

function oggVorbisFile(comments: string[]): File {
  const vorbisHead = concatBytes(new Uint8Array([0x01]), textEncoder.encode('vorbis'));
  const vorbisComments = concatBytes(new Uint8Array([0x03]), textEncoder.encode('vorbis'), vorbisCommentPacket(comments));

  return new File([toArrayBuffer(oggPage([vorbisHead, vorbisComments]))], 'Tagged.ogg', {
    type: 'audio/ogg'
  });
}

function id3UserTextFrame(description: string, value: string): Uint8Array {
  const frameData = concatBytes(new Uint8Array([3]), textEncoder.encode(`${description}\u0000${value}`));

  return concatBytes(textEncoder.encode('TXXX'), uint32BE(frameData.byteLength), new Uint8Array([0, 0]), frameData);
}

function mp3File(frames: Uint8Array[]): File {
  const tagData = concatBytes(...frames);
  const header = concatBytes(textEncoder.encode('ID3'), new Uint8Array([3, 0, 0]), synchsafeUint32(tagData.byteLength));

  return new File([toArrayBuffer(concatBytes(header, tagData, new Uint8Array([0xff, 0xfb, 0x90, 0x64])))], 'Tagged.mp3', {
    type: 'audio/mpeg'
  });
}

function item(overrides: Partial<TrackItem>): TrackItem {
  return {
    id: 'track-id',
    name: 'Tagged.flac',
    extension: 'flac',
    kind: 'stream',
    size: 1,
    lastModified: 1,
    ...overrides
  };
}

describe('stream artwork metadata helpers', () => {
  it('keeps artwork load keys stable across metadata and File wrapper changes', () => {
    expect(getTrackArtworkLoadKey(null)).toBe('');
    const track = item({ id: 'stable-id', file: new File(['a'], 'cover.flac') });
    expect(getTrackArtworkLoadKey(track)).toBe(getTrackArtworkLoadKey({
      ...track, file: new File(['a'], 'cover.flac'), metadata: { title: 'Updated' }
    }));
    expect(getTrackArtworkLoadKey(track)).not.toBe(getTrackArtworkLoadKey({ ...track, file: undefined }));
    expect(getTrackArtworkLoadKey(track)).not.toBe(getTrackArtworkLoadKey({ ...track, lastModified: 2 }));
  });

  it('loads textual metadata from FLAC Vorbis comments', async () => {
    const metadata = await loadTrackMetadata(
      item({
        file: flacFile([
          'TITLE=  Night Walk  ',
          'ARTIST=Izci',
          'ALBUM=Local First',
          'ALBUMARTIST=Various Artists',
          'GENRE=Tracker',
          'DATE=Recorded 2024-05-01',
          'TRACKNUMBER=3/9',
          'DISCNUMBER=1',
          'COMPOSER=Module Writer',
          'REPLAYGAIN_TRACK_GAIN=-7.50 dB',
          'REPLAYGAIN_TRACK_PEAK=0.960000',
          'REPLAYGAIN_ALBUM_GAIN=-6.25 dB',
          'REPLAYGAIN_ALBUM_PEAK=0.980000'
        ])
      })
    );

    expect(metadata).toEqual({
      title: 'Night Walk',
      artist: 'Izci',
      album: 'Local First',
      albumArtist: 'Various Artists',
      genre: 'Tracker',
      year: '2024',
      trackNumber: '3/9',
      discNumber: '1',
      composer: 'Module Writer',
      replayGain: {
        trackGainDb: -7.5,
        trackPeak: 0.96,
        albumGainDb: -6.25,
        albumPeak: 0.98
      },
      embeddedMetadataLoaded: true
    });
  });

  it('loads textual metadata from OpusTags packets', async () => {
    const metadata = await loadTrackMetadata(
      item({
        name: 'Tagged.opus',
        extension: 'opus',
        file: opusFile(['TITLE=Opus Tune', 'ARTIST=Local Artist', 'YEAR=1998', 'R128_TRACK_GAIN=-768'])
      })
    );

    expect(metadata).toEqual({
      title: 'Opus Tune',
      artist: 'Local Artist',
      year: '1998',
      replayGain: {
        trackGainDb: -3
      },
      embeddedMetadataLoaded: true
    });
  });

  it('loads ReplayGain metadata from Ogg Vorbis comments', async () => {
    const metadata = await loadTrackMetadata(
      item({
        name: 'Tagged.ogg',
        extension: 'ogg',
        file: oggVorbisFile(['REPLAYGAIN_TRACK_GAIN=+1.50 dB', 'REPLAYGAIN_ALBUM_GAIN=-2.25 dB'])
      })
    );

    expect(metadata).toEqual({
      replayGain: {
        trackGainDb: 1.5,
        albumGainDb: -2.25
      },
      embeddedMetadataLoaded: true
    });
  });

  it('loads ReplayGain metadata from MP3 ID3 user text frames', async () => {
    const metadata = await loadTrackMetadata(
      item({
        name: 'Tagged.mp3',
        extension: 'mp3',
        file: mp3File([
          id3UserTextFrame('replaygain_track_gain', '-5.25 dB'),
          id3UserTextFrame('replaygain_track_peak', '0.910000')
        ])
      })
    );

    expect(metadata).toEqual({
      replayGain: {
        trackGainDb: -5.25,
        trackPeak: 0.91
      },
      embeddedMetadataLoaded: true
    });
  });

  it('uses ranged desktop metadata reads without copying the whole file', async () => {
    const file = mp3File([id3UserTextFrame('replaygain_track_gain', '-4.00 dB')]);
    const fullRead = vi.spyOn(file, 'arrayBuffer');
    const sliceRead = vi.spyOn(file, 'slice');

    await loadTrackMetadata(item({ name: file.name, extension: 'mp3', file }));

    expect(fullRead).not.toHaveBeenCalled();
    expect(sliceRead).toHaveBeenCalled();
  });

  it('skips embedded picture payloads during background metadata reads', async () => {
    const picture = 'A'.repeat(2 * 1024 * 1024);
    const file = flacFile([
      `METADATA_BLOCK_PICTURE=${picture}`,
      'TITLE=After Artwork'
    ]);
    const sliceRead = vi.spyOn(file, 'slice');

    const metadata = await loadTrackMetadata(item({ name: file.name, file }));
    const requestedBytes = sliceRead.mock.calls.reduce((total, [start, end]) =>
      total + Math.max(0, Number(end) - Number(start)), 0);

    expect(metadata?.title).toBe('After Artwork');
    expect(requestedBytes).toBeLessThan(16 * 1024);
  });

  it('uses bounded head and tail ranges for large Opus files', async () => {
    const tagged = opusFile(['TITLE=Bounded Read']);
    const file = new File([tagged, new Uint8Array(2 * 1024 * 1024)], 'Large.opus', {
      type: 'audio/opus'
    });
    const sliceRead = vi.spyOn(file, 'slice');

    const metadata = await loadTrackMetadata(item({ name: file.name, extension: 'opus', file }));
    const requestedBytes = sliceRead.mock.calls.reduce((total, [start, end]) =>
      total + Math.max(0, Number(end) - Number(start)), 0);

    expect(metadata?.title).toBe('Bounded Read');
    expect(requestedBytes).toBeLessThan(128 * 1024);
  });

  it('derives Opus duration from bounded header and final-page reads', async () => {
    const preSkip = 312;
    const opusHead = concatBytes(
      textEncoder.encode('OpusHead'),
      new Uint8Array([1, 2]),
      uint16LE(preSkip),
      uint32LE(48_000),
      new Uint8Array([0, 0, 0])
    );
    const opusTags = concatBytes(textEncoder.encode('OpusTags'), vorbisCommentPacket(['TITLE=One Second']));
    const file = new File([
      toArrayBuffer(oggPage([opusHead, opusTags], 48_000 + preSkip))
    ], 'Duration.opus', { type: 'audio/opus' });

    await expect(loadTrackMetadata(item({ name: file.name, extension: 'opus', file }))).resolves.toMatchObject({
      title: 'One Second',
      duration: 1,
      embeddedMetadataLoaded: true
    });
  });

  it('returns null for formats without embedded stream metadata support', async () => {
    await expect(loadTrackMetadata(item({ extension: 'wav', file: new File([], 'Track.wav') }))).resolves.toBeNull();
    await expect(loadTrackMetadata(item({ extension: 'xm', kind: 'module', file: new File([], 'Track.xm') }))).resolves.toBeNull();
  });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  closeFlaggedBinding('test teardown');
});

describe('core artwork through the owner queries', () => {
  const coreTrack = (id: string, kind: TrackItem['kind'] = 'stream') => ({
    id,
    name: `${id}.mp3`,
    extension: 'mp3',
    kind,
    size: 0,
    lastModified: 0,
    path: `${id}.mp3`,
    metadata: {}
  }) as never;

  const encodedArtwork = (mime: string, bytes: Uint8Array): CoreEncodedArtwork => ({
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

  function stubObjectUrls(): void {
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:core-art'),
      revokeObjectURL: vi.fn()
    });
  }

  it('serves library media covers as object URLs', async () => {
    observe([], []);
    stubObjectUrls();
    artworkChannels.queryArtwork.mockResolvedValueOnce(encodedArtwork('image/jpeg', new Uint8Array([1, 2, 3])));

    const artwork = await loadTrackArtwork(coreTrack('libzci-media-7'));

    expect(artworkChannels.queryArtwork).toHaveBeenCalledWith(7);
    expect(artwork).toMatchObject({
      url: 'blob:core-art',
      mediaImage: { src: 'blob:core-art', type: 'image/jpeg', sizes: undefined }
    });
  });

  it('joins queue occurrences to catalog media through source keys', async () => {
    observe([{ occurrence: 3, key: 'cap/1' }], [{ media: 9, key: 'cap/1' }]);
    stubObjectUrls();
    artworkChannels.queryArtwork.mockResolvedValueOnce(encodedArtwork('image/png', new Uint8Array([4, 5])));

    const artwork = await loadTrackArtwork(coreTrack('libzci-occurrence-3'));

    expect(artworkChannels.queryArtwork).toHaveBeenCalledWith(9);
    expect(artwork?.mediaImage.type).toBe('image/png');
  });

  it('returns null for missing core covers without touching files', async () => {
    observe([], []);
    artworkChannels.queryArtwork.mockResolvedValueOnce(null);

    await expect(loadTrackArtwork(coreTrack('libzci-media-8'))).resolves.toBeNull();
  });

  it('returns null for empty core payloads', async () => {
    observe([], []);
    artworkChannels.queryArtwork.mockResolvedValueOnce(encodedArtwork('image/jpeg', new Uint8Array(0)));

    await expect(loadTrackArtwork(coreTrack('libzci-media-9'))).resolves.toBeNull();
  });

  it('skips core queries while the flag is off', async () => {
    await expect(loadTrackArtwork(coreTrack('libzci-media-10'))).resolves.toBeNull();
    expect(artworkChannels.queryArtwork).not.toHaveBeenCalled();
  });

  it('keeps non-stream rows on the legacy path', async () => {
    observe([], []);

    await expect(loadTrackArtwork(coreTrack('libzci-media-11', 'video'))).resolves.toBeNull();
    expect(artworkChannels.queryArtwork).not.toHaveBeenCalled();
  });
});
