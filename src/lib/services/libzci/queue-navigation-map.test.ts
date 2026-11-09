import { describe, expect, it } from 'vitest';
import { planNavigationCommand, postNavigationCommand } from './queue-navigation-map';
import type { CoreCatalogCommand } from './catalog-commands';
import type { CoreOwnerClient } from './owner-client';
import type { CoreQueueCommand } from './queue-commands';

describe('manual navigation intent map', () => {
  it('maps start to a play command', () => {
    expect(planNavigationCommand({ action: 'start', occurrence: 4 })).toEqual({ kind: 'play', id: 4 });
  });

  it('maps manual next to a non-ended advance', () => {
    expect(planNavigationCommand({ action: 'next' })).toEqual({ kind: 'next', ended: false });
  });

  it('maps manual previous with the current position for core restart/step', () => {
    expect(planNavigationCommand({ action: 'previous', positionSeconds: 12.5 })).toEqual({
      kind: 'previous',
      position_seconds: 12.5
    });
    expect(planNavigationCommand({ action: 'previous', positionSeconds: 0 })).toEqual({
      kind: 'previous',
      position_seconds: 0
    });
  });

  it('rejects invalid occurrences and positions', () => {
    expect(() => planNavigationCommand({ action: 'start', occurrence: 0 })).toThrow('occurrence');
    expect(() => planNavigationCommand({ action: 'start', occurrence: -2 })).toThrow('occurrence');
    expect(() => planNavigationCommand({ action: 'previous', positionSeconds: -1 })).toThrow('position_seconds');
    expect(() => planNavigationCommand({ action: 'previous', positionSeconds: Number.NaN })).toThrow('position_seconds');
    expect(() => planNavigationCommand({ action: 'previous', positionSeconds: 1_000_000_001 })).toThrow('position_seconds');
  });

  it('rejects unknown intents', () => {
    expect(() => planNavigationCommand({ action: 'shuffle' } as never)).toThrow('navigation intent');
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
      throw new Error('navigation posts queue-channel only');
    }
  } as unknown as CoreOwnerClient;
  return { client, posted };
}

describe('manual navigation posting step', () => {
  it('posts start/next/previous to the queue channel and returns the outcome', async () => {
    const { client, posted } = stubClient();
    const startOutcome = await postNavigationCommand(client, { action: 'start', occurrence: 4 });
    const nextOutcome = await postNavigationCommand(client, { action: 'next' });
    const previousOutcome = await postNavigationCommand(client, { action: 'previous', positionSeconds: 12.5 });
    // Manual next never becomes the Ended advance.
    expect(posted).toEqual([
      { kind: 'play', id: 4 },
      { kind: 'next', ended: false },
      { kind: 'previous', position_seconds: 12.5 }
    ]);
    expect(startOutcome).toEqual({ revision: 1 });
    expect(nextOutcome).toEqual({ revision: 2 });
    expect(previousOutcome).toEqual({ revision: 3 });
  });

  it('validates before posting anything', async () => {
    const { client, posted } = stubClient();
    await expect(postNavigationCommand(client, { action: 'start', occurrence: 0 })).rejects.toThrow('occurrence');
    await expect(postNavigationCommand(client, { action: 'shuffle' } as never)).rejects.toThrow(
      'navigation intent'
    );
    expect(posted).toEqual([]);
  });
});
