import { describe, expect, it } from 'vitest';
import { combineTransitionEnvelope, transitionSegmentValueAt, type TransitionSegment } from './transition-envelope';

const steady = (value: number): TransitionSegment => ({ startTime: 0, startValue: value, target: value, duration: 0, shaped: false });

describe('transition envelope', () => {
  it('is unity without sources and constant once every fade has settled', () => {
    expect(combineTransitionEnvelope([], 5)).toEqual({ kind: 'constant', value: 1 });
    expect(combineTransitionEnvelope([steady(0), steady(0.5)], 5)).toEqual({ kind: 'constant', value: 0.5 });
  });

  it('follows a lone fade-out with the bus curve shape', () => {
    const fade: TransitionSegment = { startTime: 10, startValue: 1, target: 0, duration: 2, shaped: true };
    const envelope = combineTransitionEnvelope([fade], 10);
    if (envelope.kind !== 'curve') throw new Error('expected a curve');
    expect(envelope.startTime).toBe(10);
    expect(envelope.duration).toBe(2);
    expect(envelope.values[0]).toBe(1);
    expect(envelope.values.at(-1)).toBe(0);
    const middle = Math.floor(envelope.values.length / 2);
    expect(envelope.values[middle]).toBeCloseTo(transitionSegmentValueAt(fade, 10 + 2 * middle / (envelope.values.length - 1)), 6);
    expect(transitionSegmentValueAt(fade, 11)).toBeCloseTo(0.25);
  });

  it('stays near unity through a complementary crossfade', () => {
    const outgoing: TransitionSegment = { startTime: 0, startValue: 1, target: 0, duration: 1, shaped: true };
    const incoming: TransitionSegment = { startTime: 0, startValue: 0, target: 1, duration: 1, shaped: true };
    const envelope = combineTransitionEnvelope([outgoing, incoming], 0);
    if (envelope.kind !== 'curve') throw new Error('expected a curve');
    expect(Math.min(...envelope.values)).toBeGreaterThan(0.7);
  });

  it('ignores an idle source parked at unity next to a playing one', () => {
    expect(combineTransitionEnvelope([steady(1), steady(1)], 0)).toEqual({ kind: 'constant', value: 1 });
    expect(combineTransitionEnvelope([steady(0.6), steady(0)], 0)).toEqual({ kind: 'constant', value: 0.6 });
  });

  it('starts from the in-flight value when a fade is interrupted', () => {
    const fade: TransitionSegment = { startTime: 0, startValue: 1, target: 0, duration: 4, shaped: false };
    const envelope = combineTransitionEnvelope([fade], 1);
    if (envelope.kind !== 'curve') throw new Error('expected a curve');
    expect(envelope.values[0]).toBeCloseTo(0.75);
    expect(envelope.duration).toBe(3);
  });
});
