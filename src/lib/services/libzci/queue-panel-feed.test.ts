import { describe, expect, it } from 'vitest';
import { parseCoreOccurrenceIds, toQueuePanelItems } from './queue-panel-feed';
import type { QueueSnapshotRow } from './queue-snapshot';

function row(overrides: Partial<QueueSnapshotRow> = {}): QueueSnapshotRow {
  return {
    occurrenceId: 2,
    title: 'lyrics.mp3',
    displayPath: 'lyrics.mp3',
    restorable: false,
    source: null,
    subsong: null,
    isCurrent: false,
    ...overrides
  };
}

describe('queue panel feed', () => {
  it('maps core rows to display items with stable occurrence ids', () => {
    const [item] = toQueuePanelItems([row()]);
    expect(item).toMatchObject({
      id: 'libzci-occurrence-2',
      name: 'lyrics.mp3',
      extension: 'mp3',
      kind: 'stream',
      path: 'lyrics.mp3'
    });
  });

  it('infers module, video and unknown kinds centrally', () => {
    const items = toQueuePanelItems([
      row({ occurrenceId: 1, title: 'tone.mod', displayPath: 'Mod/tone.mod' }),
      row({ occurrenceId: 2, title: 'clip.mkv', displayPath: 'clip.mkv' }),
      row({ occurrenceId: 3, title: 'mystery', displayPath: 'mystery' })
    ]);
    expect(items.map((item) => [item.id, item.extension, item.kind])).toEqual([
      ['libzci-occurrence-1', 'mod', 'module'],
      ['libzci-occurrence-2', 'mkv', 'video'],
      ['libzci-occurrence-3', '', 'stream']
    ]);
  });

  it('carries valid subsongs and marks unknown sizes as zero', () => {
    const [withSubsong, withoutSubsong] = toQueuePanelItems([
      row({ occurrenceId: 1, subsong: 2 }),
      row({ occurrenceId: 2, subsong: -1 })
    ]);
    expect(withSubsong!.subsong).toBe(2);
    expect(withoutSubsong!.subsong).toBeUndefined();
    for (const item of [withSubsong!, withoutSubsong!]) {
      expect(item.size).toBe(0);
      expect(item.lastModified).toBe(0);
    }
  });

  it('maps empty and absent queues to no items', () => {
    expect(toQueuePanelItems([])).toEqual([]);
    expect(toQueuePanelItems(null)).toEqual([]);
    expect(toQueuePanelItems(undefined)).toEqual([]);
  });

  it('parses fully core-driven selections for action routing', () => {
    expect(parseCoreOccurrenceIds(['libzci-occurrence-2', 'libzci-occurrence-7'])).toEqual([2, 7]);
    expect(parseCoreOccurrenceIds([])).toBeNull();
    expect(parseCoreOccurrenceIds(null)).toBeNull();
    expect(parseCoreOccurrenceIds(undefined)).toBeNull();
    expect(parseCoreOccurrenceIds(['libzci-occurrence-2', 'legacy-9'])).toBeNull();
    expect(parseCoreOccurrenceIds(['legacy-9'])).toBeNull();
    expect(parseCoreOccurrenceIds(['libzci-occurrence-0'])).toBeNull();
  });
});
