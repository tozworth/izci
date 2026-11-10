import { describe, expect, it } from 'vitest';
import { withTimeout } from './async';

describe('withTimeout', () => {
  it('resolves fast promises and clears the timer', async () => {
    await expect(withTimeout(Promise.resolve('done'), 500, 'quick')).resolves.toBe('done');
  });

  it('rejects fast failures without waiting', async () => {
    await expect(withTimeout(Promise.reject(new Error('broken')), 500, 'quick')).rejects.toThrow(
      'broken'
    );
  });

  it('rejects hung promises after the budget', async () => {
    await expect(withTimeout(new Promise(() => undefined), 20, 'hung')).rejects.toThrow(
      'hung timed out after 20ms'
    );
  });

  it('absorbs late settlement after a timeout without unhandled rejections', async () => {
    let settle: (value: string) => void = () => undefined;
    const pending = new Promise<string>((resolve) => {
      settle = resolve;
    });
    const raced = withTimeout(pending, 10, 'late');
    await expect(raced).rejects.toThrow('late timed out after 10ms');
    settle('eventually');
    await expect(pending).resolves.toBe('eventually');
  });

  it('absorbs late failures after a timeout without unhandled rejections', async () => {
    let fail: (error: Error) => void = () => undefined;
    const pending = new Promise<string>((_resolve, reject) => {
      fail = reject;
    });
    const raced = withTimeout(pending, 10, 'late-fail');
    await expect(raced).rejects.toThrow('late-fail timed out after 10ms');
    fail(new Error('too late'));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
});
