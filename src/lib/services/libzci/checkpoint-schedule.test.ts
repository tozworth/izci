import { describe, expect, it } from 'vitest';
import {
  CHECKPOINT_THROTTLE_MS,
  buildProgressCheckpoint,
  checkpointPositionSeconds,
  shouldSendCheckpoint
} from './checkpoint-schedule';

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
