import { describe, expect, it } from 'vitest';
import {
  mapOccurrencesToSelection,
  mapSelectionToOccurrences
} from './queue-selection-map';

const idToOccurrence = (id: string): number | null => {
  const match = /^track-(\d+)$/.exec(id);
  if (!match) return null;
  const occurrence = Number(match[1]);
  return Number.isSafeInteger(occurrence) && occurrence > 0 ? occurrence : null;
};

const occurrenceToId = (occurrence: number): string | null =>
  Number.isSafeInteger(occurrence) && occurrence > 0 ? `track-${occurrence}` : null;

describe('queue selection identity map', () => {
  it('maps legacy ids to occurrences preserving order and anchor/focus', () => {
    const mapped = mapSelectionToOccurrences(
      { ids: ['track-2', 'track-1', 'track-3'], anchorId: 'track-2', focusId: 'track-3' },
      idToOccurrence
    );
    expect(mapped).toEqual({ occurrenceIds: [2, 1, 3], anchorOccurrence: 2, focusOccurrence: 3 });
  });

  it('drops unknown ids and collapses duplicates', () => {
    const mapped = mapSelectionToOccurrences(
      { ids: ['track-1', 'ghost', 'track-1', '', 'track-2'], anchorId: 'ghost', focusId: 'track-2' },
      idToOccurrence
    );
    expect(mapped).toEqual({ occurrenceIds: [1, 2], anchorOccurrence: null, focusOccurrence: 2 });
  });

  it('maps an empty selection to empty occurrences', () => {
    expect(
      mapSelectionToOccurrences({ ids: [], anchorId: null, focusId: null }, idToOccurrence)
    ).toEqual({ occurrenceIds: [], anchorOccurrence: null, focusOccurrence: null });
  });

  it('rejects a malformed selection', () => {
    expect(() =>
      mapSelectionToOccurrences({ ids: 'track-1' } as never, idToOccurrence)
    ).toThrow('ids array');
  });

  it('maps occurrences back to a legacy selection with focus fallback', () => {
    expect(mapOccurrencesToSelection([2, 1, 3], occurrenceToId)).toEqual({
      ids: ['track-2', 'track-1', 'track-3'],
      anchorId: 'track-3',
      focusId: 'track-3'
    });
  });

  it('drops unknown occurrences and collapses duplicates on the way back', () => {
    expect(mapOccurrencesToSelection([1, -4, 0, 1, 2.5, 2], occurrenceToId)).toEqual({
      ids: ['track-1', 'track-2'],
      anchorId: 'track-2',
      focusId: 'track-2'
    });
  });

  it('maps no occurrences to the empty selection', () => {
    expect(mapOccurrencesToSelection([], occurrenceToId)).toEqual({
      ids: [],
      anchorId: null,
      focusId: null
    });
  });

  it('round-trips selection through occurrences', () => {
    const forward = mapSelectionToOccurrences(
      { ids: ['track-1', 'track-2'], anchorId: 'track-1', focusId: 'track-2' },
      idToOccurrence
    );
    const back = mapOccurrencesToSelection(forward.occurrenceIds, occurrenceToId);
    expect(back).toEqual({ ids: ['track-1', 'track-2'], anchorId: 'track-2', focusId: 'track-2' });
  });
});
