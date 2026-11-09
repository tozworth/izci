import { describe, expect, it } from 'vitest';
import { planOrderEditCommand } from './queue-order-edit-map';

describe('queue order-edit intent map', () => {
  it('maps remove to a remove command', () => {
    expect(planOrderEditCommand({ action: 'remove', occurrence: 5 })).toEqual({ kind: 'remove', id: 5 });
  });

  it('maps move to a move command with the target index', () => {
    expect(planOrderEditCommand({ action: 'move', occurrence: 5, index: 0 })).toEqual({
      kind: 'move',
      id: 5,
      index: 0
    });
    expect(planOrderEditCommand({ action: 'move', occurrence: 5, index: 9_999 })).toEqual({
      kind: 'move',
      id: 5,
      index: 9_999
    });
  });

  it('rejects invalid occurrences and indexes', () => {
    expect(() => planOrderEditCommand({ action: 'remove', occurrence: 0 })).toThrow('occurrence');
    expect(() => planOrderEditCommand({ action: 'remove', occurrence: -3 })).toThrow('occurrence');
    expect(() => planOrderEditCommand({ action: 'move', occurrence: 5, index: -1 })).toThrow('move index');
    expect(() => planOrderEditCommand({ action: 'move', occurrence: 5, index: 10_000 })).toThrow('move index');
    expect(() => planOrderEditCommand({ action: 'move', occurrence: 0, index: 0 })).toThrow('occurrence');
  });

  it('rejects unknown intents', () => {
    expect(() => planOrderEditCommand({ action: 'randomize' } as never)).toThrow('order-edit intent');
  });
});
