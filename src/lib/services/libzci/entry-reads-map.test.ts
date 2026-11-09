import { describe, expect, it } from 'vitest';
import { planEntryReads } from './entry-reads-map';

describe('entry-reads intent dispatcher', () => {
  it('maps bookmarks with an explicit subsong', () => {
    expect(planEntryReads({ action: 'bookmarks', media: 21, subsong: 2 })).toEqual({
      method: 'queryBookmarks',
      media: 21,
      subsong: 2
    });
  });

  it('defaults missing bookmark subsongs to null', () => {
    expect(planEntryReads({ action: 'bookmarks', media: 22 })).toEqual({
      method: 'queryBookmarks',
      media: 22,
      subsong: null
    });
  });

  it('maps imageSequence to the validated sequence query', () => {
    const call = planEntryReads({ action: 'imageSequence', query: { collection: 'all', kind: 'image' } });
    expect(call.method).toBe('queryImageSequence');
    if (call.method !== 'queryImageSequence') throw new Error('expected queryImageSequence');
    expect(call.query).toMatchObject({ collection: 'all', kind: 'image' });
  });

  it('rejects invalid bookmark targets', () => {
    expect(() => planEntryReads({ action: 'bookmarks', media: 0 })).toThrow();
    expect(() => planEntryReads({ action: 'bookmarks', media: 21, subsong: -1 })).toThrow();
  });

  it('rejects invalid sequence queries and unknown intents', () => {
    expect(() => planEntryReads({ action: 'imageSequence', query: { limit: 0 } })).toThrow('limit');
    expect(() => planEntryReads({ action: 'restore' } as never)).toThrow('entry-reads intent');
  });
});
