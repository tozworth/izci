import { describe, expect, it } from 'vitest';
import { planNavigationCommand } from './queue-navigation-map';

describe('manual navigation intent map', () => {
  it('maps start to a play command', () => {
    expect(planNavigationCommand({ action: 'start', occurrence: 4 })).toEqual({ kind: 'play', id: 4 });
  });

  it('maps manual next to a non-ended advance', () => {
    expect(planNavigationCommand({ action: 'next' })).toEqual({ kind: 'next', ended: false });
  });

  it('maps manual previous with the current position for core restart/step', () => {
    expect(planNavigationCommand({ action: 'previous', positionSeconds: 12.5 })).toEqual({
      kind: 'previous',
      position_seconds: 12.5
    });
    expect(planNavigationCommand({ action: 'previous', positionSeconds: 0 })).toEqual({
      kind: 'previous',
      position_seconds: 0
    });
  });

  it('rejects invalid occurrences and positions', () => {
    expect(() => planNavigationCommand({ action: 'start', occurrence: 0 })).toThrow('occurrence');
    expect(() => planNavigationCommand({ action: 'start', occurrence: -2 })).toThrow('occurrence');
    expect(() => planNavigationCommand({ action: 'previous', positionSeconds: -1 })).toThrow('position_seconds');
    expect(() => planNavigationCommand({ action: 'previous', positionSeconds: Number.NaN })).toThrow('position_seconds');
    expect(() => planNavigationCommand({ action: 'previous', positionSeconds: 1_000_000_001 })).toThrow('position_seconds');
  });

  it('rejects unknown intents', () => {
    expect(() => planNavigationCommand({ action: 'shuffle' } as never)).toThrow('navigation intent');
  });
});
