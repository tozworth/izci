import { describe, expect, it } from 'vitest';
import { CATALOG_MAX_REMOVE_BATCH } from './catalog-commands';
import { splitRemoveMediaBatches } from './remove-batch';

describe('remove batch splitter', () => {
  it('passes a small delete through as one validated command', () => {
    expect(splitRemoveMediaBatches([3, 1, 2])).toEqual([{ kind: 'remove', media: [3, 1, 2] }]);
  });

  it('splits an oversized delete into 256-capped batches in order', () => {
    const total = CATALOG_MAX_REMOVE_BATCH + 1;
    const ids = Array.from({ length: total }, (_, index) => index + 1);
    const batches = splitRemoveMediaBatches(ids);
    expect(batches).toHaveLength(2);
    expect(batches[0]).toEqual({
      kind: 'remove',
      media: Array.from({ length: CATALOG_MAX_REMOVE_BATCH }, (_, index) => index + 1)
    });
    expect(batches[1]).toEqual({ kind: 'remove', media: [total] });
  });

  it('rejects empty deletes and invalid ids', () => {
    expect(() => splitRemoveMediaBatches([])).toThrow('1..256');
    expect(() => splitRemoveMediaBatches([1, 0])).toThrow('media id');
    expect(() => splitRemoveMediaBatches([1, -4])).toThrow('media id');
  });
});
