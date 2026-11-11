import type { TrackItem, TrackMetadata } from '$lib/types';
import { get } from 'svelte/store';
import { resolveTrackFile } from './file-access';
import { getFlaggedProfileStore } from './libzci/flagged-binding';
import { queryFlaggedArtwork } from './libzci/flagged-details';
import { mediaIdsForOccurrences } from './libzci/catalog-source';
import { parseCoreMediaId } from './libzci/library-panel-feed';
import { parseCoreDrivenTrackId } from './libzci/queue-track-adapter';

import { toArrayBuffer } from './stream-meta-binary';
import { readFlacMetadata } from './stream-meta-flac';
import { readOggMetadata } from './stream-meta-ogg';
import { readMp3Metadata } from './stream-meta-mp3';
import { withMediaFileReader, type ReadFileBytes } from './media-file-reader';
import { readFlacArtwork, readOpusArtwork } from './stream-artwork-reader';

export interface LoadedStreamArtwork {
  url: string;
  mediaImage: MediaImage;
}

interface EmbeddedStreamArtwork {
  blob: Blob;
  width?: number;
  height?: number;
}

interface ReadStreamMetadataOptions {
  maxHeadBytes: number;
  eagerHeadBytes: number;
  mp3TailBytes: number;
  oggScanLimitBytes: number;
  oggDurationTailBytes: number;
  vorbisCommentKeyProbeBytes: number;
  vorbisTextCommentLimitBytes: number;
}

async function readStreamMetadata(file: File, extension: string, trackId: string, options: ReadStreamMetadataOptions = DEFAULT_STREAM_METADATA_OPTIONS): Promise<TrackMetadata> {
  return withMediaFileReader(file, trackId, async (readBytes) => {
    if (extension === 'flac') return readFlacMetadata(file, flacOptions(readBytes, options));
    if (extension === 'opus' || extension === 'ogg') return readOggMetadata(file, extension as 'opus' | 'ogg', oggOptions(readBytes, options));
    if (extension === 'mp3') return readMp3Metadata(file, mp3Options(readBytes, options));
    return {};
  });
}

const DEFAULT_STREAM_METADATA_OPTIONS: ReadStreamMetadataOptions = {
  maxHeadBytes: 4 * 1024 * 1024,
  eagerHeadBytes: 32 * 1024,
  mp3TailBytes: 1024 * 1024,
  oggScanLimitBytes: 64 * 1024 * 1024,
  oggDurationTailBytes: 80 * 1024,
  vorbisCommentKeyProbeBytes: 512,
  vorbisTextCommentLimitBytes: 256 * 1024
};

function flacOptions(readBytes: ReadFileBytes, options: ReadStreamMetadataOptions): { readBytes(offset: number, length: number): Promise<Uint8Array>; maxHeadBytes: number; eagerHeadBytes: number; commentKeyProbeBytes: number; textCommentLimitBytes: number } {
  return {
    readBytes,
    maxHeadBytes: options.maxHeadBytes,
    eagerHeadBytes: options.eagerHeadBytes,
    commentKeyProbeBytes: options.vorbisCommentKeyProbeBytes,
    textCommentLimitBytes: options.vorbisTextCommentLimitBytes
  };
}

function oggOptions(readBytes: ReadFileBytes, options: ReadStreamMetadataOptions): {
  readBytes(offset: number, length: number): Promise<Uint8Array>;
  eagerHeadBytes: number;
  scanLimitBytes: number;
  durationTailBytes: number;
  commentKeyProbeBytes: number;
  textCommentLimitBytes: number;
} {
  return {
    readBytes,
    eagerHeadBytes: options.eagerHeadBytes,
    scanLimitBytes: options.oggScanLimitBytes,
    durationTailBytes: options.oggDurationTailBytes,
    commentKeyProbeBytes: options.vorbisCommentKeyProbeBytes,
    textCommentLimitBytes: options.vorbisTextCommentLimitBytes
  };
}

function mp3Options(readBytes: ReadFileBytes, options: ReadStreamMetadataOptions): {
  readBytes(offset: number, length: number): Promise<Uint8Array>;
  maxHeadBytes: number;
  tailBytes: number;
} {
  return {
    readBytes,
    maxHeadBytes: options.maxHeadBytes,
    tailBytes: options.mp3TailBytes
  };
}

function canLoadStreamMetadata(extension: string): boolean {
  return extension === 'flac' || extension === 'opus' || extension === 'ogg' || extension === 'mp3';
}

export function getTrackArtworkLoadKey(track: TrackItem | null): string {
  if (!track) {
    return '';
  }

  // File wrappers change during hydration; their presence and content version
  // matter, but wrapper identity and metadata-only updates do not.
  return JSON.stringify([track.id, track.extension, track.size, track.lastModified,
    Boolean(track.file), Boolean(track.fileHandle), track.nativeFile?.uri]);
}

export async function loadTrackMetadata(track: TrackItem | null): Promise<TrackMetadata | null> {
  if (!track || track.kind !== 'stream' || !canLoadStreamMetadata(track.extension)) {
    return null;
  }

  const file = await resolveTrackFile(track, { fresh: true });

  if (!file) {
    return null;
  }

  const metadata: TrackMetadata = {
    ...(await readStreamMetadata(file, track.extension, track.id)),
    embeddedMetadataLoaded: true
  };

  return metadata;
}

export async function loadEmbeddedStreamArtwork(track: TrackItem | null): Promise<EmbeddedStreamArtwork | null> {
  if (!track || track.kind !== 'stream' || (track.extension !== 'flac' && track.extension !== 'opus')) {
    return null;
  }

  const file = await resolveTrackFile(track, { fresh: true });

  if (!file) {
    // A negative cache entry requires a successful read of the source file.
    throw new Error('Artwork source file is unavailable.');
  }

  const artwork = await withMediaFileReader(file, track.id, (readBytes) =>
    track.extension === 'flac' ? readFlacArtwork(file, readBytes) : readOpusArtwork(file, readBytes));

  if (!artwork || artwork.data.byteLength === 0) {
    return null;
  }

  return {
    blob: new Blob([toArrayBuffer(artwork.data)], { type: artwork.mimeType }),
    width: artwork.width,
    height: artwork.height
  };
}

function isCoreTrackId(id: unknown): boolean {
  return parseCoreMediaId(id) !== null || parseCoreDrivenTrackId(id) !== null;
}

/**
 * Core artwork for flag-driven rows (A2 details cutover). Library rows carry
 * their media id directly; queue rows join occurrence -> source key ->
 * catalog media through the live observation. Returns `null` for unmapped
 * occurrences, empty documents, and missing covers; worker failures reject
 * like file-read failures so callers keep their single error path.
 */
async function tryLoadCoreTrackArtwork(track: TrackItem): Promise<LoadedStreamArtwork | null> {
  if (track.kind !== 'stream') {
    return null;
  }

  const store = getFlaggedProfileStore();

  if (!store) {
    return null;
  }

  const direct = parseCoreMediaId(track.id);
  let media = direct;

  if (media === null) {
    const occurrence = parseCoreDrivenTrackId(track.id);

    if (occurrence === null) {
      return null;
    }

    const observation = get(store.observation);
    media =
      mediaIdsForOccurrences(observation.queue?.rows ?? null, observation.catalog?.rows ?? null, [
        occurrence
      ])?.[0] ?? null;

    if (media === null) {
      return null;
    }
  }

  const artwork = await queryFlaggedArtwork(media);

  if (!artwork || !(artwork.bytes instanceof Uint8Array) || artwork.bytes.length === 0) {
    return null;
  }

  const mime = typeof artwork.info?.mime === 'string' ? artwork.info.mime : '';
  const blob = new Blob([toArrayBuffer(artwork.bytes)], { type: mime });
  const url = URL.createObjectURL(blob);

  return {
    url,
    mediaImage: {
      src: url,
      type: blob.type || undefined,
      sizes: undefined
    }
  };
}

export async function loadTrackArtwork(track: TrackItem | null): Promise<LoadedStreamArtwork | null> {
  if (track && isCoreTrackId(track.id) && getFlaggedProfileStore()) {
    // Flag-driven rows resolve covers worker-side and never reach the
    // throwing embedded-file path below (a missing cover is null, not an
    // error), mirroring how the file path treats imageless tracks.
    return tryLoadCoreTrackArtwork(track);
  }

  const artwork = await loadEmbeddedStreamArtwork(track);

  if (!artwork) {
    return null;
  }

  const url = URL.createObjectURL(artwork.blob);

  return {
    url,
    mediaImage: {
      src: url,
      type: artwork.blob.type || undefined,
      sizes: artwork.width && artwork.height ? `${artwork.width}x${artwork.height}` : undefined
    }
  };
}

export function revokeTrackArtwork(artwork: LoadedStreamArtwork | null | undefined): void {
  if (artwork?.url) {
    URL.revokeObjectURL(artwork.url);
  }
}
