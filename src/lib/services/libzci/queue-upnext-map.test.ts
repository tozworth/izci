import { describe, expect, it } from 'vitest';
import { planUpNextBatch, planUpNextCommand } from './queue-upnext-map';

describe('up-next queueing intent map', () => {
  it('maps queueNext to an up_next command', () => {
    expect(planUpNextCommand({ action: 'queueNext', occurrence: 7 })).toEqual({ kind: 'up_next', id: 7 });
  });

  it('maps clearQueued to clear_up_next', () => {
    expect(planUpNextCommand({ action: 'clearQueued' })).toEqual({ kind: 'clear_up_next' });
  });

  it('maps a batch to one command per occurrence in order', () => {
    expect(planUpNextBatch([3, 1, 2])).toEqual([
      { kind: 'up_next', id: 3 },
      { kind: 'up_next', id: 1 },
      { kind: 'up_next', id: 2 }
    ]);
  });

  it('rejects invalid occurrences and empty batches', () => {
    expect(() => planUpNextCommand({ action: 'queueNext', occurrence: 0 })).toThrow('occurrence');
    expect(() => planUpNextCommand({ action: 'queueNext', occurrence: -5 })).toThrow('occurrence');
    expect(() => planUpNextBatch([])).toThrow('non-empty');
    expect(() => planUpNextBatch([1, 0])).toThrow('occurrence');
  });

  it('rejects unknown intents', () => {
    expect(() => planUpNextCommand({ action: 'shuffle' } as never)).toThrow('up-next intent');
  });
});
