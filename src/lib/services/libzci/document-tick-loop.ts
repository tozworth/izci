import type { CoreSnapshot } from './protocol';
import type { CoreQueueCommand } from './queue-commands';
import type { CoreSourceRegistry, QueueLoadLike } from './source-registry';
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
 * Pure: no posting, no storage, no timers, no audio. The caller posts any
 * returned commands through the owner client and plays resolved loads through
 * the transport. Not wired into production yet.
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
