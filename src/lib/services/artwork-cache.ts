import { loadEmbeddedStreamArtwork } from '$lib/services/stream-artwork';
import type { TrackItem } from '$lib/types';
import { get } from 'svelte/store';
import { getFlaggedProfileStore } from './libzci/flagged-binding';
import { queryFlaggedArtwork } from './libzci/flagged-details';
import { mediaIdsForOccurrences } from './libzci/catalog-source';
import type { CatalogSnapshotRow } from './libzci/catalog-snapshot';
import type { QueueSnapshotRow } from './libzci/queue-snapshot';
import { parseCoreMediaId } from './libzci/library-panel-feed';
import { parseCoreDrivenTrackId } from './libzci/queue-track-adapter';
import type { CoreEncodedArtwork } from './libzci/artwork-job';
import { toArrayBuffer } from './stream-meta-binary';

export const ALBUM_ARTWORK_THUMBNAIL_SIZE = 96;

const DATABASE_NAME = 'izci-artwork-cache';
const DATABASE_VERSION = 1;
const SOURCE_STORE_NAME = 'sources';
const RENDITION_STORE_NAME = 'renditions';
// Recheck negatives recorded before restored native paths were readable.
const EXTRACTION_VERSION = 2;
const RENDITION_VERSION = 1;
const MAX_RENDITION_BYTES = 48 * 1024 * 1024;

interface ArtworkSourceRecord {
  sourceKey: string;
  fingerprint: string;
  assetId: string | null;
  checkedAt: number;
}

interface ArtworkRenditionRecord {
  key: string;
  assetId: string;
  maxEdge: number;
  blob: Blob;
  width: number;
  height: number;
  byteSize: number;
  lastAccessed: number;
}

export interface CachedArtworkThumbnail {
  assetId: string;
  blob: Blob;
  width: number;
  height: number;
}

const pendingLoads = new Map<string, Promise<CachedArtworkThumbnail | null>>();
let pruneScheduled = false;

function isArtworkCandidate(track: TrackItem): boolean {
  return track.kind === 'stream' && (track.extension === 'flac' || track.extension === 'opus');
}

export function getArtworkSourceFingerprint(track: TrackItem): string {
  return [track.extension, track.size, track.lastModified, EXTRACTION_VERSION].join(':');
}

export function getArtworkRenditionKey(assetId: string, maxEdge: number): string {
  return `${assetId}:${maxEdge}:v${RENDITION_VERSION}`;
}

/**
 * Resolve a track id to its core catalog media id (`null` for legacy ids and
 * unmapped occurrences). Library rows carry the id directly; queue rows join
 * occurrence -> source key -> catalog media. Pure: no stores, no posting.
 */
export function resolveCoreThumbnailMedia(
  id: unknown,
  queueRows: QueueSnapshotRow[] | null | undefined,
  catalogRows: CatalogSnapshotRow[] | null | undefined
): number | null {
  const direct = parseCoreMediaId(id);

  if (direct !== null) {
    return direct;
  }

  const occurrence = parseCoreDrivenTrackId(id);

  if (occurrence === null) {
    return null;
  }

  return mediaIdsForOccurrences(queueRows, catalogRows, [occurrence])?.[0] ?? null;
}

/**
 * Map validated core artwork bytes to a Blob (`null` for empty payloads).
 * Pure: lets the byte mapping stay pinned without canvas or storage.
 */
export function coreArtworkToBlob(
  artwork: Pick<CoreEncodedArtwork, 'bytes' | 'info'> | null
): Blob | null {
  if (!artwork || !(artwork.bytes instanceof Uint8Array) || artwork.bytes.length === 0) {
    return null;
  }

  const mime = typeof artwork.info?.mime === 'string' ? artwork.info.mime : '';
  return new Blob([toArrayBuffer(artwork.bytes)], { type: mime || undefined });
}

/**
 * Core artwork source for flag-driven rows (A2 details cutover). Resolves the
 * cover worker-side and returns its bytes as a Blob; `null` for legacy ids, a
 * missing binding, unmapped occurrences, and missing covers so the shared
 * flow records its normal negative cache instead of hitting the throwing
 * file path. Worker failures reject like file-read failures. Cover bytes are
 * keyed under the stable track fingerprint, so a cover changed without a
 * fingerprint change stays stale until the extraction version bumps — the
 * worker-rendition adoption owns precise invalidation later.
 */
async function loadCoreArtworkSource(track: TrackItem): Promise<{ blob: Blob } | null> {
  const store = getFlaggedProfileStore();

  if (!store) {
    return null;
  }

  const observation = get(store.observation);
  const media = resolveCoreThumbnailMedia(
    track.id,
    observation.queue?.rows ?? null,
    observation.catalog?.rows ?? null
  );

  if (media === null) {
    return null;
  }

  const artwork = await queryFlaggedArtwork(media);
  const blob = coreArtworkToBlob(artwork);

  if (!blob) {
    return null;
  }

  return { blob };
}

/**
 * Artwork source for one track: flag-driven rows resolve worker-side (never
 * touching the throwing file path, even on a miss), everything else keeps
 * the exact embedded-file path.
 */
async function loadCoreOrEmbeddedArtwork(track: TrackItem): Promise<{ blob: Blob } | null> {
  const isCoreRow =
    parseCoreMediaId(track.id) !== null || parseCoreDrivenTrackId(track.id) !== null;

  if (isCoreRow && getFlaggedProfileStore()) {
    return loadCoreArtworkSource(track);
  }

  return loadEmbeddedStreamArtwork(track);
}

export function fitArtworkRenditionSize(width: number, height: number, maxEdge: number): {
  width: number;
  height: number;
} {
  if (width <= 0 || height <= 0 || maxEdge <= 0) {
    return { width: 0, height: 0 };
  }

  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale))
  };
}

async function openArtworkDatabase(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return null;
  }

  return await new Promise((resolve) => {
    const request = window.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;

      if (!database.objectStoreNames.contains(SOURCE_STORE_NAME)) {
        database.createObjectStore(SOURCE_STORE_NAME, { keyPath: 'sourceKey' });
      }

      if (!database.objectStoreNames.contains(RENDITION_STORE_NAME)) {
        database.createObjectStore(RENDITION_STORE_NAME, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

async function readRecord<T>(storeName: string, key: IDBValidKey): Promise<T | null> {
  const database = await openArtworkDatabase();

  if (!database) {
    return null;
  }

  return await new Promise((resolve) => {
    const transaction = database.transaction(storeName, 'readonly');
    const request = transaction.objectStore(storeName).get(key);

    request.onsuccess = () => resolve((request.result as T | undefined) ?? null);
    request.onerror = () => resolve(null);
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => database.close();
    transaction.onabort = () => database.close();
  });
}

async function writeSourceAndRendition(
  source: ArtworkSourceRecord,
  rendition?: ArtworkRenditionRecord
): Promise<void> {
  const database = await openArtworkDatabase();

  if (!database) {
    return;
  }

  const storeNames = rendition
    ? [SOURCE_STORE_NAME, RENDITION_STORE_NAME]
    : [SOURCE_STORE_NAME];

  await new Promise<void>((resolve) => {
    const transaction = database.transaction(storeNames, 'readwrite');
    transaction.objectStore(SOURCE_STORE_NAME).put(source);

    if (rendition) {
      transaction.objectStore(RENDITION_STORE_NAME).put(rendition);
    }

    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      resolve();
    };
    transaction.onabort = () => {
      database.close();
      resolve();
    };
  });
}

async function touchRendition(record: ArtworkRenditionRecord): Promise<void> {
  const database = await openArtworkDatabase();

  if (!database) {
    return;
  }

  const transaction = database.transaction(RENDITION_STORE_NAME, 'readwrite');
  transaction.objectStore(RENDITION_STORE_NAME).put({
    ...record,
    lastAccessed: Date.now()
  });
  transaction.oncomplete = () => database.close();
  transaction.onerror = () => database.close();
  transaction.onabort = () => database.close();
}

async function hashBlob(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', 0.84));
}

async function createRendition(blob: Blob, maxEdge: number): Promise<{
  blob: Blob;
  width: number;
  height: number;
} | null> {
  if (typeof createImageBitmap !== 'function') {
    return null;
  }

  let bitmap: ImageBitmap | null = null;

  try {
    bitmap = await createImageBitmap(blob);
    const size = fitArtworkRenditionSize(bitmap.width, bitmap.height, maxEdge);

    if (size.width === 0 || size.height === 0) {
      return null;
    }

    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(size.width, size.height);
      const context = canvas.getContext('2d');

      if (!context) {
        return null;
      }

      context.drawImage(bitmap, 0, 0, size.width, size.height);
      const renditionBlob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.84 });
      return { blob: renditionBlob, ...size };
    }

    if (typeof document === 'undefined') {
      return null;
    }

    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d');

    if (!context) {
      return null;
    }

    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const renditionBlob = await canvasToBlob(canvas);
    return renditionBlob ? { blob: renditionBlob, ...size } : null;
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}

async function pruneArtworkCache(): Promise<void> {
  const database = await openArtworkDatabase();

  if (!database) {
    return;
  }

  const records = await new Promise<ArtworkRenditionRecord[]>((resolve) => {
    const transaction = database.transaction(RENDITION_STORE_NAME, 'readonly');
    const request = transaction.objectStore(RENDITION_STORE_NAME).getAll();
    request.onsuccess = () => resolve((request.result as ArtworkRenditionRecord[]) ?? []);
    request.onerror = () => resolve([]);
  });
  const totalBytes = records.reduce((sum, record) => sum + record.byteSize, 0);

  if (totalBytes <= MAX_RENDITION_BYTES) {
    database.close();
    return;
  }

  const transaction = database.transaction(RENDITION_STORE_NAME, 'readwrite');
  const store = transaction.objectStore(RENDITION_STORE_NAME);
  let retainedBytes = totalBytes;

  for (const record of [...records].sort((left, right) => left.lastAccessed - right.lastAccessed)) {
    if (retainedBytes <= MAX_RENDITION_BYTES) {
      break;
    }

    store.delete(record.key);
    retainedBytes -= record.byteSize;
  }

  transaction.oncomplete = () => database.close();
  transaction.onerror = () => database.close();
  transaction.onabort = () => database.close();
}

function scheduleCachePrune(): void {
  if (pruneScheduled || typeof window === 'undefined') {
    return;
  }

  pruneScheduled = true;
  window.setTimeout(() => {
    pruneScheduled = false;
    void pruneArtworkCache();
  }, 0);
}

async function loadArtworkThumbnail(
  track: TrackItem,
  maxEdge: number
): Promise<CachedArtworkThumbnail | null> {
  const sourceKey = track.id;
  const fingerprint = getArtworkSourceFingerprint(track);
  const storedSource = await readRecord<ArtworkSourceRecord>(SOURCE_STORE_NAME, sourceKey);

  if (storedSource?.fingerprint === fingerprint) {
    if (!storedSource.assetId) {
      return null;
    }

    const rendition = await readRecord<ArtworkRenditionRecord>(
      RENDITION_STORE_NAME,
      getArtworkRenditionKey(storedSource.assetId, maxEdge)
    );

    if (rendition) {
      void touchRendition(rendition);
      return rendition;
    }
  }

  const embeddedArtwork = await loadCoreOrEmbeddedArtwork(track);

  if (!embeddedArtwork) {
    await writeSourceAndRendition({
      sourceKey,
      fingerprint,
      assetId: null,
      checkedAt: Date.now()
    });
    return null;
  }

  const assetId = await hashBlob(embeddedArtwork.blob);
  const renditionKey = getArtworkRenditionKey(assetId, maxEdge);
  const existingRendition = await readRecord<ArtworkRenditionRecord>(RENDITION_STORE_NAME, renditionKey);

  if (existingRendition) {
    await writeSourceAndRendition({ sourceKey, fingerprint, assetId, checkedAt: Date.now() });
    void touchRendition(existingRendition);
    return existingRendition;
  }

  const rendered = await createRendition(embeddedArtwork.blob, maxEdge);

  if (!rendered) {
    // Decoding/rendering failures do not prove the source lacks artwork.
    return null;
  }

  const rendition: ArtworkRenditionRecord = {
    key: renditionKey,
    assetId,
    maxEdge,
    blob: rendered.blob,
    width: rendered.width,
    height: rendered.height,
    byteSize: rendered.blob.size,
    lastAccessed: Date.now()
  };

  await writeSourceAndRendition(
    { sourceKey, fingerprint, assetId, checkedAt: Date.now() },
    rendition
  );
  scheduleCachePrune();
  return rendition;
}

export function getCachedArtworkThumbnail(
  track: TrackItem,
  maxEdge = ALBUM_ARTWORK_THUMBNAIL_SIZE
): Promise<CachedArtworkThumbnail | null> {
  if (!isArtworkCandidate(track)) {
    return Promise.resolve(null);
  }

  const loadKey = `${track.id}:${getArtworkSourceFingerprint(track)}:${maxEdge}`;
  const pending = pendingLoads.get(loadKey);

  if (pending) {
    return pending;
  }

  const request = loadArtworkThumbnail(track, maxEdge)
    .catch(() => null)
    .finally(() => pendingLoads.delete(loadKey));
  pendingLoads.set(loadKey, request);
  return request;
}

export async function invalidateCachedArtwork(trackIds: Iterable<string>): Promise<void> {
  const ids = [...new Set(trackIds)].filter(Boolean);

  if (ids.length === 0) return;

  for (const id of ids) {
    for (const key of pendingLoads.keys()) {
      if (key.startsWith(`${id}:`)) pendingLoads.delete(key);
    }
  }

  const database = await openArtworkDatabase();

  if (!database) return;

  await new Promise<void>((resolve) => {
    const transaction = database.transaction(SOURCE_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(SOURCE_STORE_NAME);

    for (const id of ids) store.delete(id);

    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = transaction.onabort = () => {
      database.close();
      resolve();
    };
  });
}
