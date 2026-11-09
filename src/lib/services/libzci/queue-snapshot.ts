/**
 * Read-only probe of the core queue snapshot contract for the future Svelte
 * queue facade. This module pins the JSON shape published by core
 * (`WebProfile` queue state, as consumed by the crude `queueView`) and maps
 * it to a render-ready view without touching any Svelte store. Mutations,
 * persistence and owner election stay open A2 work; nothing here writes.
 */

import { validateSourceReference } from './queue-commands';

export interface CoreQueueItem {
  id: number;
  source_key: string;
  subsong: number | null;
}

export type CoreSourceKind = 'native_path' | 'browser_handle' | 'ephemeral';

export interface CoreSourceReference {
  key: string;
  kind: CoreSourceKind;
  locator: string;
  display_path: string;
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
}

export interface QueueSnapshotRow {
  occurrenceId: number;
  title: string;
  /** False for plain File inputs and unknown sources: not restorable. */
  restorable: boolean;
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

/** Validate a core queue/profile snapshot before feeding it to the facade. */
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
      restorable: source?.kind === 'browser_handle',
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
    positionSeconds: state.position_seconds
  };
}
