import { describe, expect, it } from 'vitest';
import type { CoreSnapshot } from './protocol';
import { CoreSourceRegistry, type QueueLoadLike } from './source-registry';
import { DocumentTickLoop, runDocumentTick } from './document-tick-loop';
import type { CoreCatalogCommand } from './catalog-commands';
import type { CoreOwnerClient } from './owner-client';
import type { CoreQueueCommand } from './queue-commands';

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

describe('document tick loop driver', () => {
  it('throttles progress checkpoints across ticks', () => {
    const loop = new DocumentTickLoop();
    const registry = new CoreSourceRegistry();
    registry.register('svelte/a', new File(['audio'], 'one.mp3'));
    const base = {
      snapshot: snapshot(),
      load: loadFor('svelte/a'),
      registry,
      access: 'granted'
    } as const;

    const first = loop.tick({ ...base, now: 2_001 });
    expect(first.checkpoint).toEqual({ kind: 'checkpoint', position_seconds: 2, subsong: null });
    expect(loop.lastSentAt).toBe(2_001);

    const second = loop.tick({ ...base, now: 3_000 });
    expect(second.checkpoint).toBeNull();
    expect(second.restore.action).toBe('play');
    expect(loop.lastSentAt).toBe(2_001);
  });

  it('advances Ended once per generation and suppresses the progress duplicate', () => {
    const loop = new DocumentTickLoop();
    const registry = new CoreSourceRegistry();
    const ended = loop.tick({
      snapshot: snapshot({ state: 'Ended' }),
      load: null,
      registry,
      access: 'granted',
      now: 10_000
    });
    expect(ended.endedAdvance.next).toEqual({ kind: 'next', ended: true });
    expect(ended.endedAdvance.markGeneration).toBe(7);
    expect(ended.checkpoint).toEqual({ kind: 'checkpoint', position_seconds: 2, subsong: null });
    expect(loop.lastEndedGeneration).toBe(7);
    expect(loop.lastSentAt).toBe(10_000);

    const repeat = loop.tick({
      snapshot: snapshot({ state: 'Ended' }),
      load: null,
      registry,
      access: 'granted',
      now: 20_000
    });
    expect(repeat.endedAdvance).toEqual({ checkpoint: null, next: null, markGeneration: null });
    // Progress throttle is open again, but the Ended generation is handled so
    // only the throttled progress checkpoint may fire — never a second advance.
    expect(repeat.endedAdvance.next).toBeNull();
  });

  it('holds timing when access is not granted', () => {
    const loop = new DocumentTickLoop();
    const registry = new CoreSourceRegistry();
    registry.register('svelte/a', new File(['audio'], 'one.mp3'));
    const result = loop.tick({
      snapshot: snapshot(),
      load: loadFor('svelte/a'),
      registry,
      access: 'checking',
      now: 10_000
    });
    expect(result.restore).toEqual({ action: 'wait' });
    expect(result.checkpoint).toBeNull();
    expect(loop.lastSentAt).toBe(0);
  });

  it('resets timing state', () => {
    const loop = new DocumentTickLoop();
    const registry = new CoreSourceRegistry();
    loop.tick({ snapshot: snapshot({ state: 'Ended' }), load: null, registry, access: 'granted', now: 5_000 });
    expect(loop.lastEndedGeneration).toBe(7);
    loop.reset();
    expect(loop.lastSentAt).toBe(0);
    expect(loop.lastEndedGeneration).toBeNull();
  });
});

/** Stub owner client: records both channels, returns canned outcomes. */
function stubClient() {
  const posted: CoreQueueCommand[] = [];
  const client = {
    queue: (command: CoreQueueCommand) => {
      posted.push(command);
      return Promise.resolve({ revision: posted.length });
    },
    catalog: (_command: CoreCatalogCommand) => {
      throw new Error('tick cycles post queue-channel only');
    }
  } as unknown as CoreOwnerClient;
  return { client, posted };
}

describe('document tick run composer', () => {
  it('runs a play cycle: checkpoint posted, load returned for the transport', async () => {
    const { client, posted } = stubClient();
    const registry = new CoreSourceRegistry();
    registry.register('svelte/a', new File(['audio'], 'one.mp3'));
    const run = await runDocumentTick(
      client,
      new DocumentTickLoop(),
      { snapshot: snapshot(), load: loadFor('svelte/a'), registry, access: 'granted', now: 2_001 },
      { metadata: { title: 'One', durationSeconds: 200 } }
    );
    expect(posted).toEqual([{ kind: 'checkpoint', position_seconds: 2, subsong: null }]);
    expect(run.outcomes).toEqual([{ revision: 1 }]);
    expect(run.restoreAction).toBe('play');
    expect(run.load?.track.name).toBe('one.mp3');
    expect(run.load?.initialPosition).toBe(2);
  });

  it('runs an empty wait cycle without touching the client', async () => {
    const { client, posted } = stubClient();
    const registry = new CoreSourceRegistry();
    registry.register('svelte/a', new File(['audio'], 'one.mp3'));
    const run = await runDocumentTick(
      client,
      new DocumentTickLoop(),
      { snapshot: snapshot(), load: loadFor('svelte/a'), registry, access: 'checking', now: 10_000 }
    );
    expect(run.outcomes).toEqual([]);
    expect(run.restoreAction).toBe('wait');
    expect(run.load).toBeNull();
    expect(posted).toEqual([]);
  });

  it('runs the Ended cycle with checkpoint plus advance and no load', async () => {
    const { client, posted } = stubClient();
    const run = await runDocumentTick(
      client,
      new DocumentTickLoop(),
      { snapshot: snapshot({ state: 'Ended' }), load: null, registry: new CoreSourceRegistry(), access: 'granted', now: 10_000 }
    );
    expect(posted).toEqual([
      { kind: 'checkpoint', position_seconds: 2, subsong: null },
      { kind: 'next', ended: true }
    ]);
    expect(run.outcomes).toEqual([{ revision: 1 }, { revision: 2 }]);
    expect(run.restoreAction).toBe('select-track');
    expect(run.load).toBeNull();
  });

  it('surfaces grant-and-retry with no load when the file is missing', async () => {
    const { client, posted } = stubClient();
    const run = await runDocumentTick(
      client,
      new DocumentTickLoop(),
      {
        snapshot: snapshot(),
        load: loadFor('svelte/missing'),
        registry: new CoreSourceRegistry(),
        access: 'granted',
        now: 2_001
      }
    );
    // The tick cycle still posts its checkpoint; only the transport load
    // stays back for the retry.
    expect(posted).toEqual([{ kind: 'checkpoint', position_seconds: 2, subsong: null }]);
    expect(run.outcomes).toEqual([{ revision: 1 }]);
    expect(run.restoreAction).toBe('grant-and-retry');
    expect(run.load).toBeNull();
  });
});
