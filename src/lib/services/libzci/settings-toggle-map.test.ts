import { describe, expect, it } from 'vitest';
import { buildSettingsCommand, type CoreQueueCommand } from './queue-commands';
import type { CoreCatalogCommand } from './catalog-commands';
import type { CoreOwnerClient } from './owner-client';
import { applySettingsToggle, planSettingsToggle, postSettingsToggle } from './settings-toggle-map';
import { svelteSettingsToCore, type SvelteSettingsSnapshot } from './settings-mapping';

function snapshot(): SvelteSettingsSnapshot {
  return {
    queuePlaybackOptions: { shuffle: false, repeatMode: 'off' },
    restartCurrentTrackOnPrevious: true,
    volume: 0.8,
    mute: false,
    replayGainMode: 'track',
    replayGainPreampDb: 0,
    playCountThresholdSeconds: 30
  };
}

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

describe('settings-toggle snapshot applier', () => {
  it('folds each toggle into a copy, leaving other fields untouched', () => {
    const before = snapshot();
    const shuffled = applySettingsToggle(before, { setting: 'shuffle', value: true });
    expect(shuffled.queuePlaybackOptions.shuffle).toBe(true);
    expect(shuffled.queuePlaybackOptions.repeatMode).toBe('off');
    expect(shuffled.restartCurrentTrackOnPrevious).toBe(true);
    expect(shuffled.volume).toBe(0.8);
    expect(before.queuePlaybackOptions.shuffle).toBe(false);
    const repeated = applySettingsToggle(before, { setting: 'repeatMode', value: 'all' });
    expect(repeated.queuePlaybackOptions.repeatMode).toBe('all');
    expect(repeated.queuePlaybackOptions.shuffle).toBe(false);
    const restarted = applySettingsToggle(before, { setting: 'restartOnPrevious', value: false });
    expect(restarted.restartCurrentTrackOnPrevious).toBe(false);
    expect(restarted.queuePlaybackOptions).toEqual(before.queuePlaybackOptions);
  });

  it('chains toggle, row mapping, and command builders end to end', () => {
    const toggled = applySettingsToggle(snapshot(), planSettingsToggle({ action: 'cycleRepeat', repeatMode: 'off' }));
    const row = svelteSettingsToCore(toggled);
    expect(row.repeat).toBe('all');
    const command = buildSettingsCommand(row);
    expect(command).toEqual({ kind: 'settings', settings: row });
  });

  it('rejects unknown toggle results', () => {
    expect(() => applySettingsToggle(snapshot(), { setting: 'volume' } as never)).toThrow('toggle result');
  });
});

/** Stub owner client: records queue commands, refuses the catalog channel. */
function stubClient() {
  const posted: CoreQueueCommand[] = [];
  const client = {
    queue: (command: CoreQueueCommand) => {
      posted.push(command);
      return Promise.resolve({ revision: posted.length });
    },
    catalog: (_command: CoreCatalogCommand) => {
      throw new Error('settings post queue-channel only');
    }
  } as unknown as CoreOwnerClient;
  return { client, posted };
}

describe('settings-toggle posting step', () => {
  it('posts shuffle and repeat toggles as queue-channel settings commands', async () => {
    const { client, posted } = stubClient();
    const before = snapshot();
    const shuffleOutcome = await postSettingsToggle(client, before, { action: 'toggleShuffle', shuffle: false });
    const repeatOutcome = await postSettingsToggle(client, before, { action: 'cycleRepeat', repeatMode: 'off' });
    expect(posted).toHaveLength(2);
    const first = posted[0];
    const second = posted[1];
    if (first?.kind !== 'settings' || second?.kind !== 'settings') throw new Error('expected settings');
    expect(first.settings.shuffle).toBe(true);
    expect(first.settings.repeat).toBe('off');
    expect(second.settings.shuffle).toBe(false);
    expect(second.settings.repeat).toBe('all');
    expect(shuffleOutcome).toEqual({ revision: 1 });
    expect(repeatOutcome).toEqual({ revision: 2 });
    // The caller's snapshot is never mutated by posting.
    expect(before.queuePlaybackOptions).toEqual({ shuffle: false, repeatMode: 'off' });
  });

  it('validates before posting anything', async () => {
    const { client, posted } = stubClient();
    await expect(
      postSettingsToggle(client, snapshot(), { action: 'toggleShuffle', shuffle: 1 as never })
    ).rejects.toThrow('shuffle');
    await expect(postSettingsToggle(client, snapshot(), { action: 'resetAll' } as never)).rejects.toThrow(
      'settings-toggle intent'
    );
    expect(posted).toEqual([]);
  });
});
