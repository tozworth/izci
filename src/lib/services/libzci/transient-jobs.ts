/**
 * Transient job budget for on-demand lyric/artwork/rendition jobs.
 *
 * Embedded lyrics, artwork bytes, and visual renditions resolve through
 * bounded concurrent worker jobs (mirroring the crude owner: 4 lyric jobs,
 * 4 artwork jobs, 4 image jobs); results stay transient and never enter
 * queue/catalog records. This module pins the pure budget so every job kind
 * agrees before any worker runs:
 *
 * - at most 4 active jobs per registry (one registry per kind worker-side);
 * - optional rendition scopes (`≤128` chars) for scoped cancellation;
 * - cancellation marks tokens; completion drops them.
 *
 * Nothing here reads files, decodes bytes, opens workers, or writes caches.
 */

export const TRANSIENT_JOB_MAX = 4;
export const TRANSIENT_JOB_SCOPE_MAX = 128;

export type TransientJobToken = string;

interface TransientJobRecord {
  scope?: string;
  cancelled: boolean;
}

function checkScope(scope: string | undefined): void {
  if (scope === undefined) return;
  if (typeof scope !== 'string' || scope.length > TRANSIENT_JOB_SCOPE_MAX) {
    throw new Error('Invalid transient job scope: expected ≤128 chars');
  }
}

/**
 * Bounded per-kind job budget. The worker owns one instance each for lyrics,
 * artwork, and renditions; documents observe only counts and cancellation.
 */
export class TransientJobBudget {
  private readonly active = new Map<TransientJobToken, TransientJobRecord>();

  get size(): number {
    return this.active.size;
  }

  /** Claim a job slot (throws at 4 active). Returns the job token. */
  claim(scope?: string): TransientJobToken {
    checkScope(scope);
    if (this.active.size >= TRANSIENT_JOB_MAX) {
      throw new Error(`Transient job budget exhausted: ${TRANSIENT_JOB_MAX} concurrent jobs`);
    }
    const token = crypto.randomUUID();
    this.active.set(token, { scope, cancelled: false });
    return token;
  }

  /** Complete a job, releasing its slot (unknown tokens fail visibly). */
  finish(token: TransientJobToken): void {
    if (!this.active.delete(token)) throw new Error('Unknown transient job token');
  }

  /** Cancel one job; it stays claimed until `finish` releases it. */
  cancel(token: TransientJobToken): void {
    const record = this.active.get(token);
    if (!record) throw new Error('Unknown transient job token');
    record.cancelled = true;
  }

  /**
   * Cancel jobs by scope (`undefined` cancels all). Returns the cancelled
   * tokens; slots release on `finish` so in-flight workers can observe the
   * flag before teardown.
   */
  cancelScope(scope?: string): TransientJobToken[] {
    checkScope(scope);
    const cancelled: TransientJobToken[] = [];
    for (const [token, record] of this.active) {
      if (scope !== undefined && record.scope !== scope) continue;
      record.cancelled = true;
      cancelled.push(token);
    }
    return cancelled;
  }

  /** True when the token was cancelled (unknown tokens read as cancelled). */
  isCancelled(token: TransientJobToken): boolean {
    return this.active.get(token)?.cancelled ?? true;
  }
}
