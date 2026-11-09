import { describe, expect, it } from 'vitest';
import { planOutputLevelCommand } from './output-level-map';

describe('output-level intent dispatcher', () => {
  it('maps setVolume across the linear domain', () => {
    expect(planOutputLevelCommand({ action: 'setVolume', volume: 0 })).toEqual({ kind: 'volume', volume: 0 });
    expect(planOutputLevelCommand({ action: 'setVolume', volume: 0.7 })).toEqual({ kind: 'volume', volume: 0.7 });
    expect(planOutputLevelCommand({ action: 'setVolume', volume: 1 })).toEqual({ kind: 'volume', volume: 1 });
  });

  it('maps setMute explicitly', () => {
    expect(planOutputLevelCommand({ action: 'setMute', mute: true })).toEqual({ kind: 'mute', mute: true });
    expect(planOutputLevelCommand({ action: 'setMute', mute: false })).toEqual({ kind: 'mute', mute: false });
  });

  it('maps toggleMute with flipped polarity', () => {
    expect(planOutputLevelCommand({ action: 'toggleMute', muted: false })).toEqual({ kind: 'mute', mute: true });
    expect(planOutputLevelCommand({ action: 'toggleMute', muted: true })).toEqual({ kind: 'mute', mute: false });
  });

  it('rejects out-of-domain levels', () => {
    expect(() => planOutputLevelCommand({ action: 'setVolume', volume: -0.1 })).toThrow('volume');
    expect(() => planOutputLevelCommand({ action: 'setVolume', volume: 1.1 })).toThrow('volume');
    expect(() => planOutputLevelCommand({ action: 'setVolume', volume: Number.NaN })).toThrow('volume');
    expect(() => planOutputLevelCommand({ action: 'setMute', mute: 'yes' as never })).toThrow('mute');
    expect(() => planOutputLevelCommand({ action: 'toggleMute', muted: 0 as never })).toThrow('muted');
  });

  it('rejects unknown intents', () => {
    expect(() => planOutputLevelCommand({ action: 'fade' } as never)).toThrow('output-level intent');
  });
});
