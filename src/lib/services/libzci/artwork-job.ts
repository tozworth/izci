/**
 * Bounded embedded-artwork pool for on-demand artwork jobs (no output).
 *
 * The owner resolves a media id to a live `File` and extracts its encoded
 * artwork through pooled `artwork-probe.worker.ts` children (shared-Rust
 * reader over bounded `File` slices). Each child runs one job at a time;
 * the pool holds at most 4 concurrent jobs (mirroring the crude owner) and
 * rejects the fifth instead of queueing artwork behind scans. Payloads stay
 * transient and never enter queue/catalog records.
 *
 * The `spawn` injection exists for unit tests (mock `Worker`); production
 * passes nothing and gets real children through the single
 * `artwork-probe.worker.ts` import site. Nothing here decodes output,
 * stages media, or writes SQL.
 */

export interface CoreArtworkInfo {
  mime: string;
  picture_type: number;
  bytes: number;
}

export interface CoreEncodedArtwork {
  info: CoreArtworkInfo;
  bytes: Uint8Array;
}

export const ARTWORK_POOL_SIZE = 4;
export const ARTWORK_MAX_BYTES = 16 * 1024 * 1024;

/** Validate encoded artwork before it reaches callers (null = no cover). */
export function validateEncodedArtwork(artwork: CoreEncodedArtwork): void {
  if (typeof artwork !== 'object' || artwork === null) throw new Error('Invalid artwork: expected an object');
  const info = artwork.info;
  if (typeof info !== 'object' || info === null) throw new Error('Invalid artwork info: expected an object');
  if (typeof info.mime !== 'string' || info.mime.length === 0 || info.mime.includes('\0')) {
    throw new Error('Invalid artwork mime: expected non-empty text without NUL');
  }
  if (!Number.isSafeInteger(info.picture_type) || info.picture_type < 0) {
    throw new Error(`Invalid artwork picture_type: ${String(info.picture_type)}`);
  }
  if (!Number.isSafeInteger(info.bytes) || info.bytes < 0 || info.bytes > ARTWORK_MAX_BYTES) {
    throw new Error(`Invalid artwork byte count: ${String(info.bytes)}`);
  }
  if (!(artwork.bytes instanceof Uint8Array) || artwork.bytes.length === 0 || artwork.bytes.length > ARTWORK_MAX_BYTES) {
    throw new Error(`Invalid artwork bytes: expected 1..${ARTWORK_MAX_BYTES} bytes`);
  }
}

export type ArtworkProbeWorkerLike = {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
};

interface PoolSlot {
  worker: ArtworkProbeWorkerLike;
  busy: boolean;
  request: string | null;
  resolve: ((artwork: CoreEncodedArtwork | null) => void) | null;
  reject: ((error: unknown) => void) | null;
}

function defaultSpawn(): ArtworkProbeWorkerLike {
  // Keep the `new URL(..., import.meta.url)` inline so Vite still emits the
  // worker chunk for this call site.
  const worker = new Worker(new URL('./artwork-probe.worker.ts', import.meta.url), { type: 'module' });
  return worker as unknown as ArtworkProbeWorkerLike;
}

function failureError(message: { type: string; [key: string]: unknown }): Error {
  const kind = message.kind;
  const error = new Error(String(message.detail ?? 'Artwork job failed'));
  (error as { kind?: string }).kind = typeof kind === 'string' ? kind : 'decoder-failure';
  return error;
}

/** Reusable pool of embedded-artwork reader workers. */
export class ArtworkJobPool {
  private readonly slots: PoolSlot[] = [];
  private closed = false;

  constructor(
    readonly size: number = ARTWORK_POOL_SIZE,
    spawn: () => ArtworkProbeWorkerLike = defaultSpawn
  ) {
    if (!Number.isSafeInteger(size) || size < 1 || size > ARTWORK_POOL_SIZE) {
      throw new Error(`Invalid artwork pool size: ${String(size)}`);
    }
    for (let index = 0; index < size; index += 1) {
      const worker = spawn();
      const slot: PoolSlot = { worker, busy: false, request: null, resolve: null, reject: null };
      worker.onmessage = (event: MessageEvent) => this.route(slot, event.data as { type: string; [key: string]: unknown });
      worker.onerror = (event: ErrorEvent) => this.fail(slot, new Error(event.message || 'Artwork worker failed'));
      this.slots.push(slot);
    }
  }

  get pending(): number {
    return this.slots.filter((slot) => slot.busy).length;
  }

  private route(slot: PoolSlot, message: { type: string; [key: string]: unknown }): void {
    if (!slot.busy || message.request !== slot.request) return;
    if (message.type === 'artwork-complete') {
      const artwork = message.artwork as CoreEncodedArtwork | null;
      slot.busy = false;
      slot.request = null;
      const resolve = slot.resolve;
      slot.resolve = null;
      slot.reject = null;
      resolve?.(artwork);
      return;
    }
    if (message.type === 'failed') {
      const reject = slot.reject;
      slot.busy = false;
      slot.request = null;
      slot.resolve = null;
      slot.reject = null;
      reject?.(failureError(message));
    }
  }

  private fail(slot: PoolSlot, error: Error): void {
    if (!slot.busy) return;
    const reject = slot.reject;
    slot.busy = false;
    slot.request = null;
    slot.resolve = null;
    slot.reject = null;
    reject?.(error);
  }

  /** Extract one file's encoded artwork (`null` when it carries none). */
  inspect(file: File): Promise<CoreEncodedArtwork | null> {
    if (this.closed) return Promise.reject(new Error('Artwork pool is closed'));
    const free = this.slots.find((slot) => !slot.busy);
    if (!free) return Promise.reject(new Error(`Artwork job budget exhausted: ${ARTWORK_POOL_SIZE} concurrent jobs`));
    const request = crypto.randomUUID();
    return new Promise<CoreEncodedArtwork | null>((resolve, reject) => {
      free.busy = true;
      free.request = request;
      free.resolve = resolve;
      free.reject = reject;
      free.worker.postMessage({ type: 'artwork', file, request });
    });
  }

  /** Terminate every child and reject pending callers as cancelled. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    const error = Object.assign(new Error('Artwork pool closed'), { kind: 'cancelled' });
    for (const slot of this.slots) {
      slot.resolve = null;
      slot.reject?.(error);
      slot.reject = null;
      slot.busy = false;
      try {
        slot.worker.terminate();
      } catch {
        // Best effort.
      }
    }
  }
}
