import type { CoreOwnerClient } from './owner-client';
import type { RestorePlan } from './restore-flow';
import type { CoreSnapshot } from './protocol';
import type { CoreQueueCommand } from './queue-commands';
import type { CoreSourceRegistry, QueueLoadLike } from './source-registry';
import { resolveQueuePlayback } from './queue-playback';
import { planDocumentDispatch } from './document-dispatch';
import { postDocumentDispatch } from './document-post';
import type {
  QueueTrackAdapterOptions,
  QueueTrackLoad
} from './queue-track-adapter';
import { planDocumentTick, type DocumentTickResult } from './document-tick';

/**
 * Stateful document tick driver for the A2 Svelte adoption.
 *
 * `planDocumentTick` pins the single-tick agreement (playback observation +
 * restore plan + progress checkpoint + once-per-generation Ended advance) but
 * leaves `lastSentAt`/`lastEndedGeneration` caller-side. The future
 * flag-gated document loop needs one owner for that timing so throttled
 * progress reports stay bounded and `next(ended:true)` fires once per
 * generation across ticks:
 *
 * - progress checkpoints update `lastSentAt` only when actually issued;
 * - the Ended final checkpoint suppresses the throttled progress duplicate
 *   in the same tick (both derive from the same timeline position);
 * - `markGeneration` updates the handled Ended generation once.
 *
 * Loop planning holds no posting, storage, timers, or audio; the
 * runner below (`runDocumentTick`) ticks, dispatches, and posts each cycle,
 * returning the transport load to the caller. Not wired into production yet.
 */

export interface DocumentTickLoopInput {
  readonly snapshot: CoreSnapshot;
  readonly load: QueueLoadLike | null;
  readonly registry: CoreSourceRegistry;
  readonly access: string;
  readonly now: number;
  readonly kind?: 'stream' | 'module';
}

export type DocumentTickLoopResult = DocumentTickResult;

export class DocumentTickLoop {
  #lastSentAt = 0;
  #lastEndedGeneration: number | null = null;

  get lastSentAt(): number {
    return this.#lastSentAt;
  }

  get lastEndedGeneration(): number | null {
    return this.#lastEndedGeneration;
  }

  reset(): void {
    this.#lastSentAt = 0;
    this.#lastEndedGeneration = null;
  }

  tick(input: DocumentTickLoopInput): DocumentTickLoopResult {
    const planned = planDocumentTick({
      snapshot: input.snapshot,
      load: input.load,
      registry: input.registry,
      access: input.access,
      lastSentAt: this.#lastSentAt,
      now: input.now,
      kind: input.kind,
      lastEndedGeneration: this.#lastEndedGeneration
    });

    let checkpoint: CoreQueueCommand | null = planned.checkpoint;
    // The Ended final checkpoint and the throttled progress checkpoint derive
    // from the same timeline position; issuing both would double-count one
    // tick. Prefer the once-per-generation Ended checkpoint.
    if (planned.endedAdvance.checkpoint !== null) {
      checkpoint = planned.endedAdvance.checkpoint;
    }
    if (checkpoint !== null) {
      this.#lastSentAt = input.now;
    }
    if (planned.endedAdvance.markGeneration !== null) {
      this.#lastEndedGeneration = planned.endedAdvance.markGeneration;
    }

    if (checkpoint === planned.checkpoint && planned.endedAdvance.checkpoint === null) {
      return planned;
    }
    return {
      ...planned,
      checkpoint
    };
  }
}

/** One executed document cycle: owner outcomes plus the transport load. */
export interface DocumentTickRun {
  readonly outcomes: unknown[];
  readonly load: QueueTrackLoad | null;
  readonly restoreAction: RestorePlan['action'];
}

/**
 * Run one full document cycle against the owner client: tick the loop
 * (owning `lastSentAt`/`lastEndedGeneration`), resolve the tick load
 * through the registry, compose the dispatch, and post its commands in
 * order — returning the owner outcomes with the transport load for the
 * caller to materialize. Empty cycles resolve without touching the
 * client; a `play` restore without a resolved load throws (tick and
 * resolution disagreed on the same load) before anything posts.
 */
export async function runDocumentTick(
  client: CoreOwnerClient,
  loop: DocumentTickLoop,
  input: DocumentTickLoopInput,
  adapterOptions?: QueueTrackAdapterOptions
): Promise<DocumentTickRun> {
  const tick = loop.tick(input);
  const resolved = input.load ? resolveQueuePlayback(input.load, input.registry) : null;
  const dispatch = planDocumentDispatch({ tick, resolved, adapterOptions });
  const outcomes = await postDocumentDispatch(client, dispatch);
  return { outcomes, load: dispatch.load, restoreAction: dispatch.restoreAction };
}
