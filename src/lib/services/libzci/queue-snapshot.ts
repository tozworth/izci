/**
 * Read-only probe of the core queue snapshot contract for the future Svelte
 * queue facade. This module pins the JSON shape published by core
 * (`WebProfile` queue state, as consumed by the crude `queueView`) and maps
 * it to a render-ready view without touching any Svelte store. Mutations,
 * persistence and owner election stay open A2 work; nothing here writes.
 */

import { validateSourceReference, type CoreSourceReference } from './source-reference';
import { coreQueueSettingsForInput, type CoreQueueSettings } from './queue-commands';

export type { CoreSourceKind, CoreSourceReference } from './source-reference';

export interface CoreQueueItem {
  id: number;
  source_key: string;
  subsong: number | null;
}

/** Minimal structural mirror of the core queue/profile state we observe. */
export interface CoreProfileQueueState {
  revision: number;
  catalog_revision: number;
  sources: CoreSourceReference[];
  queue: {
    items: CoreQueueItem[];
    current: number | null;
    up_next: number[];
  };
  position_seconds: number;
  /** Durable core settings row (`WebProfile.snapshot().settings`). Optional for backward compatibility. */
  settings?: CoreQueueSettings;
}

export interface QueueSnapshotRow {
  occurrenceId: number;
  title: string;
  displayPath: string;
  /** False for plain File inputs and unknown sources: not restorable. */
  restorable: boolean;
  /** Source reference for file resolution, or `null` for unknown sources. */
  source: CoreSourceReference | null;
  subsong: number | null;
  isCurrent: boolean;
}

export interface QueueSnapshotView {
  revision: number;
  catalogRevision: number;
  rows: QueueSnapshotRow[];
  currentId: number | null;
  upNext: number[];
  positionSeconds: number;
  /** Validated core settings row, or `null` when the snapshot predates settings publication. */
  settings: CoreQueueSettings | null;
}

export const QUEUE_SNAPSHOT_MAX_ID = 9_007_199_254_740_991;
export const QUEUE_SNAPSHOT_MAX_ITEMS = 10_000;
export const QUEUE_SNAPSHOT_MAX_POSITION = 1_000_000_000;

function isValidRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= QUEUE_SNAPSHOT_MAX_ID;
}

function isValidOccurrenceId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= QUEUE_SNAPSHOT_MAX_ID;
}

/** Validate a core settings row before it feeds the facade (ranges mirror Rust `QueueSettings`). */
export function validateCoreQueueSettings(settings: CoreQueueSettings): void {
  if (typeof settings !== 'object' || settings === null) throw new Error('Invalid queue snapshot settings: expected an object');
  coreQueueSettingsForInput({
    shuffle: (settings as CoreQueueSettings).shuffle,
    repeatMode: (settings as CoreQueueSettings).repeat,
    previousRestartSeconds: (settings as CoreQueueSettings).previous_restart_seconds,
    volume: (settings as CoreQueueSettings).volume,
    mute: (settings as CoreQueueSettings).mute,
    replayGainMode: (settings as CoreQueueSettings).replay_gain?.mode,
    replayGainPreampDb: (settings as CoreQueueSettings).replay_gain?.preamp_db,
    playCountEnabled: (settings as CoreQueueSettings).play_counts?.enabled,
    playCountThresholdSeconds: (settings as CoreQueueSettings).play_counts?.threshold_seconds
  });
}
export function validateQueueSnapshot(state: CoreProfileQueueState): void {
  if (typeof state !== 'object' || state === null) throw new Error('Invalid queue snapshot: expected an object');
  if (!isValidRevision(state.revision)) throw new Error(`Invalid queue snapshot revision: ${String(state.revision)}`);
  if (!isValidRevision(state.catalog_revision)) {
    throw new Error(`Invalid queue snapshot catalog revision: ${String(state.catalog_revision)}`);
  }
  if (!Array.isArray(state.sources) || state.sources.length > QUEUE_SNAPSHOT_MAX_ITEMS) {
    throw new Error(`Invalid queue snapshot sources: expected 0..${QUEUE_SNAPSHOT_MAX_ITEMS} entries`);
  }
  for (const source of state.sources) validateSourceReference(source);
  const queue = state.queue;
  if (typeof queue !== 'object' || queue === null) throw new Error('Invalid queue snapshot queue: expected an object');
  if (!Array.isArray(queue.items) || queue.items.length > QUEUE_SNAPSHOT_MAX_ITEMS) {
    throw new Error(`Invalid queue snapshot items: expected 0..${QUEUE_SNAPSHOT_MAX_ITEMS} entries`);
  }
  for (const item of queue.items) {
    if (typeof item !== 'object' || item === null) throw new Error('Invalid queue snapshot item: expected an object');
    if (!isValidOccurrenceId(item.id)) throw new Error(`Invalid queue snapshot item id: ${String(item.id)}`);
    if (typeof item.source_key !== 'string' || item.source_key.length === 0 || item.source_key.includes('\0')) {
      throw new Error('Invalid queue snapshot item source_key: expected non-empty text without NUL');
    }
    if (item.subsong !== null && (!Number.isSafeInteger(item.subsong) || item.subsong < 0)) {
      throw new Error(`Invalid queue snapshot item subsong: ${String(item.subsong)}`);
    }
  }
  if (queue.current !== null && !isValidOccurrenceId(queue.current)) {
    throw new Error(`Invalid queue snapshot current: ${String(queue.current)}`);
  }
  if (!Array.isArray(queue.up_next) || queue.up_next.length > QUEUE_SNAPSHOT_MAX_ITEMS) {
    throw new Error(`Invalid queue snapshot up_next: expected 0..${QUEUE_SNAPSHOT_MAX_ITEMS} entries`);
  }
  for (const id of queue.up_next) {
    if (!isValidOccurrenceId(id)) throw new Error(`Invalid queue snapshot up_next id: ${String(id)}`);
  }
  if (
    typeof state.position_seconds !== 'number' ||
    !Number.isFinite(state.position_seconds) ||
    state.position_seconds < 0 ||
    state.position_seconds > QUEUE_SNAPSHOT_MAX_POSITION
  ) {
    throw new Error(`Invalid queue snapshot position: ${String(state.position_seconds)}`);
  }
  if (state.settings !== undefined && state.settings !== null) validateCoreQueueSettings(state.settings);
}

/**
 * True when the view must re-render: first observation or a newer core
 * revision. Mirrors the crude revision guard so both shells skip stale work.
 */
export function isQueueSnapshotStale(
  lastRenderedRevision: number | null,
  state: CoreProfileQueueState
): boolean {
  return lastRenderedRevision === null || state.revision !== lastRenderedRevision;
}

/** Join occurrence items with their source references into render rows. */
export function toQueueSnapshotView(state: CoreProfileQueueState): QueueSnapshotView {
  const sources = new Map(state.sources.map((source) => [source.key, source]));
  const rows = state.queue.items.map((item) => {
    const source = sources.get(item.source_key);
    return {
      occurrenceId: item.id,
      // Unknown sources must stay visible rather than crash the join; the
      // key is the only stable label core still guarantees for them.
      title: source?.display_path ?? item.source_key,
      displayPath: source?.display_path ?? item.source_key,
      restorable: source?.kind === 'browser_handle',
      source: source ?? null,
      subsong: item.subsong,
      isCurrent: state.queue.current === item.id
    } satisfies QueueSnapshotRow;
  });
  return {
    revision: state.revision,
    catalogRevision: state.catalog_revision,
    rows,
    currentId: state.queue.current,
    upNext: [...state.queue.up_next],
    positionSeconds: state.position_seconds,
    settings: state.settings ?? null
  };
}
