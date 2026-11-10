import { describe, expect, it, vi, afterEach } from 'vitest';
import { ScanProbePool, type ScanProbeWorkerLike } from './scan-probe';

class MockWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly posted: unknown[] = [];
  readonly terminated: string[] = [];
  constructor(readonly url?: URL) {}
  postMessage(message: unknown): void {
    this.posted.push(message);
  }
  terminate(): void {
    this.terminated.push('terminated');
  }
  emit(message: unknown): void {
    this.onmessage?.({ data: message } as MessageEvent);
  }
}

describe('scan probe pool', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('rejects invalid pool sizes', () => {
    expect(() => new ScanProbePool(0, () => new MockWorker())).toThrow();
    expect(() => new ScanProbePool(9, () => new MockWorker())).toThrow();
    const pool = new ScanProbePool(2, () => new MockWorker());
    expect(pool.size).toBe(2);
    pool.close();
  });

  it('probes through free children and reports facts', async () => {
    const workers: MockWorker[] = [];
    const pool = new ScanProbePool(2, () => {
      const worker = new MockWorker();
      workers.push(worker);
      return worker;
    });
    const file = new File(['audio'], 'one.mp3');
    const pending = pool.inspect(file, true);
    expect(pool.pending).toBe(1);
    expect(workers[0]!.posted).toEqual([{ type: 'init' }, { type: 'probe', file, verifyUnknown: true, request: expect.any(String) }]);
    const request = (workers[0]!.posted[1] as { request: string }).request;
    workers[0]!.emit({
      type: 'probe-complete',
      request,
      probe: { kind: 'audio', facts: { provider: { id: 'org.xiph.opus' }, rate: 48_000, total: 1, comments: [] } }
    });
    await expect(pending).resolves.toMatchObject({
      kind: 'audio',
      facts: { provider: { id: 'org.xiph.opus' } }
    });
    expect(pool.pending).toBe(0);

    const image = pool.inspect(new File(['art'], 'cover.png'), false);
    const imageRequest = (workers[0]!.posted[2] as { request: string }).request;
    workers[0]!.emit({ type: 'probe-complete', request: imageRequest, probe: { kind: 'image', facts: { mime: 'image/png' } } });
    await expect(image).resolves.toMatchObject({ kind: 'image' });
    pool.close();
  });

  it('rejects fact-less completions instead of resolving undefined', async () => {
    const workers: MockWorker[] = [];
    const pool = new ScanProbePool(1, () => {
      const worker = new MockWorker();
      workers.push(worker);
      return worker;
    });
    // The legacy facts-shaped reply carries no probe payload.
    const legacy = pool.inspect(new File(['a'], 'a.mp3'), false);
    const legacyRequest = (workers[0]!.posted[1] as { request: string }).request;
    workers[0]!.emit({
      type: 'probe-complete',
      request: legacyRequest,
      facts: { kind: 'audio', facts: { provider: { id: 'x' } } }
    });
    await expect(legacy).rejects.toThrow('no facts');
    // A missing payload and a wrong-kind payload fail the same way.
    const missing = pool.inspect(new File(['b'], 'b.mp3'), false);
    const missingRequest = (workers[0]!.posted[2] as { request: string }).request;
    workers[0]!.emit({ type: 'probe-complete', request: missingRequest });
    await expect(missing).rejects.toThrow('no facts');
    const wrongKind = pool.inspect(new File(['c'], 'c.mp3'), false);
    const wrongRequest = (workers[0]!.posted[3] as { request: string }).request;
    workers[0]!.emit({ type: 'probe-complete', request: wrongRequest, probe: { kind: 'video' } });
    await expect(wrongKind).rejects.toThrow('no facts');
    expect(pool.pending).toBe(0);
    pool.close();
  });

  it('queues callers over a single child and surfaces failures', async () => {
    const workers: MockWorker[] = [];
    const pool = new ScanProbePool(1, () => {
      const worker = new MockWorker();
      workers.push(worker);
      return worker;
    });
    const first = pool.inspect(new File(['a'], 'a.mp3'), false);
    const second = pool.inspect(new File(['b'], 'b.mp3'), false);
    expect(pool.pending).toBe(2);
    const firstRequest = (workers[0]!.posted[1] as { request: string }).request;
    workers[0]!.emit({ type: 'failed', request: firstRequest, kind: 'unsupported', detail: 'nope' });
    await expect(first).rejects.toThrow('nope');
    // The queued caller flows onto the freed child.
    expect(workers[0]!.posted).toHaveLength(3);
    const secondRequest = (workers[0]!.posted[2] as { request: string }).request;
    workers[0]!.emit({
      type: 'probe-complete',
      request: secondRequest,
      probe: { kind: 'audio', facts: { provider: { id: 'x' }, rate: 48_000, total: 1, comments: [] } }
    });
    await expect(second).resolves.toMatchObject({ kind: 'audio', facts: { provider: { id: 'x' } } });
    pool.close();
    expect(workers[0]!.terminated).toEqual(['terminated']);
  });

  it('rejects queued and pending callers on close', async () => {
    const workers: MockWorker[] = [];
    const pool = new ScanProbePool(1, () => {
      const worker = new MockWorker();
      workers.push(worker);
      return worker;
    });
    const pending = pool.inspect(new File(['a'], 'a.mp3'), false);
    const queued = pool.inspect(new File(['b'], 'b.mp3'), false);
    pool.close();
    await expect(pending).rejects.toMatchObject({ kind: 'cancelled' });
    await expect(queued).rejects.toMatchObject({ kind: 'cancelled' });
    await expect(pool.inspect(new File(['c'], 'c.mp3'), false)).rejects.toThrow('Probe pool is closed');
  });
});
