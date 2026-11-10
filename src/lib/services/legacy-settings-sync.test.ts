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

/** Short debounce so the suite stays fast; production uses 200 ms. */
const PUSH_DELAY_MS = 5;
const SETTLE_MS = 30;

function sources(overrides: Partial<{
  shuffle: boolean;
  repeatMode: 'off' | 'all' | 'one';
  restart: boolean;
  replayGainMode: 'off' | 'track' | 'album';
  replayGainPreampDb: number;
  volume: number;
  muted: boolean;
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
    transport: writable({ volume: overrides.volume ?? 0.8, muted: overrides.muted ?? false }),
    playCountThresholdSeconds: writable(overrides.threshold ?? 15)
  } satisfies LegacySettingsSources;
}

function publishFake(posted: unknown[]): void {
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
    mute: false,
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

async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

describe('legacy settings sync bridge', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('reads the legacy editor values into a Svelte snapshot', () => {
    const snapshot = readLegacySettingsSnapshot(
      sources({ shuffle: true, repeatMode: 'all', volume: 0.5, muted: true })
    );
    expect(snapshot.queuePlaybackOptions).toEqual({ shuffle: true, repeatMode: 'all' });
    expect(snapshot.restartCurrentTrackOnPrevious).toBe(true);
    expect(snapshot.volume).toBe(0.5);
    expect(snapshot.mute).toBe(true);
    expect(snapshot.replayGainMode).toBe('track');
    expect(snapshot.playCountThresholdSeconds).toBe(15);
  });

  it('no-ops while the flag is off', async () => {
    const fake = sources();
    const stop = startLegacySettingsSync(fake, undefined, PUSH_DELAY_MS);
    fake.shuffle.set(true);
    fake.transport.set({ volume: 0.4, muted: true });
    await settle();
    stop();
  });

  it('never posts on subscribe: convergence waits for a real edit', async () => {
    const posted: unknown[] = [];
    publishFake(posted);
    const fake = sources();
    const stop = startLegacySettingsSync(fake, undefined, PUSH_DELAY_MS);
    await settle();
    expect(posted).toHaveLength(0);
    stop();
  });

  it('posts legacy edits through the settings channel', async () => {
    const posted: unknown[] = [];
    publishFake(posted);
    const fake = sources();
    const stop = startLegacySettingsSync(fake, undefined, PUSH_DELAY_MS);
    fake.shuffle.set(true);
    await settle();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ kind: 'settings', settings: { shuffle: true } });
    // Same value again stays deduped.
    fake.shuffle.set(true);
    fake.transport.set({ volume: 0.8, muted: false });
    await settle();
    expect(posted).toHaveLength(1);
    fake.transport.set({ volume: 0.4, muted: true });
    await settle();
    expect(posted).toHaveLength(2);
    expect(posted[1]).toMatchObject({
      kind: 'settings',
      settings: { volume: 0.4, mute: true, shuffle: true }
    });
    stop();
    fake.shuffle.set(false);
    await settle();
    expect(posted).toHaveLength(2);
  });

  it('coalesces rapid edits into one trailing post', async () => {
    const posted: unknown[] = [];
    publishFake(posted);
    const fake = sources();
    const stop = startLegacySettingsSync(fake, undefined, PUSH_DELAY_MS);
    fake.transport.set({ volume: 0.7, muted: false });
    fake.transport.set({ volume: 0.6, muted: false });
    fake.transport.set({ volume: 0.5, muted: false });
    await settle();
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ settings: { volume: 0.5 } });
    stop();
  });

  it('drops a pending push on stop', async () => {
    const posted: unknown[] = [];
    publishFake(posted);
    const fake = sources();
    const stop = startLegacySettingsSync(fake, undefined, 100);
    fake.shuffle.set(true);
    stop();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(posted).toHaveLength(0);
  });

  it('skips invalid snapshots without throwing', async () => {
    const posted: unknown[] = [];
    publishFake(posted);
    const fake = sources();
    const stop = startLegacySettingsSync(fake, undefined, PUSH_DELAY_MS);
    fake.transport.set({ volume: Number.NaN, muted: false });
    await settle();
    expect(posted).toHaveLength(0);
    stop();
  });
});
