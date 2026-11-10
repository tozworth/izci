import type { ProbeFacts } from './probe-input';

/**
 * Bounded probe-worker pool for scan execution (no AudioContext).
 *
 * The owner keeps one pool sized to the scan plan `probe_concurrency` and
 * probes files through facts-only `scan-probe.worker.ts` children (same
 * provider stack as playback, no output): audio/module facts plus raster
 * image facts. Each child runs one probe at a time; this pool queues callers
 * over free children so scans overlap probing without growing unbounded
 * workers. Unknown-extension verification rides the regular `verifyUnknown`
 * flag per file.
 *
 * The `spawn` injection exists for unit tests (mock `Worker`); production
 * passes nothing and gets real children through the single
 * `scan-probe.worker.ts` import site. Nothing here decodes output, stages
 * media, or writes SQL.
 */

export type ScanProbeWorkerLike = {
  postMessage(message: unknown): void;
  terminate(): void;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
};

interface PoolSlot {
  worker: ScanProbeWorkerLike;
  busy: boolean;
  request: string | null;
  resolve: ((probe: ProbeFacts) => void) | null;
  reject: ((error: unknown) => void) | null;
}

function defaultSpawn(): ScanProbeWorkerLike {
  // Keep the `new URL(..., import.meta.url)` inline so Vite still emits the
  // worker chunk for this call site.
  const worker = new Worker(new URL('./scan-probe.worker.ts', import.meta.url), { type: 'module' });
  return worker as unknown as ScanProbeWorkerLike;
}

function failureError(message: { type: string; [key: string]: unknown }): Error {
  const kind = message.kind;
  const error = new Error(String(message.detail ?? 'Probe failed'));
  (error as { kind?: string }).kind = typeof kind === 'string' ? kind : 'decoder-failure';
  return error;
}

/** Reusable pool of facts-only probe workers. */
export class ScanProbePool {
  private readonly slots: PoolSlot[] = [];
  private readonly queue: Array<{
    file: File;
    verifyUnknown: boolean;
    resolve: (probe: ProbeFacts) => void;
    reject: (error: unknown) => void;
  }> = [];
  private closed = false;

  constructor(
    readonly size: number,
    spawn: () => ScanProbeWorkerLike = defaultSpawn
  ) {
    if (!Number.isSafeInteger(size) || size < 1 || size > 8) {
      throw new Error(`Invalid probe pool size: ${String(size)}`);
    }
    for (let index = 0; index < size; index += 1) {
      const worker = spawn();
      const slot: PoolSlot = { worker, busy: false, request: null, resolve: null, reject: null };
      worker.onmessage = (event: MessageEvent) => this.route(slot, event.data as { type: string; [key: string]: unknown });
      worker.onerror = (event: ErrorEvent) => this.fail(slot, new Error(event.message || 'Probe worker failed'));
      worker.postMessage({ type: 'init' });
      this.slots.push(slot);
    }
  }

  get pending(): number {
    return this.slots.filter((slot) => slot.busy).length + this.queue.length;
  }

  private route(slot: PoolSlot, message: { type: string; [key: string]: unknown }): void {
    if (message.type === 'ready') return;
    if (!slot.busy || message.request !== slot.request) return;
    if (message.type === 'probe-complete') {
      const probe = message.probe as ProbeFacts | undefined;
      if (!probe || typeof probe !== 'object' || (probe.kind !== 'audio' && probe.kind !== 'image')) {
        this.release(slot, () => slot.reject?.(Object.assign(new Error('Probe returned no facts'), { kind: 'decoder-failure' })));
        return;
      }
      this.release(slot, () => slot.resolve?.(probe));
      return;
    }
    if (message.type === 'failed') {
      this.release(slot, () => slot.reject?.(failureError(message)));
      return;
    }
  }

  private fail(slot: PoolSlot, error: Error): void {
    if (!slot.busy) return;
    this.release(slot, () => slot.reject?.(error));
  }

  private release(slot: PoolSlot, settle: () => void): void {
    slot.busy = false;
    settle();
    slot.request = null;
    slot.resolve = null;
    slot.reject = null;
    const next = this.queue.shift();
    if (!next) return;
    if (this.closed) {
      next.reject(Object.assign(new Error('Probe pool closed'), { kind: 'cancelled' }));
      return;
    }
    const free = this.slots.find((slot) => !slot.busy);
    if (free) this.start(free, next.file, next.verifyUnknown).then(next.resolve, next.reject);
    else this.queue.unshift(next);
  }

  private start(slot: PoolSlot, file: File, verifyUnknown: boolean): Promise<ProbeFacts> {
    const request = crypto.randomUUID();
    return new Promise<ProbeFacts>((resolve, reject) => {
      slot.busy = true;
      slot.request = request;
      slot.resolve = resolve;
      slot.reject = reject;
      slot.worker.postMessage({ type: 'probe', file, verifyUnknown, request });
    });
  }

  /** Probe one file to catalog facts (audio/module/image; unknown verification per file). */
  inspect(file: File, verifyUnknown: boolean): Promise<ProbeFacts> {
    if (this.closed) return Promise.reject(new Error('Probe pool is closed'));
    const free = this.slots.find((slot) => !slot.busy);
    if (free) return this.start(free, file, verifyUnknown);
    return new Promise<ProbeFacts>((resolve, reject) => {
      this.queue.push({ file, verifyUnknown, resolve, reject });
    });
  }

  /** Terminate every child and reject queued callers as cancelled. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    const error = Object.assign(new Error('Probe pool closed'), { kind: 'cancelled' });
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
    for (const queued of this.queue.splice(0)) queued.reject(error);
  }
}
