import { describe, expect, it } from 'vitest';
import { LYRICS_POOL_SIZE, LyricsJobPool } from './lyrics-job';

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

describe('lyrics job pool', () => {
  it('pins the 4-concurrent crude budget', () => {
    expect(LYRICS_POOL_SIZE).toBe(4);
    expect(() => new LyricsJobPool(0, () => new MockWorker())).toThrow();
    expect(() => new LyricsJobPool(5, () => new MockWorker())).toThrow();
    const pool = new LyricsJobPool(2, () => new MockWorker());
    expect(pool.size).toBe(2);
    pool.close();
  });

  it('reads lyric documents through free children', async () => {
    const workers: MockWorker[] = [];
    const pool = new LyricsJobPool(2, () => {
      const worker = new MockWorker();
      workers.push(worker);
      return worker;
    });
    const file = new File(['audio'], 'one.mp3');
    const pending = pool.inspect(file);
    expect(pool.pending).toBe(1);
    const request = (workers[0]!.posted[0] as { request: string }).request;
    workers[0]!.emit({ type: 'lyrics-complete', request, document: { raw: 'x', plain: 'x', lines: [], offset_ms: 0 } });
    await expect(pending).resolves.toMatchObject({ plain: 'x' });
    expect(pool.pending).toBe(0);

    const missing = pool.inspect(new File(['y'], 'two.mp3'));
    const missingRequest = (workers[0]!.posted[1] as { request: string }).request;
    workers[0]!.emit({ type: 'lyrics-complete', request: missingRequest, document: null });
    await expect(missing).resolves.toBeNull();
    pool.close();
  });

  it('rejects the fifth concurrent job and surfaces failures', async () => {
    const workers: MockWorker[] = [];
    const pool = new LyricsJobPool(4, () => {
      const worker = new MockWorker();
      workers.push(worker);
      return worker;
    });
    const pendings = [0, 1, 2, 3].map((index) => pool.inspect(new File([String(index)], `${index}.mp3`)));
    await expect(pool.inspect(new File(['x'], 'x.mp3'))).rejects.toThrow('budget exhausted');
    const firstRequest = (workers[0]!.posted[0] as { request: string }).request;
    workers[0]!.emit({ type: 'failed', request: firstRequest, kind: 'corrupt', detail: 'bad tags' });
    for (let index = 1; index < 4; index += 1) {
      const request = (workers[index]!.posted[0] as { request: string }).request;
      workers[index]!.emit({ type: 'lyrics-complete', request, document: null });
    }
    const settled = await Promise.allSettled(pendings);
    expect(settled[0]!.status).toBe('rejected');
    expect((settled[0] as PromiseRejectedResult).reason).toMatchObject({ kind: 'corrupt' });
    pool.close();
    expect(workers.every((worker) => worker.terminated)).toBe(true);
  });

  it('rejects pending callers on close', async () => {
    const workers: MockWorker[] = [];
    const pool = new LyricsJobPool(1, () => {
      const worker = new MockWorker();
      workers.push(worker);
      return worker;
    });
    const pending = pool.inspect(new File(['a'], 'a.mp3'));
    pool.close();
    await expect(pending).rejects.toMatchObject({ kind: 'cancelled' });
    await expect(pool.inspect(new File(['b'], 'b.mp3'))).rejects.toThrow('Lyrics pool is closed');
  });
});
