import { describe, expect, it } from 'vitest';
import { planUserFactCommand } from './user-facts-map';

describe('user-facts intent dispatcher', () => {
  it('maps favorite toggles', () => {
    expect(planUserFactCommand({ action: 'favorite', media: 3, subsong: null, favorite: true })).toEqual({
      kind: 'favorite',
      media: 3,
      subsong: null,
      favorite: true
    });
    expect(planUserFactCommand({ action: 'favorite', media: 3, favorite: false })).toEqual({
      kind: 'favorite',
      media: 3,
      subsong: null,
      favorite: false
    });
  });

  it('maps half-star ratings through core steps', () => {
    expect(planUserFactCommand({ action: 'rate', media: 3, subsong: 1, rating: 4.5 })).toEqual({
      kind: 'rate',
      media: 3,
      subsong: 1,
      rating: 9
    });
    expect(planUserFactCommand({ action: 'rate', media: 3, rating: undefined })).toEqual({
      kind: 'rate',
      media: 3,
      subsong: null,
      rating: 0
    });
  });

  it('maps bookmark adds and removals', () => {
    expect(
      planUserFactCommand({ action: 'bookmark', media: 3, subsong: null, positionSeconds: 42.5, label: 'chorus' })
    ).toEqual({ kind: 'bookmark', media: 3, subsong: null, position_seconds: 42.5, label: 'chorus' });
    expect(planUserFactCommand({ action: 'removeBookmark', id: 9 })).toEqual({ kind: 'remove_bookmark', id: 9 });
  });

  it('rejects invalid targets', () => {
    expect(() => planUserFactCommand({ action: 'favorite', media: 0, favorite: true })).toThrow('media id');
    expect(() => planUserFactCommand({ action: 'rate', media: -2, rating: 3 })).toThrow('media id');
    expect(() =>
      planUserFactCommand({ action: 'bookmark', media: 3, positionSeconds: -1, label: 'x' })
    ).toThrow('position_seconds');
    expect(() => planUserFactCommand({ action: 'removeBookmark', id: 0 })).toThrow('bookmark id');
  });

  it('rejects unknown intents', () => {
    expect(() => planUserFactCommand({ action: 'tag' } as never)).toThrow('user-fact intent');
  });
});
