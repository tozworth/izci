// Models the audio bus's per-source transition fades so Raf can process the
// program at its pre-fade level and re-apply the combined fade afterwards.
// Without this, dynamics effects (upward compression, makeup, Auto Amp) would
// level out pause fades, crossfades, and fade-outs.

const CURVE_POINTS_PER_SECOND = 200;
const MAXIMUM_CURVE_POINTS = 2048;

export interface TransitionSegment {
  startTime: number;
  startValue: number;
  target: number;
  duration: number;
  /** Power-shaped like the bus's value curves; false for a linear ramp. */
  shaped: boolean;
}

export type TransitionEnvelope =
  | { kind: 'constant'; value: number }
  | { kind: 'curve'; startTime: number; duration: number; values: Float32Array<ArrayBuffer> };

export function transitionSegmentValueAt(segment: TransitionSegment, time: number): number {
  if (segment.duration <= 0 || time >= segment.startTime + segment.duration) return segment.target;
  if (time <= segment.startTime) return segment.startValue;
  const progress = (time - segment.startTime) / segment.duration;
  return segment.startValue + (segment.target - segment.startValue) * shapeProgress(progress, segment.shaped);
}

/** Point values for a shaped fade, as scheduled on a source's own gain. */
export function createTransitionCurve(startValue: number, target: number, count: number): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(count * Float32Array.BYTES_PER_ELEMENT));
  for (let index = 0; index < count; index += 1) {
    curve[index] = startValue + (target - startValue) * shapeProgress(index / (count - 1), true);
  }
  return curve;
}

/**
 * The combined fade is the sources' power sum, capped at unity but never below
 * the loudest source: a lone fade follows that source exactly, a crossfade
 * stays near unity, and an idle source parked at unity cannot inflate it.
 */
export function combineTransitionEnvelope(segments: Iterable<TransitionSegment>, now: number): TransitionEnvelope {
  const list = [...segments];
  if (list.length === 0) return { kind: 'constant', value: 1 };
  const end = Math.max(...list.map((segment) => segment.startTime + segment.duration));
  if (end <= now) return { kind: 'constant', value: combineLevels(list.map((segment) => segment.target)) };

  const duration = end - now;
  const count = Math.min(MAXIMUM_CURVE_POINTS, Math.max(2, Math.ceil(duration * CURVE_POINTS_PER_SECOND) + 1));
  const values = new Float32Array(new ArrayBuffer(count * Float32Array.BYTES_PER_ELEMENT));
  for (let index = 0; index < count; index += 1) {
    const time = now + duration * index / (count - 1);
    values[index] = combineLevels(list.map((segment) => transitionSegmentValueAt(segment, time)));
  }
  return { kind: 'curve', startTime: now, duration, values };
}

function combineLevels(levels: number[]): number {
  const loudest = Math.max(...levels);
  const power = Math.sqrt(levels.reduce((total, level) => total + level ** 2, 0));
  return Math.max(loudest, Math.min(1, power));
}

function shapeProgress(progress: number, shaped: boolean): number {
  // A power curve reaches perceived silence earlier than a linear-amplitude ramp.
  return shaped ? 1 - (1 - progress) ** 2 : progress;
}
