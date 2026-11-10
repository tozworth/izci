import { get } from 'svelte/store';
import {
  getFlaggedProfileStore,
  onFlaggedBindingChange
} from '$lib/services/libzci/flagged-binding';
import type { CoreProfileStore } from '$lib/services/libzci/profile-store';
import type { CoreProfileObservation } from '$lib/services/libzci/profile-observation';
import type { QueueSnapshotRow, QueueSnapshotView } from '$lib/services/libzci/queue-snapshot';
import {
  buildTrackItemForPlayback,
  isCoreDrivenTrackId
} from '$lib/services/libzci/queue-track-adapter';
import { inferExtension, inferKind } from '$lib/utils/files';
import { playerController } from '$lib/services/player-controller';
import type { TrackItem } from '$lib/types';

/**
 * Core→transport preparation (A2f transport cutover, prepared-source half).
 *
 * The executor materializes explicit core navigation into the main transport,
 * but every advance pays a full restore→load cycle after `Ended` — an audible
 * gap even though the next occurrence is already known. This module closes
 * that half without touching legacy behavior or posting core commands: while
 * the transport holds core-driven content, the next core occurrence (up-next
 * first, then the linear successor, wrapping only on repeat-all) is prepared
 * into the transport's prepared bundle ahead of time, so the executor's Ended
 * handoff can commit it instantly instead of reloading (see
 * `core-transport-playback.ts`; sample-accurate core gapless stays future
 * work and must not be claimed from this bundle switch).
 *
 * Follow rules (deliberate, review before changing):
 * - core-driven gate: preparation runs only while the transport holds a
 *   core-driven track, so legacy gapless preparation is never clobbered;
 * - change-keyed: one preparation per queue key (revision + order + current
 *   + up-next + repeat) — checkpoint publishes reuse the ready bundle
 *   through `prepareNext` idempotence instead of rebuilding, and failed
 *   preparations retry only after a real queue change;
 * - warn-and-skip: unknown sources, missing local files, and unclassified
 *   extensions stay silent transport-wise (the executor's advance falls back
 *   to the load path with its failure policy); rapid navigations supersede
 *   through `prepareNext` replacement, so a stale preparation can never land
 *   on the wrong occurrence;
 * - share-nudge (`recheck`) retries once local files land, mirroring the
 *   executor.
 *
 * Lives outside `libzci/` on purpose: the boundary gate keeps legacy
 * transport imports out of the seams. Wired in the main realm only — the
 * options realm owns no transport.
 */

export interface CoreTransportPrepDeps {
  readonly storeOf?: () => CoreProfileStore | null;
  readonly transportTrackOf?: () => TrackItem | null;
  readonly prepareTrack?: (track: TrackItem) => Promise<unknown>;
}

/**
 * Resolve the occurrence the transport should prepare: the first live
 * up-next entry, else the linear successor of the current occurrence,
 * wrapping to the head only on repeat-all. Repeat-one replays the current
 * occurrence (nothing to prepare) and an exhausted queue prepares nothing.
 */
export function resolveNextOccurrenceId(
  view: Pick<QueueSnapshotView, 'rows' | 'currentId' | 'upNext' | 'settings'>
): number | null {
  const rows = view.rows;
  if (rows.length === 0) return null;
  const live = new Set(rows.map((row) => row.occurrenceId));
  const queued = view.upNext.find((id) => live.has(id));
  if (queued !== undefined) return queued;
  if (view.currentId === null || !live.has(view.currentId)) return null;
  const index = rows.findIndex((row) => row.occurrenceId === view.currentId);
  const following = rows[index + 1] ?? null;
  if (following) return following.occurrenceId;
  return view.settings?.repeat === 'all' ? rows[0].occurrenceId : null;
}

function prepKey(view: Pick<QueueSnapshotView, 'revision' | 'rows' | 'currentId' | 'upNext' | 'settings'>): string {
  return JSON.stringify({
    revision: view.revision,
    order: view.rows.map((row) => row.occurrenceId),
    current: view.currentId,
    upNext: view.upNext,
    repeat: view.settings?.repeat ?? null
  });
}

function buildPrepTrack(row: QueueSnapshotRow, file: File): TrackItem | null {
  const extension = inferExtension(row.displayPath);
  const kind = extension ? inferKind(extension) : null;
  if (!kind || kind === 'image') return null;
  try {
    return buildTrackItemForPlayback({
      file,
      occurrence: row.occurrenceId,
      positionSeconds: 0,
      subsong: row.subsong,
      autoplay: true,
      displayPath: row.displayPath,
      extension,
      kind
    }).track;
  } catch {
    return null;
  }
}

export interface CoreTransportPrep {
  /** Stop following (keeps transport and any prepared bundle as-is). */
  stop(): void;
  /** Retry preparation once local files land (ingest-share nudge). */
  recheck(): void;
}

/**
 * Start preparing the next core occurrence into the main transport.
 * No-ops while the flag is off. Only the main realm starts this.
 */
export function startCoreTransportPrep(deps: CoreTransportPrepDeps = {}): CoreTransportPrep {
  const storeOf = deps.storeOf ?? getFlaggedProfileStore;
  const transportTrackOf = deps.transportTrackOf ?? (() => get(playerController.currentTrack));
  const prepareTrack = deps.prepareTrack ?? ((track) => playerController.prepareNext(track));
  let stopped = false;
  let lastPrepKey: string | null = null;
  let innerUnsubscribe: (() => void) | null = null;

  const evaluate = (observation: CoreProfileObservation): void => {
    if (stopped) return;
    const view = observation.queue;
    if (!view) return;
    const transportId = transportTrackOf()?.id;
    if (!transportId || !isCoreDrivenTrackId(transportId)) return;
    const key = prepKey(view);
    if (key === lastPrepKey) return;
    lastPrepKey = key;
    const store = storeOf();
    if (!store) return;
    const nextId = resolveNextOccurrenceId(view);
    if (nextId === null) return;
    const row = view.rows.find((candidate) => candidate.occurrenceId === nextId) ?? null;
    if (!row || !row.source) {
      console.warn('[core-transport-prep] skipped preparation for unknown source', String(nextId));
      return;
    }
    const file = store.registry.resolveLoad({
      occurrence: nextId,
      source: row.source,
      position_seconds: 0,
      subsong: row.subsong,
      autoplay: true
    });
    if (!file) {
      console.warn('[core-transport-prep] skipped preparation without a local file', String(nextId));
      return;
    }
    const track = buildPrepTrack(row, file);
    if (!track) {
      console.warn('[core-transport-prep] skipped preparation for unclassified source', row.displayPath);
      return;
    }
    void prepareTrack(track);
  };

  const attach = (): void => {
    if (innerUnsubscribe) {
      innerUnsubscribe();
      innerUnsubscribe = null;
    }
    if (stopped) return;
    const store = storeOf();
    if (!store) {
      lastPrepKey = null;
      return;
    }
    lastPrepKey = null;
    innerUnsubscribe = store.observation.subscribe(evaluate);
  };

  attach();
  const detachBinding = onFlaggedBindingChange(() => {
    if (!stopped) attach();
  });

  return {
    stop: () => {
      stopped = true;
      if (innerUnsubscribe) {
        innerUnsubscribe();
        innerUnsubscribe = null;
      }
      detachBinding();
    },
    recheck: () => {
      lastPrepKey = null;
      if (stopped) return;
      const store = storeOf();
      if (!store) return;
      evaluate(get(store.observation));
    }
  };
}
