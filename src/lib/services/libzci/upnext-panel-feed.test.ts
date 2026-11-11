import { describe, expect, it } from 'vitest';
import { toUpNextPanelItems } from './upnext-panel-feed';
import type { QueueSnapshotRow } from './queue-snapshot';

function row(occurrenceId: number, title = `track-${occurrenceId}.mp3`): QueueSnapshotRow {
  return {
    occurrenceId,
    title,
    displayPath: title,
    restorable: false,
    source: null,
    subsong: null,
    isCurrent: false
  };
}

describe('up-next panel feed', () => {
  it('maps the core up_next order to display items', () => {
    const items = toUpNextPanelItems([3, 1], [row(1), row(2), row(3)]);
    expect(items.map((item) => item.id)).toEqual(['libzci-occurrence-3', 'libzci-occurrence-1']);
  });

  it('drops queued ids with no live queue row and maps empty/absent to none', () => {
    expect(toUpNextPanelItems([9], [row(1)])).toEqual([]);
    expect(toUpNextPanelItems([], [row(1)])).toEqual([]);
    expect(toUpNextPanelItems(null, [row(1)])).toEqual([]);
    expect(toUpNextPanelItems([1], null)).toEqual([]);
    expect(toUpNextPanelItems([1], [])).toEqual([]);
  });
});
