import { describe, expect, it } from 'vitest';
import { electionRevisionForCoreRequest, ForwardedSender } from './forwarded-sending';

describe('forwarded sending path', () => {
  it('derives election revisions from core request ids', () => {
    expect(electionRevisionForCoreRequest('9/abc/queue', 0)).toBe(0);
    expect(electionRevisionForCoreRequest('9:abc/queue', 0)).toBe(9);
    expect(electionRevisionForCoreRequest('oops:abc/queue', 3)).toBe(3);
    expect(() => electionRevisionForCoreRequest('', 0)).toThrow();
    expect(() => electionRevisionForCoreRequest('9/q', -1)).toThrow();
  });

  it('sends validated messages and resolves election outcomes', async () => {
    const posted: Array<{ action: string; args: unknown[]; revision: number; id: string }> = [];
    const sender = new ForwardedSender(
      {
        request: (action, args, revision, id) => void posted.push({ action, args, revision, id })
      },
      () => 'e-1'
    );
    const pending = sender.forward(
      { type: 'queue', command: { kind: 'clear_up_next' }, request: '9/q' },
      9
    );
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ action: 'profile:queue', revision: 9, id: 'e-1' });
    expect(sender.size).toBe(1);
    expect(sender.handleResult('e-1', { value: { revision: 9 } })).toBe(true);
    await expect(pending).resolves.toEqual({ value: { revision: 9 } });
    expect(sender.size).toBe(0);
    // Duplicates stay harmless.
    expect(sender.handleResult('e-1', { value: 1 })).toBe(false);
  });

  it('fails fast without orphans and rejects teardown cleanly', async () => {
    const sender = new ForwardedSender({
      request: () => {
        throw new Error('channel closed');
      }
    });
    await expect(
      sender.forward({ type: 'queue', command: { kind: 'clear_up_next' }, request: '9/q' }, 9)
    ).rejects.toThrow('channel closed');
    expect(sender.size).toBe(0);

    const pendingSender = new ForwardedSender({
      request: () => undefined
    });
    const pending = pendingSender.forward(
      { type: 'restore', request: '9/r' },
      9
    );
    pendingSender.close('binding closed');
    await expect(pending).rejects.toThrow('binding closed');
    expect(() => pendingSender.forward({ type: 'restore', request: 'x' }, -1)).toThrow();
    expect(() => sender.forward({ type: 'attach' } as never, 0)).toThrow('forwarded owner type');
  });
});
