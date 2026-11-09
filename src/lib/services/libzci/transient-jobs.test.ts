import { describe, expect, it } from 'vitest';
import { TRANSIENT_JOB_MAX, TransientJobBudget } from './transient-jobs';

describe('transient job budget', () => {
  it('pins the 4-concurrent crude budget', () => {
    expect(TRANSIENT_JOB_MAX).toBe(4);
  });

  it('claims and releases job slots', () => {
    const budget = new TransientJobBudget();
    const tokens = [budget.claim(), budget.claim(), budget.claim(), budget.claim()];
    expect(budget.size).toBe(4);
    expect(() => budget.claim()).toThrow('budget exhausted');
    budget.finish(tokens[0]!);
    expect(budget.size).toBe(3);
    expect(() => budget.finish(tokens[0]!)).toThrow('Unknown');
    expect(() => budget.finish('missing')).toThrow('Unknown');
  });

  it('cancels by token, scope, and all', () => {
    const budget = new TransientJobBudget();
    const first = budget.claim('viewer');
    const second = budget.claim('viewer');
    const third = budget.claim('backdrop');
    expect(budget.isCancelled(first)).toBe(false);
    budget.cancel(first);
    expect(budget.isCancelled(first)).toBe(true);
    // Cancelled slots stay claimed until finish.
    expect(budget.size).toBe(3);
    expect(budget.cancelScope('viewer')).toEqual(expect.arrayContaining([first, second]));
    expect(budget.isCancelled(second)).toBe(true);
    expect(budget.isCancelled(third)).toBe(false);
    expect(budget.cancelScope()).toHaveLength(3);
    expect(budget.isCancelled(third)).toBe(true);
    // Unknown tokens read as cancelled (fail-closed for stale workers).
    expect(budget.isCancelled('missing')).toBe(true);
    expect(() => budget.claim('x'.repeat(129))).toThrow();
  });
});
