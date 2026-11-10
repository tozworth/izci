import { describe, expect, it, vi, afterEach } from 'vitest';
import { readable, writable } from 'svelte/store';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from '$lib/services/libzci/flagged-binding';
import { coreQueueSettingsForInput } from '$lib/services/libzci/queue-commands';
import {
  readLegacySettingsSnapshot,
  startLegacySettingsSync,
  type LegacySettingsSources
} from './legacy-settings-sync';

function sources(overrides: Partial<{
  shuffle: boolean;
  repeatMode: 'off' | 'all' | 'one';
  restart: boolean;
  replayGainMode: 'off' | 'track' | 'album';
  replayGainPreampDb: number;
  volume: number;
  threshold: number;
}> = {}) {
  return {
    shuffle: writable(overrides.shuffle ?? false),
    repeatMode: writable(overrides.repeatMode ?? 'off'),
    playback: writable({
      restartCurrentTrackOnPrevious: overrides.restart ?? true,
      replayGainMode: overrides.replayGainMode ?? 'track',
      replayGainPreampDb: overrides.replayGainPreampDb ?? 0
    }),
    volume: writable(overrides.volume ?? 0.8),
    playCountThresholdSeconds: writable(overrides.threshold ?? 15)
  } satisfies LegacySettingsSources;
}

function publishFake(coreMute: boolean, posted: unknown[]): void {
  const client = {
    queue: vi.fn(async (command: unknown) => {
      posted.push(command);
      return { revision: posted.length };
    })
  };
  const settings = coreQueueSettingsForInput({
    shuffle: false,
    repeatMode: 'off',
    previousRestartSeconds: 3,
    volume: 0.8,
    mute: coreMute,
    replayGainMode: 'track',
    replayGainPreampDb: 0,
    playCountEnabled: true,
    playCountThresholdSeconds: 15
  });
  const store = {
    client,
    observation: readable({
      queue: {
        revision: 1,
        catalogRevision: 1,
        rows: [],
        currentId: null,
        upNext: [],
        positionSeconds: 0,
        settings
      },
      catalog: null,
      access: 'granted',
      scan: { state: 'idle' as const, root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
    })
  };
  setFlaggedBinding({ store, close: () => undefined } as unknown as FlaggedBinding);
}

describe('legacy settings sync bridge', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('reads the legacy editor values into a Svelte snapshot', () => {
    const snapshot = readLegacySettingsSnapshot(
      sources({ shuffle: true, repeatMode: 'all', volume: 0.5 })
    );
    expect(snapshot.queuePlaybackOptions).toEqual({ shuffle: true, repeatMode: 'all' });
    expect(snapshot.restartCurrentTrackOnPrevious).toBe(true);
    expect(snapshot.volume).toBe(0.5);
    expect(snapshot.replayGainMode).toBe('track');
    expect(snapshot.playCountThresholdSeconds).toBe(15);
  });

  it('no-ops while the flag is off', async () => {
    const fake = sources();
    const stop = startLegacySettingsSync(fake);
    fake.shuffle.set(true);
    fake.volume.set(0.5);
    await new Promise((resolve) => setTimeout(resolve, 20));
    stop();
  });

  it('never posts on subscribe: convergence waits for a real edit', async () => {
    const posted: unknown[] = [];
    publishFake(false, posted);
    const fake = sources();
    const stop = startLegacySettingsSync(fake);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(posted).toHaveLength(0);
    stop();
  });

  it('posts legacy edits through the settings channel when live', async () => {
    const posted: unknown[] = [];
    publishFake(false, posted);
    const fake = sources();
    const stop = startLegacySettingsSync(fake);
    fake.shuffle.set(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ kind: 'settings', settings: { shuffle: true } });
    // Same value again stays deduped.
    fake.shuffle.set(true);
    fake.volume.set(0.8);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(posted).toHaveLength(1);
    fake.volume.set(0.4);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(posted).toHaveLength(2);
    expect(posted[1]).toMatchObject({ kind: 'settings', settings: { volume: 0.4, shuffle: true } });
    stop();
    fake.shuffle.set(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(posted).toHaveLength(2);
  });

  it('carries the live core mute instead of resetting it', async () => {
    const posted: unknown[] = [];
    publishFake(true, posted);
    const fake = sources();
    const stop = startLegacySettingsSync(fake);
    fake.volume.set(0.4);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ settings: { mute: true, volume: 0.4 } });
    stop();
  });

  it('skips invalid snapshots without throwing', async () => {
    const posted: unknown[] = [];
    publishFake(false, posted);
    const fake = sources();
    const stop = startLegacySettingsSync(fake);
    fake.volume.set(Number.NaN);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(posted).toHaveLength(0);
    stop();
  });
});
