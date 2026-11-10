import { describe, expect, it } from 'vitest';
import type { CoreSnapshot } from './protocol';
import { CoreSourceRegistry, type QueueLoadLike } from './source-registry';
import { planDocumentTick } from './document-tick';

function snapshot(overrides: Partial<CoreSnapshot> = {}): CoreSnapshot {
  return {
    session: 1,
    revision: 1,
    generation: 7,
    state: 'Playing',
    requested: 'Running',
    running: 'Running',
    position_frames: 96_000,
    consumed_frames: 96_000,
    output_rate: 48_000,
    total_frames: 192_000,
    sample_rate: 48_000,
    provider: null,
    volume: 1,
    mute: false,
    decoding_eof: false,
    pending_operation: false,
    error: null,
    tag: { session: 1, instance: 1, operation: 1, generation: 7 },
    normalization: { origin: 'track', gain_db: -6, linear: 0.5, clipping_limited: false },
    normalization_revision: 3,
    play_counts: { settings: { enabled: true, threshold_seconds: 15 }, credited_seconds: 2, pending: 1, overflowed: 0 },
    ...overrides
  };
}

function loadFor(key: string): QueueLoadLike {
  return {
    occurrence: 1,
    source: { key, kind: 'ephemeral', locator: key, display_path: `/music/${key}.mp3` },
    position_seconds: 2,
    subsong: null,
    autoplay: true
  };
}

describe('document tick composer', () => {
  it('plans play + checkpoint together when granted, resolved, and throttle-open', () => {
    const registry = new CoreSourceRegistry();
    const file = new File(['audio'], 'one.mp3');
    registry.register('svelte/a', file);
    const result = planDocumentTick({
      snapshot: snapshot(),
      load: loadFor('svelte/a'),
      registry,
      access: 'granted',
      lastSentAt: 0,
      now: 2_001
    });
    expect(result.restore).toEqual({
      action: 'play',
      file,
      occurrence: 1,
      positionSeconds: 2,
      subsong: null,
      autoplay: true,
      displayPath: '/music/svelte/a.mp3',
      extension: 'mp3',
      kind: 'stream'
    });
    expect(result.checkpoint).toEqual({ kind: 'checkpoint', position_seconds: 2, subsong: null });
    expect(result.playback.state).toBe('playing');
    expect(result.gainKey).toBe('7/3');
    expect(result.pendingPlayCounts).toBe(true);
  });

  it('holds both sides when access is checking or the file is missing', () => {
    const registry = new CoreSourceRegistry();
    const file = new File(['audio'], 'one.mp3');
    registry.register('svelte/a', file);
    const checking = planDocumentTick({
      snapshot: snapshot(),
      load: loadFor('svelte/a'),
      registry,
      access: 'checking',
      lastSentAt: 0,
      now: 10_000
    });
    expect(checking.restore).toEqual({ action: 'wait' });
    expect(checking.checkpoint).toBeNull();

    const missing = planDocumentTick({
      snapshot: snapshot(),
      load: loadFor('gone'),
      registry: new CoreSourceRegistry(),
      access: '',
      lastSentAt: 0,
      now: 10_000
    });
    expect(missing.restore).toEqual({ action: 'grant-and-retry' });
    expect(missing.checkpoint).toBeNull();
  });

  it('keeps restore playable while the checkpoint throttle holds', () => {
    const registry = new CoreSourceRegistry();
    const file = new File(['audio'], 'one.mp3');
    registry.register('svelte/a', file);
    const result = planDocumentTick({
      snapshot: snapshot(),
      load: loadFor('svelte/a'),
      registry,
      access: 'granted',
      lastSentAt: 1_000,
      now: 2_000
    });
    expect(result.restore.action).toBe('play');
    expect(result.checkpoint).toBeNull();
    expect(result.endedAdvance).toEqual({ checkpoint: null, next: null, markGeneration: null });
  });

  it('adds the once-per-generation Ended advance alongside restore', () => {
    const registry = new CoreSourceRegistry();
    const ended = planDocumentTick({
      snapshot: snapshot({ state: 'Ended' }),
      load: null,
      registry,
      access: 'granted',
      lastSentAt: 0,
      now: 10_000
    });
    expect(ended.endedAdvance.checkpoint).toEqual({ kind: 'checkpoint', position_seconds: 2, subsong: null });
    expect(ended.endedAdvance.next).toEqual({ kind: 'next', ended: true });
    expect(ended.endedAdvance.markGeneration).toBe(7);
    const handled = planDocumentTick({
      snapshot: snapshot({ state: 'Ended' }),
      load: null,
      registry,
      access: 'granted',
      lastSentAt: 0,
      now: 10_000,
      lastEndedGeneration: 7
    });
    expect(handled.endedAdvance).toEqual({ checkpoint: null, next: null, markGeneration: null });
  });
});
