import { describe, expect, it } from 'vitest';
import { RENDITION_POOL_SIZE, RenditionJobPool, validateRenditionResult } from './rendition-job';

class MockWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly posted: unknown[] = [];
  terminated = false;
  postMessage(message: unknown): void {
    this.posted.push(message);
  }
  terminate(): void {
    this.terminated = true;
  }
  emit(message: unknown): void {
    this.onmessage?.({ data: message } as MessageEvent);
  }
}

const result = () => ({
  facts: null,
  rendition: { width: 256, height: 128, mime: 'image/png', bytes: 3 },
  metadata: null,
  png: new Uint8Array([1, 2, 3])
});

describe('rendition job pool', () => {
  it('pins the 4-concurrent crude budget', () => {
    expect(RENDITION_POOL_SIZE).toBe(4);
    expect(() => new RenditionJobPool(0, () => new MockWorker())).toThrow();
    expect(() => new RenditionJobPool(5, () => new MockWorker())).toThrow();
    const pool = new RenditionJobPool(2, () => new MockWorker());
    expect(pool.size).toBe(2);
    pool.close();
  });

  it('validates rendition results', () => {
    expect(() => validateRenditionResult(result())).not.toThrow();
    expect(() => validateRenditionResult({ ...result(), png: new Uint8Array(0) })).toThrow('bytes');
    expect(() => validateRenditionResult({ ...result(), rendition: { ...result().rendition!, mime: 'image/jpeg' } })).toThrow('mime');
    expect(() => validateRenditionResult({ ...result(), cache: 'stale' as never })).toThrow('cache');
  });

  it('renders through free children with validated results', async () => {
    const workers: MockWorker[] = [];
    const pool = new RenditionJobPool(2, () => {
      const worker = new MockWorker();
      workers.push(worker);
      return worker;
    });
    const file = new File(['art'], 'cover.mp3');
    const pending = pool.render(file, { kind: 'artwork', spec: { max_edge: 512 } });
    expect(pool.pending).toBe(1);
    expect(workers[0]!.posted[0]).toMatchObject({ type: 'rendition', job: { kind: 'artwork', spec: { max_edge: 512 } } });
    const request = (workers[0]!.posted[0] as { request: string }).request;
    workers[0]!.emit({ type: 'rendition-complete', request, result: result() });
    await expect(pending).resolves.toMatchObject({ rendition: { width: 256 } });
    expect(pool.pending).toBe(0);

    // Malformed worker payloads reject instead of poisoning callers.
    const bad = pool.render(file, { kind: 'artwork', spec: { max_edge: 512 } });
    const badRequest = (workers[0]!.posted[1] as { request: string }).request;
    workers[0]!.emit({ type: 'rendition-complete', request: badRequest, result: { ...result(), png: 'x' } });
    await expect(bad).rejects.toThrow('bytes');
    pool.close();
  });

  it('rejects the fifth concurrent job and surfaces failures', async () => {
    const workers: MockWorker[] = [];
    const pool = new RenditionJobPool(4, () => {
      const worker = new MockWorker();
      workers.push(worker);
      return worker;
    });
    const job = { kind: 'artwork' as const, spec: { max_edge: 512 } };
    const pendings = [0, 1, 2, 3].map((index) => pool.render(new File([String(index)], `${index}.mp3`), job));
    await expect(pool.render(new File(['x'], 'x.mp3'), job)).rejects.toThrow('budget exhausted');
    const firstRequest = (workers[0]!.posted[0] as { request: string }).request;
    workers[0]!.emit({ type: 'failed', request: firstRequest, kind: 'corrupt', detail: 'bad pixels' });
    for (let index = 1; index < 4; index += 1) {
      const request = (workers[index]!.posted[0] as { request: string }).request;
      workers[index]!.emit({ type: 'rendition-complete', request, result: result() });
    }
    const settled = await Promise.allSettled(pendings);
    expect(settled[0]!.status).toBe('rejected');
    expect((settled[0] as PromiseRejectedResult).reason).toMatchObject({ kind: 'corrupt' });
    pool.close();
    expect(workers.every((worker) => worker.terminated)).toBe(true);
  });

  it('rejects pending callers on close', async () => {
    const workers: MockWorker[] = [];
    const pool = new RenditionJobPool(1, () => {
      const worker = new MockWorker();
      workers.push(worker);
      return worker;
    });
    const pending = pool.render(new File(['a'], 'a.mp3'), { kind: 'artwork', spec: { max_edge: 512 } });
    pool.close();
    await expect(pending).rejects.toMatchObject({ kind: 'cancelled' });
    await expect(pool.render(new File(['b'], 'b.mp3'), { kind: 'artwork', spec: { max_edge: 512 } })).rejects.toThrow(
      'Rendition pool is closed'
    );
  });
});
