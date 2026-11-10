import { describe, expect, it } from 'vitest';
import { planOutputLevelCommand, postOutputLevelCommand } from './output-level-map';
import type { CoreCatalogCommand } from './catalog-commands';
import type { CoreOwnerClient } from './owner-client';
import type { CoreQueueCommand } from './queue-commands';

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

/** Stub owner client: records queue commands, refuses the catalog channel. */
function stubClient() {
  const posted: CoreQueueCommand[] = [];
  const client = {
    queue: (command: CoreQueueCommand) => {
      posted.push(command);
      return Promise.resolve({ revision: posted.length });
    },
    catalog: (_command: CoreCatalogCommand) => {
      throw new Error('levels post queue-channel only');
    }
  } as unknown as CoreOwnerClient;
  return { client, posted };
}

describe('output-level posting step', () => {
  it('posts setVolume/setMute/toggleMute to the queue channel', async () => {
    const { client, posted } = stubClient();
    const volumeOutcome = await postOutputLevelCommand(client, { action: 'setVolume', volume: 0.7 });
    const muteOutcome = await postOutputLevelCommand(client, { action: 'setMute', mute: true });
    // Toggle polarity resolves caller-side: the owner only ever sees `mute`.
    const toggleOutcome = await postOutputLevelCommand(client, { action: 'toggleMute', muted: false });
    expect(posted).toEqual([
      { kind: 'volume', volume: 0.7 },
      { kind: 'mute', mute: true },
      { kind: 'mute', mute: true }
    ]);
    expect(volumeOutcome).toEqual({ revision: 1 });
    expect(muteOutcome).toEqual({ revision: 2 });
    expect(toggleOutcome).toEqual({ revision: 3 });
  });

  it('validates before posting anything', async () => {
    const { client, posted } = stubClient();
    await expect(postOutputLevelCommand(client, { action: 'setVolume', volume: 1.1 })).rejects.toThrow('volume');
    await expect(postOutputLevelCommand(client, { action: 'fade' } as never)).rejects.toThrow(
      'output-level intent'
    );
    expect(posted).toEqual([]);
  });
});
