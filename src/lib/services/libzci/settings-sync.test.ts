import { describe, expect, it } from 'vitest';
import { coreQueueSettingsForInput, type CoreQueueCommand, type CoreQueueSettings } from './queue-commands';
import type { CoreCatalogCommand } from './catalog-commands';
import type { CoreOwnerClient } from './owner-client';
import { postSyncedSettings, SettingsSync } from './settings-sync';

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

describe('settings-sync posting step', () => {
  it('posts changed rows to the queue channel and returns the outcome', async () => {
    const { client, posted } = stubClient();
    const sync = new SettingsSync();
    const first = await postSyncedSettings(client, sync, settings());
    expect(first).toEqual({ revision: 1 });
    expect(posted).toHaveLength(1);
    expect(posted[0]?.kind).toBe('settings');
    const changed = await postSyncedSettings(client, sync, settings({ volume: 0.5 }));
    expect(changed).toEqual({ revision: 2 });
    expect(posted).toHaveLength(2);
  });

  it('suppresses duplicates without touching the client', async () => {
    const { client, posted } = stubClient();
    const sync = new SettingsSync();
    await postSyncedSettings(client, sync, settings());
    expect(await postSyncedSettings(client, sync, settings())).toBeNull();
    expect(await postSyncedSettings(client, sync, structuredClone(settings()))).toBeNull();
    expect(posted).toHaveLength(1);
  });

  it('rejects invalid rows without touching the client or the sync state', async () => {
    const { client, posted } = stubClient();
    const sync = new SettingsSync();
    await postSyncedSettings(client, sync, settings());
    // Spread past the validating helper so the row is built invalid inside the post step.
    const invalid = { ...settings(), volume: 2 };
    await expect(postSyncedSettings(client, sync, invalid)).rejects.toThrow('volume');
    expect(posted).toHaveLength(1);
    // The rejected row never became last-sent: a new value still posts.
    expect(await postSyncedSettings(client, sync, settings({ volume: 0.5 }))).toEqual({ revision: 2 });
    expect(posted).toHaveLength(2);
  });
});
