import { describe, expect, it, vi, afterEach } from 'vitest';
import { readable } from 'svelte/store';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from './flagged-binding';
import {
  cycleFlaggedRepeat,
  setFlaggedMute,
  setFlaggedPlayCountThreshold,
  setFlaggedReplayGain,
  setFlaggedVolume,
  toggleFlaggedMute,
  toggleFlaggedRestart,
  toggleFlaggedShuffle
} from './flagged-settings';
import type { CoreProfileStore } from './profile-store';
import { idleScanObservation } from './scan-observation';
import { coreQueueSettingsForInput, type CoreQueueSettings } from './queue-commands';

const QUEUE_OUTCOME = { duplicate: false, appended: [], revision: 3, load: null, stop: false };

function coreSettings(overrides: Partial<CoreQueueSettings> = {}): CoreQueueSettings {
  const base = coreQueueSettingsForInput({
    shuffle: false,
    repeatMode: 'off',
    previousRestartSeconds: 3,
    volume: 0.8,
    mute: false,
    replayGainMode: 'track',
    replayGainPreampDb: 1.5,
    playCountEnabled: true,
    playCountThresholdSeconds: 30
  });
  return { ...base, ...overrides };
}

function publishFake(settings: CoreQueueSettings | null, posted: unknown[]): void {
  const client = {
    queue: vi.fn(async (command: unknown) => {
      posted.push(command);
      return { ...QUEUE_OUTCOME };
    }),
    catalog: vi.fn(async () => {
      throw new Error('settings post queue-channel only');
    })
  };
  const store = {
    client,
    observation: readable({
      queue:
        settings === null
          ? null
          : {
              revision: 7,
              catalogRevision: 4,
              rows: [],
              currentId: null,
              upNext: [],
              positionSeconds: 0,
              settings
            },
      catalog: null,
      access: 'granted',
      scan: idleScanObservation()
    })
  } as unknown as CoreProfileStore;
  setFlaggedBinding({ store, close: () => undefined } as unknown as FlaggedBinding);
}

describe('flagged settings + output actions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('rejects while the flag is off', async () => {
    await expect(setFlaggedVolume(0.5)).rejects.toThrow('?libzci-profile=1');
    await expect(setFlaggedMute(true)).rejects.toThrow('?libzci-profile=1');
    await expect(toggleFlaggedMute()).rejects.toThrow('?libzci-profile=1');
    await expect(toggleFlaggedShuffle()).rejects.toThrow('?libzci-profile=1');
    await expect(cycleFlaggedRepeat()).rejects.toThrow('?libzci-profile=1');
    await expect(toggleFlaggedRestart()).rejects.toThrow('?libzci-profile=1');
    await expect(setFlaggedReplayGain('album', 0)).rejects.toThrow('?libzci-profile=1');
    await expect(setFlaggedPlayCountThreshold(15)).rejects.toThrow('?libzci-profile=1');
  });

  it('rejects when no settings snapshot is published yet', async () => {
    const posted: unknown[] = [];
    publishFake(null, posted);
    await expect(setFlaggedVolume(0.5)).resolves.toMatchObject({ revision: 3 });
    // Volume/mute need no snapshot; toggles do.
    await expect(toggleFlaggedMute()).rejects.toThrow('not published yet');
    await expect(toggleFlaggedShuffle()).rejects.toThrow('not published yet');
    await expect(cycleFlaggedRepeat()).rejects.toThrow('not published yet');
    await expect(toggleFlaggedRestart()).rejects.toThrow('not published yet');
    await expect(setFlaggedReplayGain('album', 0)).rejects.toThrow('not published yet');
    await expect(setFlaggedPlayCountThreshold(15)).rejects.toThrow('not published yet');
    expect(posted).toHaveLength(1);
  });

  it('posts volume/mute through the output-level channel', async () => {
    const posted: unknown[] = [];
    publishFake(coreSettings(), posted);
    await setFlaggedVolume(0.5);
    await setFlaggedMute(true);
    await toggleFlaggedMute();
    expect(posted).toEqual([
      { kind: 'volume', volume: 0.5 },
      { kind: 'mute', mute: true },
      // Current mute is false, so the toggle mutes.
      { kind: 'mute', mute: true }
    ]);
    await expect(setFlaggedVolume(2)).rejects.toThrow('volume');
    expect(posted).toHaveLength(3);
  });

  it('flips shuffle/repeat/restart through the settings row without clobbering', async () => {
    const posted: unknown[] = [];
    publishFake(coreSettings(), posted);
    await toggleFlaggedShuffle();
    await cycleFlaggedRepeat();
    await toggleFlaggedRestart();
    expect(posted).toHaveLength(3);
    const [shuffle, repeat, restart] = posted as Array<{ kind: string; settings: CoreQueueSettings }>;
    expect(shuffle?.kind).toBe('settings');
    expect(shuffle?.settings.shuffle).toBe(true);
    expect(repeat?.settings.repeat).toBe('all');
    // 3 s means restart-enabled, so the toggle disables it to 600 s.
    expect(restart?.settings.previous_restart_seconds).toBe(600);
    for (const command of [shuffle, repeat, restart]) {
      expect(command?.settings.volume).toBe(0.8);
      expect(command?.settings.mute).toBe(false);
      expect(command?.settings.replay_gain.mode).toBe('track');
      expect(command?.settings.replay_gain.preamp_db).toBe(1.5);
      expect(command?.settings.play_counts.threshold_seconds).toBe(30);
    }
  });

  it('toggles from the live muted/shuffled state with opposite polarity', async () => {
    const posted: unknown[] = [];
    publishFake(
      coreSettings({ shuffle: true, repeat: 'all', previous_restart_seconds: 600, mute: true }),
      posted
    );
    await toggleFlaggedShuffle();
    await cycleFlaggedRepeat();
    await toggleFlaggedRestart();
    await toggleFlaggedMute();
    const [shuffle, repeat, restart, mute] = posted as Array<{
      kind: string;
      mute?: boolean;
      settings?: CoreQueueSettings;
    }>;
    expect(shuffle?.settings?.shuffle).toBe(false);
    expect(repeat?.settings?.repeat).toBe('one');
    expect(restart?.settings?.previous_restart_seconds).toBe(3);
    expect(mute).toEqual({ kind: 'mute', mute: false });
  });

  it('sets ReplayGain and play-count threshold on the full row without clobbering', async () => {
    const posted: unknown[] = [];
    publishFake(coreSettings(), posted);
    await setFlaggedReplayGain('album', -2);
    await setFlaggedPlayCountThreshold(45);
    expect(posted).toHaveLength(2);
    const [gain, counts] = posted as Array<{ kind: string; settings: CoreQueueSettings }>;
    expect(gain?.kind).toBe('settings');
    expect(gain?.settings.replay_gain.mode).toBe('album');
    expect(gain?.settings.replay_gain.preamp_db).toBe(-2);
    expect(counts?.settings.play_counts.threshold_seconds).toBe(45);
    for (const command of [gain, counts]) {
      expect(command?.settings.shuffle).toBe(false);
      expect(command?.settings.volume).toBe(0.8);
      expect(command?.settings.play_counts.enabled).toBe(true);
    }
    await expect(setFlaggedReplayGain('once' as never, 0)).rejects.toThrow('ReplayGain mode');
    await expect(setFlaggedReplayGain('track', 99)).rejects.toThrow('preamp');
    await expect(setFlaggedPlayCountThreshold(0)).rejects.toThrow('threshold');
    expect(posted).toHaveLength(2);
  });
});
