// Static model of the native DynamicsCompressorNode (Web Audio spec and
// Chromium/WebKit/Gecko's shared kernel). It lets Raf cancel the node's
// automatic makeup gain and account for its fixed lookahead.

const KNEE_SEARCH_ITERATIONS = 15;
const MAKEUP_EXPONENT = 0.6;
const PRE_DELAY_SECONDS = Math.fround(0.006);

export interface CompressorCurve {
  /** Steady-state output level for an input level, excluding makeup gain. */
  outputDb(inputDb: number): number;
  /** Gain the node silently applies to its whole output. */
  autoMakeupDb: number;
}

export function createCompressorCurve(thresholdDb: number, kneeDb: number, ratio: number): CompressorCurve {
  const linearThreshold = decibelsToLinear(thresholdDb);
  const kneeCurve = (x: number, k: number) => x < linearThreshold
    ? x
    : linearThreshold + (1 - Math.exp(-k * (x - linearThreshold))) / k;
  const slopeAt = (x: number, k: number) => {
    if (x < linearThreshold) return 1;
    const x2 = x * 1.001;
    return (linearToDecibels(kneeCurve(x2, k)) - linearToDecibels(kneeCurve(x, k)))
      / (linearToDecibels(x2) - linearToDecibels(x));
  };

  const kneeEndDb = thresholdDb + kneeDb;
  const kneeEnd = decibelsToLinear(kneeEndDb);
  let minimumK = 0.1;
  let maximumK = 10_000;
  let k = 5;
  for (let iteration = 0; iteration < KNEE_SEARCH_ITERATIONS; iteration += 1) {
    if (slopeAt(kneeEnd, k) < 1 / ratio) maximumK = k;
    else minimumK = k;
    k = Math.sqrt(minimumK * maximumK);
  }
  const kneeEndOutputDb = linearToDecibels(kneeCurve(kneeEnd, k));

  const outputDb = (inputDb: number) => inputDb < kneeEndDb
    ? linearToDecibels(kneeCurve(decibelsToLinear(inputDb), k))
    : kneeEndOutputDb + (inputDb - kneeEndDb) / ratio;

  return { outputDb, autoMakeupDb: -MAKEUP_EXPONENT * outputDb(0) };
}

/** Frames a native DynamicsCompressorNode delays its signal by. */
export function compressorLatencyFrames(sampleRate: number): number {
  return Math.floor(Math.fround(PRE_DELAY_SECONDS * Math.fround(sampleRate)));
}

/** Frames a native WaveShaperNode's oversampling filters delay its signal by. */
export function waveShaperLatencyFrames(oversample: OverSampleType): number {
  if (oversample === '2x') return 128;
  if (oversample === '4x') return 192;
  return 0;
}

function decibelsToLinear(decibels: number): number {
  return 10 ** (decibels / 20);
}

function linearToDecibels(linear: number): number {
  return 20 * Math.log10(linear);
}
