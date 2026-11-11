import { get } from 'svelte/store';
import { withMediaFileReader } from './media-file-reader';
import { MAX_EMBEDDED_LYRICS_BYTES, readStreamLyrics } from './stream-lyrics-reader';
import type { TrackItem } from '$lib/types';
import { resolveTrackFile } from './file-access';
import { getFlaggedProfileStore } from './libzci/flagged-binding';
import { queryFlaggedLyrics } from './libzci/flagged-details';
import { mediaIdsForOccurrences } from './libzci/catalog-source';
import { parseCoreMediaId } from './libzci/library-panel-feed';
import { parseCoreDrivenTrackId } from './libzci/queue-track-adapter';

interface TimedLyricLine {
  time: number;
  text: string;
}

interface TheaterLyricRow {
  id: string;
  type: 'lyric' | 'downtime';
  time: number;
  text: string;
  lyricIndex: number;
}

export interface LoadedLyrics {
  raw: string;
  lines: TimedLyricLine[];
  source: 'vorbis-comments' | 'embedded-metadata';
}

const LRC_TIMESTAMP_PATTERN = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const DEFAULT_DOWNTIME_THRESHOLD_SECONDS = 10;
const lyricsLoadCache = new Map<string, Promise<LoadedLyrics | null>>();
const remoteLyrics = new Map<string, { loaded: LoadedLyrics; revision: number }>();
let remoteLyricsRevision = 0;

function baseTrackLyricsKey(track: TrackItem): string {
  return `${track.id}:${track.extension}:${track.lastModified}:${track.size}`;
}

export function registerRemoteTrackLyrics(track: TrackItem, raw: string): void {
  if (track.kind !== 'stream' || raw.length > 64 * 1024) return;
  const lines = parseLrcLyrics(raw);
  if (!hasRenderableLyrics(raw, lines)) return;
  const key = baseTrackLyricsKey(track);
  if (remoteLyrics.get(key)?.loaded.raw === raw) return;
  remoteLyrics.set(key, { loaded: { raw, lines, source: 'embedded-metadata' }, revision: ++remoteLyricsRevision });
  if (remoteLyrics.size > 128) remoteLyrics.delete(remoteLyrics.keys().next().value!);
}

export function clearRemoteTrackLyrics(): void {
  remoteLyrics.clear();
  remoteLyricsRevision += 1;
}

function parseTimestamp(minutes: string, seconds: string, fraction: string | undefined): number | null {
  const minuteValue = Number(minutes);
  const secondValue = Number(seconds);
  if (!Number.isFinite(minuteValue) || !Number.isFinite(secondValue) || secondValue > 59) {
    return null;
  }

  const millisecondValue = Number((fraction ?? '0').padEnd(3, '0').slice(0, 3));
  return minuteValue * 60 + secondValue + millisecondValue / 1000;
}

export function parseLrcLyrics(raw: string): TimedLyricLine[] {
  const lines: TimedLyricLine[] = [];

  for (const rawLine of raw.split(/\r?\n/)) {
    LRC_TIMESTAMP_PATTERN.lastIndex = 0;
    const matches = [...rawLine.matchAll(LRC_TIMESTAMP_PATTERN)];

    if (matches.length === 0) {
      continue;
    }

    const text = rawLine.replace(LRC_TIMESTAMP_PATTERN, '').trim();

    if (!text) {
      continue;
    }

    for (const match of matches) {
      const time = parseTimestamp(match[1], match[2], match[3]);

      if (time !== null) {
        lines.push({ time, text });
      }
    }
  }

  return lines.sort((left, right) => left.time - right.time);
}

export function stripLrcTimestamps(raw: string): string {
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(LRC_TIMESTAMP_PATTERN, '').trim())
    .join('\n')
    .trim();
}

export function findActiveTimelineIndex(lines: Array<{ time: number }>, currentTime: number): number {
  if (lines.length === 0 || !Number.isFinite(currentTime)) {
    return -1;
  }

  let low = 0;
  let high = lines.length - 1;
  let activeIndex = -1;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);

    if (lines[middle].time <= currentTime) {
      activeIndex = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return activeIndex;
}

export function findActiveLyricIndex(lines: TimedLyricLine[], currentTime: number): number {
  return findActiveTimelineIndex(lines, currentTime);
}

export function buildTheaterLyricRows(
  lines: TimedLyricLine[],
  duration = 0,
  includeDowntime = true,
  downtimeThresholdSeconds = DEFAULT_DOWNTIME_THRESHOLD_SECONDS
): TheaterLyricRow[] {
  const rows: TheaterLyricRow[] = [];
  const thresholdSeconds =
    Number.isFinite(downtimeThresholdSeconds) && downtimeThresholdSeconds > 0
      ? downtimeThresholdSeconds
      : DEFAULT_DOWNTIME_THRESHOLD_SECONDS;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const isFirstLine = index === 0;
    const nextLine = lines[index + 1] ?? null;

    if (includeDowntime && isFirstLine && line.time > thresholdSeconds) {
      rows.push({
        id: `downtime-start-${line.time}`,
        type: 'downtime',
        time: 0,
        text: '',
        lyricIndex: -1
      });
    }

    rows.push({
      id: `lyric-${index}-${line.time}`,
      type: 'lyric',
      time: line.time,
      text: line.text,
      lyricIndex: index
    });

    if (!includeDowntime) {
      continue;
    }

    const downtimeStart = line.time + thresholdSeconds;

    if (nextLine) {
      if (nextLine.time - line.time > thresholdSeconds) {
        rows.push({
          id: `downtime-${index}-${downtimeStart}`,
          type: 'downtime',
          time: downtimeStart,
          text: '',
          lyricIndex: -1
        });
      }

      continue;
    }

    if (duration <= 0 || duration - line.time > thresholdSeconds) {
      rows.push({
        id: `downtime-end-${index}-${downtimeStart}`,
        type: 'downtime',
        time: downtimeStart,
        text: '',
        lyricIndex: -1
      });
    }
  }

  return rows;
}

export function hasRenderableLyrics(raw: string, lines = parseLrcLyrics(raw)): boolean {
  if (lines.length > 0) {
    return true;
  }

  const untimedLines = stripLrcTimestamps(raw)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  return untimedLines.length > 1;
}

export function getTrackLyricsLoadKey(track: TrackItem | null): string {
  if (!track) return '';
  const key = baseTrackLyricsKey(track);
  return `${key}:${remoteLyrics.get(key)?.revision ?? 0}`;
}

/**
 * Core lyrics for flag-driven rows (A2 details cutover). Library rows carry
 * their media id directly; queue rows join occurrence -> source key ->
 * catalog media through the live observation. Returns `null` for legacy ids,
 * a missing binding, unmapped occurrences, empty documents, and unrenderable
 * text so callers fall through to the file path. Core cue offsets stay
 * caller-side (matching the legacy parser, which also ignores LRC offsets).
 */
async function tryLoadCoreTrackLyrics(track: TrackItem): Promise<LoadedLyrics | null> {
  const store = getFlaggedProfileStore();

  if (!store) {
    return null;
  }

  const direct = parseCoreMediaId(track.id);
  const media = direct ?? mediaIdForCoreOccurrence(track.id, store);

  if (media === null) {
    return null;
  }

  const document = await queryFlaggedLyrics(media);

  if (!document) {
    return null;
  }

  const lines = document.lines
    .map((line) => ({ time: line.time_ms / 1000, text: line.text }))
    .sort((left, right) => left.time - right.time);

  if (!hasRenderableLyrics(document.raw, lines)) {
    return null;
  }

  return { raw: document.raw, lines, source: 'embedded-metadata' };
}

function mediaIdForCoreOccurrence(
  id: string,
  store: NonNullable<ReturnType<typeof getFlaggedProfileStore>>
): number | null {
  const occurrence = parseCoreDrivenTrackId(id);

  if (occurrence === null) {
    return null;
  }

  const observation = get(store.observation);
  return (
    mediaIdsForOccurrences(observation.queue?.rows ?? null, observation.catalog?.rows ?? null, [
      occurrence
    ])?.[0] ?? null
  );
}

async function loadTrackLyricsUncached(track: TrackItem): Promise<LoadedLyrics | null> {
  const coreLyrics = await tryLoadCoreTrackLyrics(track);

  if (coreLyrics) {
    return coreLyrics;
  }

  const file = await resolveTrackFile(track, { fresh: true });

  if (!file) {
    return null;
  }

  let raw = await withMediaFileReader(file, track.id, (readBytes) => readStreamLyrics(file, track.extension, readBytes));
  let source: LoadedLyrics['source'] = 'vorbis-comments';

  if (raw === null) {
    const { ALL_FORMATS, BlobSource, Input } = await import('mediabunny');
    const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    try {
      raw = (await input.getMetadataTags()).lyrics?.trim() ?? '';
      source = 'embedded-metadata';
    } finally {
      input.dispose();
    }
  }

  if (!raw || raw.length > MAX_EMBEDDED_LYRICS_BYTES) {
    return null;
  }

  const lines = parseLrcLyrics(raw);

  if (!hasRenderableLyrics(raw, lines)) {
    return null;
  }

  return {
    raw,
    lines,
    source
  };
}

export async function loadTrackLyrics(track: TrackItem | null): Promise<LoadedLyrics | null> {
  if (!track || track.kind !== 'stream') {
    return null;
  }

  const cacheKey = getTrackLyricsLoadKey(track);

  if (!cacheKey) {
    return null;
  }

  const enriched = remoteLyrics.get(baseTrackLyricsKey(track));
  if (enriched) return enriched.loaded;

  const cachedLyrics = lyricsLoadCache.get(cacheKey);

  if (cachedLyrics) {
    return cachedLyrics;
  }

  const lyricsPromise = loadTrackLyricsUncached(track).catch((error: unknown) => {
    lyricsLoadCache.delete(cacheKey);
    throw error;
  });

  lyricsLoadCache.set(cacheKey, lyricsPromise);
  if (lyricsLoadCache.size > 32) lyricsLoadCache.delete(lyricsLoadCache.keys().next().value!);
  return lyricsPromise;
}
