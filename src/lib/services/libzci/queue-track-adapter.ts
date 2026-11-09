import type { TrackItem } from '$lib/types';
import type { ResolvedQueuePlayback } from './queue-playback';

/**
 * Playback-boundary adapter from a resolved core `QueueLoad` to the Svelte
 * `TrackItem` DTO that `playerController.load(track, { autoPlay,
 * initialPosition })` requires.
 *
 * Core owns queue order, occurrence ids, positions, and subsongs; Svelte owns
 * `File` objects and audio nodes until the owner worker materializes them.
 * `resolveQueuePlayback` already resolves the live `File` and classifies
 * `access-required` vs `unsupported`; this module pins the remaining pure
 * step — building the minimal `TrackItem` plus load options from a resolved
 * load — so the future flag-gated document loop has one call site to adopt:
 *
 * - stream/module/video kinds pass through; `null` (unknown) and `image`
 *   throw (images never enter the music queue);
 * - ids default to the stable `libzci-occurrence-<id>` form so pattern
 *   memory and selection mapping stay deterministic; callers may inject an
 *   `idFactory` for tests;
 * - `objectUrl` creation stays caller-side (`createTrackMediaUrl` during
 *   materialization) so this helper remains unit-testable without DOM URLs;
 * - catalog metadata (title/artist/album/duration) is optional; without it
 *   the track carries no `metadata` and the transport hydrates it.
 *
 * Pure: no posting, no storage, no URLs, no audio. Not wired into production
 * yet.
 */

export interface QueueTrackCatalogMetadata {
  readonly title?: string;
  readonly artist?: string;
  readonly album?: string;
  readonly durationSeconds?: number | null;
}

export interface QueueTrackAdapterOptions {
  readonly metadata?: QueueTrackCatalogMetadata;
  readonly idFactory?: (occurrence: number) => string;
}

export interface QueueTrackLoad {
  readonly track: TrackItem;
  readonly initialPosition: number;
  readonly autoPlay: boolean;
}

function basename(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const parts = normalized.split('/');
  return parts.at(-1) ?? path;
}

function isValidOccurrence(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/**
 * Build the `TrackItem` + load options for `playerController.load` from a
 * resolved queue load. Throws for unplayable kinds.
 */
export function buildTrackItemForPlayback(
  resolved: ResolvedQueuePlayback,
  options: QueueTrackAdapterOptions = {}
): QueueTrackLoad {
  if (!isValidOccurrence(resolved.occurrence)) {
    throw new Error(`Invalid queue occurrence: ${String(resolved.occurrence)}`);
  }
  if (resolved.kind === null) {
    throw new Error(`Unsupported queue source: ${resolved.displayPath || resolved.extension || 'unknown'}`);
  }
  if (resolved.kind === 'image') {
    throw new Error('Images belong to the image viewer.');
  }
  const file = resolved.file;
  if (!(file instanceof File)) {
    throw new Error('Invalid queue file: expected a File');
  }
  const name = file.name || basename(resolved.displayPath) || `occurrence-${resolved.occurrence}`;
  const track: TrackItem = {
    id: options.idFactory?.(resolved.occurrence) ?? `libzci-occurrence-${resolved.occurrence}`,
    file,
    name,
    extension: resolved.extension,
    kind: resolved.kind,
    size: file.size,
    lastModified: file.lastModified
  };
  if (resolved.subsong !== null) {
    track.subsong = resolved.subsong;
  }
  const catalog = options.metadata;
  if (catalog) {
    const metadata: NonNullable<TrackItem['metadata']> = {};
    if (typeof catalog.title === 'string' && catalog.title.length > 0) metadata.title = catalog.title;
    if (typeof catalog.artist === 'string' && catalog.artist.length > 0) metadata.artist = catalog.artist;
    if (typeof catalog.album === 'string' && catalog.album.length > 0) metadata.album = catalog.album;
    if (typeof catalog.durationSeconds === 'number' && Number.isFinite(catalog.durationSeconds) && catalog.durationSeconds > 0) {
      metadata.duration = catalog.durationSeconds;
    }
    if (Object.keys(metadata).length > 0) track.metadata = metadata;
  }
  return {
    track,
    initialPosition: resolved.positionSeconds,
    autoPlay: resolved.autoplay
  };
}
