import { describe, expect, it } from 'vitest';
import type { CoreSnapshot } from './protocol';
import { CoreSourceRegistry, type QueueLoadLike } from './source-registry';
import { resolveQueuePlayback } from './queue-playback';
import { DocumentTickLoop } from './document-tick-loop';
import { planDocumentDispatch } from './document-dispatch';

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

describe('document dispatch composer', () => {
  it('dispatches play + checkpoint together with catalog metadata', () => {
    const loop = new DocumentTickLoop();
    const registry = new CoreSourceRegistry();
    const file = new File(['audio'], 'one.mp3');
    registry.register('svelte/a', file);
    const load = loadFor('svelte/a');
    const tick = loop.tick({ snapshot: snapshot(), load, registry, access: 'granted', now: 2_001 });
    const dispatch = planDocumentDispatch({
      tick,
      resolved: resolveQueuePlayback(load, registry),
      adapterOptions: { metadata: { title: 'One', durationSeconds: 200 } }
    });
    expect(dispatch.restoreAction).toBe('play');
    expect(dispatch.commands).toEqual([{ kind: 'checkpoint', position_seconds: 2, subsong: null }]);
    expect(dispatch.load?.track.name).toBe('one.mp3');
    expect(dispatch.load?.track.metadata).toEqual({ title: 'One', duration: 200 });
    expect(dispatch.load?.initialPosition).toBe(2);
    expect(dispatch.load?.autoPlay).toBe(true);
  });

  it('holds the load while the checkpoint throttle holds', () => {
    const loop = new DocumentTickLoop();
    const registry = new CoreSourceRegistry();
    const file = new File(['audio'], 'one.mp3');
    registry.register('svelte/a', file);
    const load = loadFor('svelte/a');
    const first = loop.tick({ snapshot: snapshot(), load, registry, access: 'granted', now: 2_001 });
    expect(first.checkpoint).not.toBeNull();
    const second = loop.tick({ snapshot: snapshot(), load, registry, access: 'granted', now: 3_000 });
    const dispatch = planDocumentDispatch({ tick: second, resolved: resolveQueuePlayback(load, registry) });
    expect(dispatch.restoreAction).toBe('play');
    expect(dispatch.commands).toEqual([]);
    expect(dispatch.load?.track.id).toBe('libzci-occurrence-1');
  });

  it('orders the Ended checkpoint before the queue advance with no load', () => {
    const loop = new DocumentTickLoop();
    const registry = new CoreSourceRegistry();
    const tick = loop.tick({ snapshot: snapshot({ state: 'Ended' }), load: null, registry, access: 'granted', now: 10_000 });
    const dispatch = planDocumentDispatch({ tick, resolved: null });
    expect(dispatch.restoreAction).toBe('select-track');
    expect(dispatch.commands).toEqual([
      { kind: 'checkpoint', position_seconds: 2, subsong: null },
      { kind: 'next', ended: true }
    ]);
    expect(dispatch.load).toBeNull();
  });

  it('dispatches no commands and no load while waiting for access', () => {
    const loop = new DocumentTickLoop();
    const registry = new CoreSourceRegistry();
    const file = new File(['audio'], 'one.mp3');
    registry.register('svelte/a', file);
    const load = loadFor('svelte/a');
    const tick = loop.tick({ snapshot: snapshot(), load, registry, access: 'checking', now: 10_000 });
    const dispatch = planDocumentDispatch({ tick, resolved: resolveQueuePlayback(load, registry) });
    expect(dispatch.restoreAction).toBe('wait');
    expect(dispatch.commands).toEqual([]);
    expect(dispatch.load).toBeNull();
  });

  it('rejects play without a resolved load', () => {
    const loop = new DocumentTickLoop();
    const registry = new CoreSourceRegistry();
    const file = new File(['audio'], 'one.mp3');
    registry.register('svelte/a', file);
    const tick = loop.tick({
      snapshot: snapshot(),
      load: loadFor('svelte/a'),
      registry,
      access: 'granted',
      now: 2_001
    });
    expect(tick.restore.action).toBe('play');
    expect(() => planDocumentDispatch({ tick, resolved: null })).toThrow('without a resolved load');
  });
});
