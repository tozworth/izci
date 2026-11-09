import type { TrackSelection } from '$lib/types';

/**
 * Selection identity map for the A2 Svelte adoption.
 *
 * Legacy list UI selects `TrackItem` string ids (`TrackSelection` with
 * `ids`/`anchorId`/`focusId`); core queue rows are numeric occurrence ids.
 * During migration the shell keeps selection while the data authority moves
 * to core, so both directions need one pinned agreement or range/anchor
 * behavior will drift between call sites:
 *
 * - `mapSelectionToOccurrences` converts a legacy selection to core
 *   occurrences through an injected id map (unknown ids drop, order is
 *   preserved, duplicates collapse);
 * - `mapOccurrencesToSelection` converts core occurrences back to a legacy
 *   selection through the reverse map (unknown occurrences drop; `focusId`
 *   is the last id, `anchorId` falls back to it like stored-selection
 *   normalization — range refinement stays UI-side).
 *
 * Pure: no stores, no posting, no audio. The occurrence id map itself stays
 * caller-side (registry/snapshot join). Not wired into production yet.
 */

export interface CoreOccurrenceSelection {
  readonly occurrenceIds: number[];
  readonly anchorOccurrence: number | null;
  readonly focusOccurrence: number | null;
}

function isValidOccurrence(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isValidId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !value.includes('\0');
}

/**
 * Map a legacy string-id selection to core occurrence ids. Unknown ids
 * (unmapped or invalid occurrences) drop; anchor/focus fall to `null`.
 */
export function mapSelectionToOccurrences(
  selection: TrackSelection,
  idToOccurrence: (id: string) => number | null | undefined
): CoreOccurrenceSelection {
  if (!Array.isArray(selection.ids)) {
    throw new Error('Invalid selection: expected an ids array');
  }
  const seen = new Set<number>();
  const occurrenceIds: number[] = [];
  for (const id of selection.ids) {
    if (!isValidId(id)) continue;
    const occurrence = idToOccurrence(id);
    if (!isValidOccurrence(occurrence) || seen.has(occurrence)) continue;
    seen.add(occurrence);
    occurrenceIds.push(occurrence);
  }
  const anchor = isValidId(selection.anchorId) ? idToOccurrence(selection.anchorId) : null;
  const focus = isValidId(selection.focusId) ? idToOccurrence(selection.focusId) : null;
  return {
    occurrenceIds,
    anchorOccurrence: isValidOccurrence(anchor) ? anchor : null,
    focusOccurrence: isValidOccurrence(focus) ? focus : null
  };
}

/**
 * Map core occurrence ids back to a legacy string-id selection. Unknown
 * occurrences (unmapped or invalid ids) drop; an empty result is the empty
 * selection.
 */
export function mapOccurrencesToSelection(
  occurrences: number[],
  occurrenceToId: (occurrence: number) => string | null | undefined
): TrackSelection {
  if (!Array.isArray(occurrences)) {
    throw new Error('Invalid occurrences: expected an array');
  }
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const occurrence of occurrences) {
    if (!isValidOccurrence(occurrence)) continue;
    const id = occurrenceToId(occurrence);
    if (!isValidId(id) || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  if (ids.length === 0) {
    return { ids: [], anchorId: null, focusId: null };
  }
  const focusId = ids.at(-1) ?? null;
  return { ids, anchorId: focusId, focusId };
}
