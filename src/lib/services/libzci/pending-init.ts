/**
 * Bounded pre-init request queue for the profile owner worker.
 *
 * Documents open channels and post requests as soon as the election settles,
 * but the worker only becomes ready after WASM init plus the OPFS/SQLite
 * reopen — a multi-second window on cold boot where every request failed
 * with `Profile is not initialized`. The worker gates request/response
 * traffic (messages carrying a request id) through one of these while
 * unready: FIFO buffering within budget, immediate failure past it, flush in
 * order on ready, fail-all on init failure or close. Fire-and-forget traffic
 * (`attach`, `context`, `ack`, `output-error`, `close`) never queues — those
 * carry no request id and are safe to run (or drop) immediately.
 *
 * Pure: no workers, channels, timers, or storage. The worker owns the single
 * instance and the ready/flush/fail-all call sites.
 */

export const PENDING_INIT_DEFAULT_BUDGET = 32;

export class PendingInitQueue {
  readonly #pending: unknown[] = [];

  constructor(readonly budget: number = PENDING_INIT_DEFAULT_BUDGET) {
    if (!Number.isSafeInteger(budget) || budget <= 0) {
      throw new Error(`Invalid pending init budget: ${String(budget)}`);
    }
  }

  get size(): number {
    return this.#pending.length;
  }

  /**
   * Hold one pre-init message. Returns false (caller fails immediately) when
   * the budget is exhausted so an unready worker cannot grow unbounded work.
   */
  offer(message: unknown): boolean {
    if (this.#pending.length >= this.budget) return false;
    this.#pending.push(message);
    return true;
  }

  /** Drain held messages FIFO for redispatch after ready. Empties the queue. */
  drain(): unknown[] {
    if (this.#pending.length === 0) return [];
    const flushed = [...this.#pending];
    this.#pending.length = 0;
    return flushed;
  }

  /** Drop held messages (init failure, close). Returns the dropped batch. */
  clear(): unknown[] {
    return this.drain();
  }
}
