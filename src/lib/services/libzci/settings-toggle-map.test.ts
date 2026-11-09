import { describe, expect, it } from 'vitest';
import { planSettingsToggle } from './settings-toggle-map';

describe('settings-toggle intent dispatcher', () => {
  it('flips shuffle both ways', () => {
    expect(planSettingsToggle({ action: 'toggleShuffle', shuffle: false })).toEqual({
      setting: 'shuffle',
      value: true
    });
    expect(planSettingsToggle({ action: 'toggleShuffle', shuffle: true })).toEqual({
      setting: 'shuffle',
      value: false
    });
  });

  it('cycles repeat off/all/one back to off', () => {
    expect(planSettingsToggle({ action: 'cycleRepeat', repeatMode: 'off' })).toEqual({
      setting: 'repeatMode',
      value: 'all'
    });
    expect(planSettingsToggle({ action: 'cycleRepeat', repeatMode: 'all' })).toEqual({
      setting: 'repeatMode',
      value: 'one'
    });
    expect(planSettingsToggle({ action: 'cycleRepeat', repeatMode: 'one' })).toEqual({
      setting: 'repeatMode',
      value: 'off'
    });
  });

  it('flips restart-on-Previous both ways', () => {
    expect(planSettingsToggle({ action: 'toggleRestartOnPrevious', enabled: true })).toEqual({
      setting: 'restartOnPrevious',
      value: false
    });
    expect(planSettingsToggle({ action: 'toggleRestartOnPrevious', enabled: false })).toEqual({
      setting: 'restartOnPrevious',
      value: true
    });
  });

  it('rejects non-boolean flags and unknown repeat modes', () => {
    expect(() => planSettingsToggle({ action: 'toggleShuffle', shuffle: 1 as never })).toThrow('shuffle');
    expect(() => planSettingsToggle({ action: 'toggleRestartOnPrevious', enabled: 'yes' as never })).toThrow(
      'restartOnPrevious'
    );
    expect(() => planSettingsToggle({ action: 'cycleRepeat', repeatMode: 'once' as never })).toThrow('repeatMode');
  });

  it('rejects unknown intents', () => {
    expect(() => planSettingsToggle({ action: 'resetAll' } as never)).toThrow('settings-toggle intent');
  });
});
