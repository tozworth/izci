import type { CoreLyricsDocument } from './lyrics-document';

/**
 * Bounded embedded-lyrics pool for on-demand lyric jobs (no output).
 *
 * The owner resolves a media id to a live `File` and reads its lyric
 * document through pooled `lyrics-probe.worker.ts` children (shared-Rust
 * reader over bounded `File` slices). Each child runs one job at a time;
 * the pool holds at most 4 concurrent jobs (mirroring the crude owner) and
 * rejects the fifth instead of queueing lyrics behind scans. Results stay
 * transient and never enter queue/catalog records.
 *
 * The `spawn` injection exists for unit tests (mock `Worker`); production
 * passes nothing and gets real children through the single
 * `lyrics-probe.worker.ts` import site. Nothing here decodes output,
 * stages media, or writes SQL.
 */

export type LyricsProbeWorkerLike = {
  postMessage(message: unknown): void;
  terminate(): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
};

export const LYRICS_POOL_SIZE = 4;

interface PoolSlot {
  worker: LyricsProbeWorkerLike;
  busy: boolean;
  request: string | null;
  resolve: ((document: CoreLyricsDocument | null) => void) | null;
  reject: ((error: unknown) => void) | null;
}

function defaultSpawn(): LyricsProbeWorkerLike {
  // Keep the `new URL(..., import.meta.url)` inline so Vite still emits the
  // worker chunk for this call site.
  const worker = new Worker(new URL('./lyrics-probe.worker.ts', import.meta.url), { type: 'module' });
  return worker as unknown as LyricsProbeWorkerLike;
}

function failureError(message: { type: string; [key: string]: unknown }): Error {
  const kind = message.kind;
  const error = new Error(String(message.detail ?? 'Lyrics job failed'));
  (error as { kind?: string }).kind = typeof kind === 'string' ? kind : 'decoder-failure';
  return error;
}

/** Reusable pool of embedded-lyrics reader workers. */
export class LyricsJobPool {
  private readonly slots: PoolSlot[] = [];
  private closed = false;

  constructor(
    readonly size: number = LYRICS_POOL_SIZE,
    spawn: () => LyricsProbeWorkerLike = defaultSpawn
  ) {
    if (!Number.isSafeInteger(size) || size < 1 || size > LYRICS_POOL_SIZE) {
      throw new Error(`Invalid lyrics pool size: ${String(size)}`);
    }
    for (let index = 0; index < size; index += 1) {
      const worker = spawn();
      const slot: PoolSlot = { worker, busy: false, request: null, resolve: null, reject: null };
      worker.onmessage = (event: MessageEvent) => this.route(slot, event.data as { type: string; [key: string]: unknown });
      worker.onerror = (event: ErrorEvent) => this.fail(slot, new Error(event.message || 'Lyrics worker failed'));
      this.slots.push(slot);
    }
  }

  get pending(): number {
    return this.slots.filter((slot) => slot.busy).length;
  }

  private route(slot: PoolSlot, message: { type: string; [key: string]: unknown }): void {
    if (!slot.busy || message.request !== slot.request) return;
    if (message.type === 'lyrics-complete') {
      const document = message.document as CoreLyricsDocument | null;
      slot.busy = false;
      slot.request = null;
      const resolve = slot.resolve;
      slot.resolve = null;
      slot.reject = null;
      resolve?.(document);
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

  /** Read one file's lyric document (`null` when it carries none). */
  inspect(file: File): Promise<CoreLyricsDocument | null> {
    if (this.closed) return Promise.reject(new Error('Lyrics pool is closed'));
    const free = this.slots.find((slot) => !slot.busy);
    if (!free) return Promise.reject(new Error(`Lyrics job budget exhausted: ${LYRICS_POOL_SIZE} concurrent jobs`));
    const request = crypto.randomUUID();
    return new Promise<CoreLyricsDocument | null>((resolve, reject) => {
      free.busy = true;
      free.request = request;
      free.resolve = resolve;
      free.reject = reject;
      free.worker.postMessage({ type: 'lyrics', file, request });
    });
  }

  /** Terminate every child and reject pending callers as cancelled. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    const error = Object.assign(new Error('Lyrics pool closed'), { kind: 'cancelled' });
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
