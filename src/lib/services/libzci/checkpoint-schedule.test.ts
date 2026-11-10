import { describe, expect, it } from 'vitest';
import {
  CHECKPOINT_THROTTLE_MS,
  buildProgressCheckpoint,
  checkpointPositionSeconds,
  postCheckpointCommand,
  postProgressCheckpoint,
  type CheckpointProgress,
  shouldSendCheckpoint
} from './checkpoint-schedule';
import type { CoreCatalogCommand } from './catalog-commands';
import type { CoreOwnerClient } from './owner-client';
import type { CoreQueueCommand } from './queue-commands';

describe('checkpoint schedule boundary', () => {
  it('pins the 2 s crude throttle', () => {
    expect(CHECKPOINT_THROTTLE_MS).toBe(2_000);
  });

  it('converts output frames to checkpoint seconds', () => {
    expect(checkpointPositionSeconds(96_000, 48_000)).toBe(2);
    expect(checkpointPositionSeconds(0, 44_100)).toBe(0);
    expect(() => checkpointPositionSeconds(-1, 48_000)).toThrow();
    expect(() => checkpointPositionSeconds(100, 0)).toThrow();
    expect(() => checkpointPositionSeconds(Number.POSITIVE_INFINITY, 48_000)).toThrow();
  });

  it('gates progress checkpoints on access, pending ops, and the throttle', () => {
    const open = { access: 'granted', pendingOperation: false, lastSentAt: 0, now: 2_001 };
    expect(shouldSendCheckpoint(open)).toBe(true);
    // Strictly-greater-than: exactly 2 s stays closed (mirrors `> 2000`).
    expect(shouldSendCheckpoint({ ...open, now: 2_000 })).toBe(false);
    expect(shouldSendCheckpoint({ ...open, access: 'checking' })).toBe(false);
    expect(shouldSendCheckpoint({ ...open, access: '' })).toBe(false);
    expect(shouldSendCheckpoint({ ...open, pendingOperation: true })).toBe(false);
  });

  it('builds throttled checkpoint commands or stays silent', () => {
    const command = buildProgressCheckpoint({
      access: 'granted',
      pendingOperation: false,
      positionFrames: 96_000,
      sampleRate: 48_000,
      subsong: null,
      lastSentAt: 0,
      now: 2_500
    });
    expect(command).toEqual({ kind: 'checkpoint', position_seconds: 2, subsong: null });
    expect(
      buildProgressCheckpoint({
        access: 'granted',
        pendingOperation: false,
        positionFrames: 96_000,
        sampleRate: 48_000,
        subsong: 3,
        lastSentAt: 2_000,
        now: 3_000
      })
    ).toBeNull();
    expect(
      buildProgressCheckpoint({
        access: 'granted',
        pendingOperation: true,
        positionFrames: 96_000,
        sampleRate: 48_000,
        subsong: null,
        lastSentAt: 0,
        now: 5_000
      })
    ).toBeNull();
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
      throw new Error('checkpoints post queue-channel only');
    }
  } as unknown as CoreOwnerClient;
  return { client, posted };
}

function openProgress(overrides: Partial<CheckpointProgress> = {}): CheckpointProgress {
  return {
    access: 'granted',
    pendingOperation: false,
    positionFrames: 96_000,
    sampleRate: 48_000,
    subsong: null,
    lastSentAt: 0,
    now: 2_500,
    ...overrides
  };
}

describe('checkpoint posting steps', () => {
  it('posts open-gate progress checkpoints with frame conversion', async () => {
    const { client, posted } = stubClient();
    const outcome = await postProgressCheckpoint(client, openProgress());
    expect(posted).toEqual([{ kind: 'checkpoint', position_seconds: 2, subsong: null }]);
    expect(outcome).toEqual({ revision: 1 });
  });

  it('resolves closed gates to null without touching the client', async () => {
    const { client, posted } = stubClient();
    expect(await postProgressCheckpoint(client, openProgress({ pendingOperation: true }))).toBeNull();
    expect(await postProgressCheckpoint(client, openProgress({ now: 2_000, lastSentAt: 2_000 }))).toBeNull();
    expect(await postProgressCheckpoint(client, openProgress({ access: 'checking' }))).toBeNull();
    expect(posted).toEqual([]);
  });

  it('posts event-edge checkpoints bypassing the throttle', async () => {
    const { client, posted } = stubClient();
    const outcome = await postCheckpointCommand(client, 12.5, 3);
    expect(posted).toEqual([{ kind: 'checkpoint', position_seconds: 12.5, subsong: 3 }]);
    expect(outcome).toEqual({ revision: 1 });
  });

  it('rejects invalid frames before touching the client', async () => {
    const { client, posted } = stubClient();
    await expect(postProgressCheckpoint(client, openProgress({ positionFrames: -1 }))).rejects.toThrow(
      'position frames'
    );
    await expect(postCheckpointCommand(client, Number.NaN, null)).rejects.toThrow('position_seconds');
    expect(posted).toEqual([]);
  });
});
