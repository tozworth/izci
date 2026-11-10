import { describeAccessAction } from './access-status';
import type { CoreOwnerClient } from './owner-client';
import { describeQueueLoadIssue, resolveQueuePlayback, type ResolvedQueuePlayback } from './queue-playback';
import { guardTransportCommand } from './transport-guard';
import type { CoreSourceRegistry, QueueLoadLike } from './source-registry';

/**
 * Compose the cold-start / reload / handoff restore flow from existing seams.
 *
 * The owner worker reports the current `QueueLoad` (`restore`); the registry
 * resolves it to a live `File`; access status decides whether playback may
 * proceed or a grant/re-add is needed; the transport guard decides whether
 * `play` needs a restore-first. This module only composes those pure
 * decisions — it never resolves handles or starts audio. The execution
 * step (`runRestoreFlow`) issues the async `restore` call through the
 * owner client and plans the result in one call so every cold start,
 * reload, and owner handoff restores-then-plans without playing
 * unrestored loads or skipping the access mapping.
 */

export type RestorePlan =
  | { action: 'select-track' }
  | { action: 'wait' }
  | { action: 're-add' }
  | { action: 'grant-and-retry' }
  | {
      action: 'play';
      file: File;
      occurrence: number;
      positionSeconds: number;
      subsong: number | null;
      autoplay: boolean;
      displayPath: string;
      extension: string;
      kind: NonNullable<ResolvedQueuePlayback['kind']>;
    };

/**
 * Plan what to do with a restored load (or none) and the current access.
 * Pure: no I/O, no posts, no timers.
 */
export function planRestoredPlayback(
  load: QueueLoadLike | null,
  registry: CoreSourceRegistry,
  access: string
): RestorePlan {
  if (load === null) return { action: 'select-track' };
  const issue = describeQueueLoadIssue(load, registry);
  if (issue === 'unsupported') return { action: 'select-track' };
  if (issue === 'access-required') return mapAccessToPlan(access);
  const resolved = resolveQueuePlayback(load, registry);
  if (!resolved) return mapAccessToPlan(access);
  const guard = guardTransportCommand('play', access);
  if (guard.allowed && !guard.restoreFirst) {
    return {
      action: 'play',
      file: resolved.file,
      occurrence: resolved.occurrence,
      positionSeconds: resolved.positionSeconds,
      subsong: resolved.subsong,
      autoplay: resolved.autoplay,
      displayPath: resolved.displayPath,
      extension: resolved.extension,
      // `describeQueueLoadIssue` above already rejected `null`/image kinds.
      kind: resolved.kind as NonNullable<ResolvedQueuePlayback['kind']>
    };
  }
  return mapAccessToPlan(access);
}

function mapAccessToPlan(access: string): RestorePlan {
  const fallback = describeAccessAction(access);
  if (fallback === 'wait') return { action: 'wait' };
  if (fallback === 're-add') return { action: 're-add' };
  if (fallback === 'select-track') return { action: 'select-track' };
  return { action: 'grant-and-retry' };
}

/**
 * Restore the current queue load through the owner client and plan what to
 * do with it — the full cold-start / reload / handoff restore execution in
 * one call. Owner failures (stalled worker, exhausted budget) reject before
 * any plan exists.
 */
export async function runRestoreFlow(
  client: CoreOwnerClient,
  registry: CoreSourceRegistry,
  access: string
): Promise<RestorePlan> {
  const load = await client.restore();
  return planRestoredPlayback(load, registry, access);
}
