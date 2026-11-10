import { describe, expect, it } from 'vitest';
import { coreSettingsToSvelte, svelteSettingsToCore } from './settings-mapping';
import { coreQueueSettingsForInput } from './queue-commands';

describe('Svelte to core settings mapping', () => {
  it('maps queue/volume/replay/play-count snapshots to the core row', () => {
    const settings = svelteSettingsToCore({
      queuePlaybackOptions: { shuffle: true, repeatMode: 'all' },
      restartCurrentTrackOnPrevious: true,
      volume: 0.8,
      mute: false,
      replayGainMode: 'track',
      replayGainPreampDb: 0,
      playCountThresholdSeconds: 15
    });
    expect(settings).toEqual({
      shuffle: true,
      repeat: 'all',
      previous_restart_seconds: 3,
      volume: 0.8,
      mute: false,
      replay_gain: {
        mode: 'track',
        fallback: true,
        preamp_db: 0,
        missing_gain_db: 0,
        r128_target_lufs: -18,
        prevent_clipping: true
      },
      play_counts: { enabled: true, threshold_seconds: 15 }
    });
  });

  it('maps disabled Previous-restart to an effectively-never threshold', () => {
    const settings = svelteSettingsToCore({
      queuePlaybackOptions: { shuffle: false, repeatMode: 'off' },
      restartCurrentTrackOnPrevious: false,
      volume: 0.5,
      mute: true,
      replayGainMode: 'off',
      replayGainPreampDb: -3,
      playCountThresholdSeconds: 30
    });
    expect(settings.previous_restart_seconds).toBe(600);
    expect(settings.mute).toBe(true);
  });

  it('rejects out-of-range volume and thresholds through core validation', () => {
    expect(() =>
      svelteSettingsToCore({
        queuePlaybackOptions: { shuffle: false, repeatMode: 'off' },
        restartCurrentTrackOnPrevious: true,
        volume: 2,
        replayGainMode: 'off',
        replayGainPreampDb: 0,
        playCountThresholdSeconds: 15
      })
    ).toThrow();
    expect(() =>
      svelteSettingsToCore({
        queuePlaybackOptions: { shuffle: false, repeatMode: 'off' },
        restartCurrentTrackOnPrevious: true,
        volume: 0.5,
        replayGainMode: 'off',
        replayGainPreampDb: 0,
        playCountThresholdSeconds: 0
      })
    ).toThrow();
  });
});

describe('core to Svelte settings mapping', () => {
  it('round-trips the live row without losing volume/mute/policy', () => {
    const core = coreQueueSettingsForInput({
      shuffle: true,
      repeatMode: 'one',
      previousRestartSeconds: 3,
      volume: 0.65,
      mute: true,
      replayGainMode: 'album',
      replayGainPreampDb: -2.5,
      playCountEnabled: true,
      playCountThresholdSeconds: 45
    });
    expect(coreSettingsToSvelte(core)).toEqual({
      queuePlaybackOptions: { shuffle: true, repeatMode: 'one' },
      restartCurrentTrackOnPrevious: true,
      volume: 0.65,
      mute: true,
      replayGainMode: 'album',
      replayGainPreampDb: -2.5,
      playCountThresholdSeconds: 45
    });
  });

  it('maps the disabled restart sentinel and unknown modes safely', () => {
    const disabled = coreQueueSettingsForInput({
      shuffle: false,
      repeatMode: 'off',
      previousRestartSeconds: 600,
      volume: 1,
      mute: false,
      replayGainMode: 'off',
      replayGainPreampDb: 0,
      playCountEnabled: true,
      playCountThresholdSeconds: 15
    });
    const snapshot = coreSettingsToSvelte(disabled);
    expect(snapshot.restartCurrentTrackOnPrevious).toBe(false);
    expect(snapshot.queuePlaybackOptions.repeatMode).toBe('off');
    expect(coreSettingsToSvelte({ ...disabled, repeat: 'bogus' as never }).queuePlaybackOptions.repeatMode).toBe(
      'off'
    );
  });
});
