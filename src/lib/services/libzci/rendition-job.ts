import { buildRenditionRequest, type CoreRenditionKind, type CoreRenditionRequest } from './rendition-request';

/**
 * Bounded visual rendition pool for on-demand image/artwork jobs (no output).
 *
 * The owner resolves a media id to a live `File` and renders a bounded PNG
 * through pooled `rendition-probe.worker.ts` children (shared-Rust decode,
 * orientation, color, and resize). Each child runs one job at a time; the
 * pool holds at most 4 concurrent jobs (mirroring the crude owner) and
 * rejects the fifth instead of queueing renditions behind scans. Results
 * stay transient and never enter queue/catalog records.
 *
 * The `spawn` injection exists for unit tests (mock `Worker`); production
 * passes nothing and gets real children through the single
 * `rendition-probe.worker.ts` import site. Nothing here decodes output,
 * stages media, or writes SQL.
 */

export interface CoreRenditionResult {
  facts: Record<string, unknown> | null;
  rendition: { width: number; height: number; mime: string; bytes: number } | null;
  metadata: Record<string, unknown> | null;
  png: Uint8Array;
  displayPath?: string;
  cache?: 'hit' | 'miss' | 'unavailable';
}

export const RENDITION_POOL_SIZE = 4;
export const RENDITION_MAX_PNG_BYTES = 8 * 1024 * 1024;

/** Validate a rendition result before it reaches callers or the cache. */
export function validateRenditionResult(result: CoreRenditionResult): void {
  if (typeof result !== 'object' || result === null) throw new Error('Invalid rendition result: expected an object');
  for (const field of ['facts', 'metadata'] as const) {
    const value = result[field];
    if (value !== null && (typeof value !== 'object' || Array.isArray(value))) {
      throw new Error(`Invalid rendition ${field}: expected an object or null`);
    }
  }
  const rendition = result.rendition;
  if (rendition !== null) {
    if (typeof rendition !== 'object') throw new Error('Invalid rendition descriptor: expected an object or null');
    if (!Number.isSafeInteger(rendition.width) || rendition.width <= 0) {
      throw new Error(`Invalid rendition width: ${String(rendition.width)}`);
    }
    if (!Number.isSafeInteger(rendition.height) || rendition.height <= 0) {
      throw new Error(`Invalid rendition height: ${String(rendition.height)}`);
    }
    if (rendition.mime !== 'image/png') throw new Error(`Invalid rendition mime: ${String(rendition.mime)}`);
    if (!Number.isSafeInteger(rendition.bytes) || rendition.bytes <= 0) {
      throw new Error(`Invalid rendition byte count: ${String(rendition.bytes)}`);
    }
  }
  if (!(result.png instanceof Uint8Array) || result.png.length === 0 || result.png.length > RENDITION_MAX_PNG_BYTES) {
    throw new Error(`Invalid rendition bytes: expected 1..${RENDITION_MAX_PNG_BYTES} bytes`);
  }
  if (result.displayPath !== undefined && (typeof result.displayPath !== 'string' || result.displayPath.includes('\0'))) {
    throw new Error('Invalid rendition display path: expected text without NUL');
  }
  if (result.cache !== undefined && result.cache !== 'hit' && result.cache !== 'miss' && result.cache !== 'unavailable') {
    throw new Error(`Invalid rendition cache status: ${String(result.cache)}`);
  }
}

export type RenditionProbeWorkerLike = {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
};

interface PoolSlot {
  worker: RenditionProbeWorkerLike;
  busy: boolean;
  request: string | null;
  resolve: ((result: CoreRenditionResult) => void) | null;
  reject: ((error: unknown) => void) | null;
}

function defaultSpawn(): RenditionProbeWorkerLike {
  // Keep the `new URL(..., import.meta.url)` inline so Vite still emits the
  // worker chunk for this call site.
  const worker = new Worker(new URL('./rendition-probe.worker.ts', import.meta.url), { type: 'module' });
  return worker as unknown as RenditionProbeWorkerLike;
}

function failureError(message: { type: string; [key: string]: unknown }): Error {
  const kind = message.kind;
  const error = new Error(String(message.detail ?? 'Rendition job failed'));
  (error as { kind?: string }).kind = typeof kind === 'string' ? kind : 'decoder-failure';
  return error;
}

/** Reusable pool of visual rendition workers. */
export class RenditionJobPool {
  private readonly slots: PoolSlot[] = [];
  private closed = false;

  constructor(
    readonly size: number = RENDITION_POOL_SIZE,
    spawn: () => RenditionProbeWorkerLike = defaultSpawn
  ) {
    if (!Number.isSafeInteger(size) || size < 1 || size > RENDITION_POOL_SIZE) {
      throw new Error(`Invalid rendition pool size: ${String(size)}`);
    }
    for (let index = 0; index < size; index += 1) {
      const worker = spawn();
      const slot: PoolSlot = { worker, busy: false, request: null, resolve: null, reject: null };
      worker.onmessage = (event: MessageEvent) => this.route(slot, event.data as { type: string; [key: string]: unknown });
      worker.onerror = (event: ErrorEvent) => this.fail(slot, new Error(event.message || 'Rendition worker failed'));
      this.slots.push(slot);
    }
  }

  get pending(): number {
    return this.slots.filter((slot) => slot.busy).length;
  }

  private route(slot: PoolSlot, message: { type: string; [key: string]: unknown }): void {
    if (!slot.busy || message.request !== slot.request) return;
    if (message.type === 'rendition-complete') {
      const result = message.result as CoreRenditionResult;
      try {
        validateRenditionResult(result);
      } catch (error) {
        const reject = slot.reject;
        slot.busy = false;
        slot.request = null;
        slot.resolve = null;
        slot.reject = null;
        reject?.(error);
        return;
      }
      slot.busy = false;
      slot.request = null;
      const resolve = slot.resolve;
      slot.resolve = null;
      slot.reject = null;
      resolve?.(result);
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

  /** Render one file through a job request (kind + `max_edge`). */
  render(file: File, job: CoreRenditionRequest): Promise<CoreRenditionResult> {
    if (this.closed) return Promise.reject(new Error('Rendition pool is closed'));
    const built = buildRenditionRequest(job.kind as CoreRenditionKind, job.spec.max_edge);
    const free = this.slots.find((slot) => !slot.busy);
    if (!free) return Promise.reject(new Error(`Rendition job budget exhausted: ${RENDITION_POOL_SIZE} concurrent jobs`));
    const request = crypto.randomUUID();
    return new Promise<CoreRenditionResult>((resolve, reject) => {
      free.busy = true;
      free.request = request;
      free.resolve = resolve;
      free.reject = reject;
      free.worker.postMessage({ type: 'rendition', file, job: built, request });
    });
  }

  /** Terminate every child and reject pending callers as cancelled. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    const error = Object.assign(new Error('Rendition pool closed'), { kind: 'cancelled' });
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
