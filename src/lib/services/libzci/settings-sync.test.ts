import { describe, expect, it } from 'vitest';
import { coreQueueSettingsForInput, type CoreQueueSettings } from './queue-commands';
import { SettingsSync } from './settings-sync';

function settings(overrides: Partial<CoreQueueSettings> = {}): CoreQueueSettings {
  return coreQueueSettingsForInput({
    shuffle: false,
    repeatMode: 'off',
    previousRestartSeconds: 3,
    volume: 0.8,
    mute: false,
    replayGainMode: 'track',
    replayGainPreampDb: 0,
    playCountEnabled: true,
    playCountThresholdSeconds: 15,
    ...overrides
  });
}

describe('settings change detector', () => {
  it('sends the first plan', () => {
    const sync = new SettingsSync();
    const command = sync.planSettings(settings());
    expect(command?.kind).toBe('settings');
  });

  it('suppresses identical rows', () => {
    const sync = new SettingsSync();
    expect(sync.planSettings(settings())).not.toBeNull();
    expect(sync.planSettings(settings())).toBeNull();
    expect(sync.planSettings(structuredClone(settings()))).toBeNull();
  });

  it('sends on any row change', () => {
    const sync = new SettingsSync();
    expect(sync.planSettings(settings())).not.toBeNull();
    expect(sync.planSettings(settings({ volume: 0.5 }))).toEqual({
      kind: 'settings',
      settings: settings({ volume: 0.5 })
    });
    expect(sync.planSettings(settings({ volume: 0.5 }))).toBeNull();
    expect(sync.planSettings(settings({ shuffle: true }))).not.toBeNull();
  });

  it('rejects invalid rows without poisoning last-sent state', () => {
    const sync = new SettingsSync();
    expect(sync.planSettings(settings())).not.toBeNull();
    expect(() => sync.planSettings(settings({ volume: 2 }))).toThrow('volume');
    // The rejected row never became last-sent: the identical valid row still sends.
    expect(sync.planSettings(settings({ volume: 0.5 }))).not.toBeNull();
  });

  it('resets to send again', () => {
    const sync = new SettingsSync();
    expect(sync.planSettings(settings())).not.toBeNull();
    expect(sync.planSettings(settings())).toBeNull();
    sync.reset();
    expect(sync.planSettings(settings())).not.toBeNull();
  });
});
