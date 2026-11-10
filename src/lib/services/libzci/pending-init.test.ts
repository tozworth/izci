import { describe, expect, it } from 'vitest';
import { PENDING_INIT_DEFAULT_BUDGET, PendingInitQueue } from './pending-init';

describe('pending init queue', () => {
  it('starts empty with the owner-request budget', () => {
    const queue = new PendingInitQueue();
    expect(queue.budget).toBe(PENDING_INIT_DEFAULT_BUDGET);
    expect(queue.size).toBe(0);
    expect(queue.drain()).toEqual([]);
    expect(queue.clear()).toEqual([]);
    expect(() => new PendingInitQueue(0)).toThrow('budget');
    expect(() => new PendingInitQueue(-3)).toThrow('budget');
  });

  it('buffers within budget and drains FIFO', () => {
    const queue = new PendingInitQueue(2);
    expect(queue.offer({ type: 'roots', request: 'a' })).toBe(true);
    expect(queue.offer({ type: 'restore', request: 'b' })).toBe(true);
    expect(queue.size).toBe(2);
    expect(queue.drain()).toEqual([
      { type: 'roots', request: 'a' },
      { type: 'restore', request: 'b' }
    ]);
    expect(queue.size).toBe(0);
    expect(queue.drain()).toEqual([]);
  });

  it('refuses past budget so unready workers stay bounded', () => {
    const queue = new PendingInitQueue(1);
    expect(queue.offer({ type: 'roots', request: 'a' })).toBe(true);
    expect(queue.offer({ type: 'restore', request: 'b' })).toBe(false);
    expect(queue.size).toBe(1);
  });

  it('clears the dropped batch for fail-all paths', () => {
    const queue = new PendingInitQueue();
    queue.offer({ type: 'roots', request: 'a' });
    expect(queue.clear()).toEqual([{ type: 'roots', request: 'a' }]);
    expect(queue.size).toBe(0);
  });
});
