import { describe, expect, it, vi } from 'vitest';
import { executeForwardedRequest } from './forwarded-execution';

describe('forwarded request execution', () => {
  it('forwards validated messages and wraps worker results', async () => {
    const forward = vi.fn(async () => ({ duplicate: false, revision: 7 }));
    await expect(
      executeForwardedRequest({ forward }, 'profile:queue', [
        { command: { kind: 'clear_up_next' }, request: 'req-1/queue' }
      ])
    ).resolves.toEqual({ value: { duplicate: false, revision: 7 } });
    expect(forward).toHaveBeenCalledWith({
      type: 'queue',
      command: { kind: 'clear_up_next' },
      request: 'req-1/queue'
    });
  });

  it('wraps validation and worker failures as election errors', async () => {
    const forward = vi.fn(async () => {
      throw new Error('worker unavailable');
    });
    await expect(
      executeForwardedRequest({ forward }, 'profile:queue', [
        { command: { kind: 'clear_up_next' }, request: 'req-1/queue' }
      ])
    ).resolves.toMatchObject({ error: 'worker unavailable' });
    await expect(
      executeForwardedRequest({ forward }, 'profile:queue', [{ request: 'req-1/queue' }])
    ).resolves.toMatchObject({ error: expect.any(String) });
    await expect(executeForwardedRequest({ forward }, 'profile:bogus', [{}])).resolves.toMatchObject({
      error: expect.any(String)
    });
    expect(forward).toHaveBeenCalledTimes(1);
  });
});
