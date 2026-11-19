import type { RafSloptimizerSettings } from '$lib/types';
import { compressorLatencyFrames, createCompressorCurve, waveShaperLatencyFrames } from './compressor-curve';
import { decibelsToGain, disconnectNode, setAudioParam, type RafEffectNode } from './shared';

export const SLOPTIMIZER_SLOP_MIN = 0;
export const SLOPTIMIZER_SLOP_MAX = 100;
export const SLOPTIMIZER_LIFT_MIN_DB = -6;
export const SLOPTIMIZER_LIFT_MAX_DB = 12;
export const SLOPTIMIZER_LOW_CROSSOVER_MIN_HZ = 60;
export const SLOPTIMIZER_LOW_CROSSOVER_MAX_HZ = 400;
export const SLOPTIMIZER_HIGH_CROSSOVER_MIN_HZ = 1000;
export const SLOPTIMIZER_HIGH_CROSSOVER_MAX_HZ = 8000;
export const SLOPTIMIZER_DENSITY_MIN = 0;
export const SLOPTIMIZER_DENSITY_MAX = 100;
export const SLOPTIMIZER_SPEED_MIN = 0;
export const SLOPTIMIZER_SPEED_MAX = 100;
export const SLOPTIMIZER_UPWARD_RATIO_MIN = 1;
export const SLOPTIMIZER_UPWARD_RATIO_MAX = 8;
export const SLOPTIMIZER_UPWARD_THRESHOLD_MIN_DB = -60;
export const SLOPTIMIZER_UPWARD_THRESHOLD_MAX_DB = -12;
export const SLOPTIMIZER_UPWARD_BOOST_MIN_DB = 0;
export const SLOPTIMIZER_UPWARD_BOOST_MAX_DB = 24;
const SLOPTIMIZER_UPWARD_DETECTOR_FLOOR_DB = -72;
export const SLOPTIMIZER_CEILING_MIN_DB = -6;
export const SLOPTIMIZER_CEILING_MAX_DB = 0;
export const SLOPTIMIZER_CROSSOVERS = [180, 3000] as const;
/** Band level at which downward compression is gain-matched to its input. */
export const SLOPTIMIZER_MAKEUP_REFERENCE_DB = -9;

// Web Audio interprets lowpass/highpass Q in decibels but allpass Q linearly.
const BUTTERWORTH_Q_DB = 20 * Math.log10(Math.SQRT1_2);
const ALLPASS_Q = Math.SQRT1_2;
const LIMITER_HEADROOM_DB = 1.5;
const LIMITER_RATIO = 20;
const LIMITER_KNEE_DB = 1.5;
const LIMITER_ATTACK_SECONDS = 0.002;
const SATURATOR_OVERSAMPLE: OverSampleType = '2x';
const LIMITER_CURVE_SIZE = 4097;
const UPWARD_FLOOR_FADE_DB = 6;
const UPWARD_PROCESSOR_NAME = 'raf-upward-compressor';
const UPWARD_WORKLET_URL = '/raf-upward-compressor.worklet.js';
const upwardWorkletLoads = new WeakMap<BaseAudioContext, Promise<boolean>>();

type CrossoverEdge = 'low' | 'high';

// A Linkwitz-Riley tree: the low band carries the high crossover's allpass so
// that low + mid + high sums to a flat allpass, AP(low) * AP(high), at any
// setting. The aligned dry path applies the same pair for parallel mixing.
const ALIGNED_DRY_STAGES: ReadonlyArray<readonly [BiquadFilterType, CrossoverEdge]> = [
  ['allpass', 'low'],
  ['allpass', 'high']
];
const BAND_STAGES: ReadonlyArray<ReadonlyArray<readonly [BiquadFilterType, CrossoverEdge]>> = [
  [['lowpass', 'low'], ['lowpass', 'low'], ['allpass', 'high']],
  [['highpass', 'low'], ['highpass', 'low'], ['lowpass', 'high'], ['lowpass', 'high']],
  [['highpass', 'low'], ['highpass', 'low'], ['highpass', 'high'], ['highpass', 'high']]
];

interface SloptimizerMacroParameters {
  lowLiftDb: number;
  midLiftDb: number;
  highLiftDb: number;
  density: number;
  speed: number;
  upwardRatio: number;
  upwardThresholdDb: number;
  upwardMaximumBoostDb: number;
  ceilingDb: number;
}

interface SloptimizerBandNode {
  filters: BiquadFilterNode[];
  edges: CrossoverEdge[];
  upwardInput: GainNode;
  upwardBypass: GainNode;
  upwardWet: GainNode;
  upward: AudioWorkletNode | null;
  compressor: DynamicsCompressorNode;
  lift: GainNode;
}

interface SloptimizerNode extends RafEffectNode {
  input: GainNode;
  output: GainNode;
  alignedDry: DelayNode;
  alignedDryFilters: BiquadFilterNode[];
  alignedDryEdges: CrossoverEdge[];
  dryDelay: DelayNode;
  dry: GainNode;
  processed: GainNode;
  bands: SloptimizerBandNode[];
  limiter: DynamicsCompressorNode;
  limiterTrim: GainNode;
  saturator: WaveShaperNode;
  ceilingClamp: WaveShaperNode;
  nodes: AudioNode[];
  latestSettings: RafSloptimizerSettings;
  disposed: boolean;
  ready: Promise<void>;
  latencyFrames: number;
}

/** Every audio-rate value the graph derives from one settings snapshot. */
interface SloptimizerGraphParameters {
  crossoverHz: Record<CrossoverEdge, number>;
  threshold: number;
  ratio: number;
  knee: number;
  attack: number;
  release: number;
  upward: Record<'thresholdDb' | 'ratio' | 'maximumBoostDb' | 'speed', number>;
  bandGains: number[];
  limiterThreshold: number;
  limiterRelease: number;
  limiterTrim: number;
  ceilingDb: number;
  dry: number;
  processed: number;
}

export function mapSlopToParameters(slop: number): SloptimizerMacroParameters {
  const amount = clamp(slop, SLOPTIMIZER_SLOP_MIN, SLOPTIMIZER_SLOP_MAX) / 100;
  return {
    // The macro deliberately develops a smile curve: weight returns in the
    // lows, the broad mid band stays tucked, and the highs supply the flashy
    // OTT-like detail that makes the effect read as "sloptimized". The curves
    // are front-loaded (exponents below 1) so the lower half of the slider is
    // clearly audible; measured on program material, 10% already lifts lows and
    // highs about 1.5 dB against the mids and 50% about 2.5 dB / 7 dB.
    lowLiftDb: 9 * amount ** 0.6,
    midLiftDb: 3 * amount ** 0.8,
    highLiftDb: 11 * amount ** 0.6,
    density: 100 * amount ** 0.55,
    speed: 35 + 45 * amount ** 0.7,
    upwardRatio: 1 + 3 * amount ** 0.6,
    upwardThresholdDb: -34 + 12 * amount ** 0.6,
    upwardMaximumBoostDb: 13 * amount ** 0.65,
    ceilingDb: amount === 0 ? 0 : -0.5 - 0.5 * amount ** 0.7
  };
}

/** Fixed lag of the processed path: two compressor lookaheads plus the clipper's oversampling. */
export function sloptimizerLatencyFrames(sampleRate: number): number {
  return 2 * compressorLatencyFrames(sampleRate) + waveShaperLatencyFrames(SATURATOR_OVERSAMPLE);
}

export function createSloptimizerNode(
  context: BaseAudioContext,
  settings: RafSloptimizerSettings
): SloptimizerNode {
  const latencyFrames = sloptimizerLatencyFrames(context.sampleRate);
  const latencySeconds = latencyFrames / context.sampleRate;
  const input = context.createGain();
  const output = context.createGain();
  const maximumDelaySeconds = Math.max(latencySeconds, 1 / context.sampleRate);
  const dryDelay = context.createDelay(maximumDelaySeconds);
  const alignedDryFilters = ALIGNED_DRY_STAGES.map(([type]) => createCrossoverFilter(context, type));
  const alignedDry = context.createDelay(maximumDelaySeconds);
  const dry = context.createGain();
  const sum = context.createGain();
  const processed = context.createGain();
  const bands = BAND_STAGES.map((stages) => createBand(context, stages));
  const limiter = context.createDynamicsCompressor();
  const limiterTrim = context.createGain();
  const saturator = context.createWaveShaper();
  // The oversampled clipper's reconstruction filter can ring past the
  // ceiling when driven hard; a plain clamp after it makes the ceiling exact.
  const ceilingClamp = context.createWaveShaper();
  saturator.oversample = SATURATOR_OVERSAMPLE;
  ceilingClamp.oversample = 'none';
  limiter.ratio.value = LIMITER_RATIO;
  limiter.knee.value = LIMITER_KNEE_DB;
  limiter.attack.value = LIMITER_ATTACK_SECONDS;
  // The transparent path lags like the processed one so switching never flams.
  dryDelay.delayTime.value = latencySeconds;
  alignedDry.delayTime.value = latencySeconds;

  connectSequence([input, dryDelay, dry, output]);
  connectSequence([input, ...alignedDryFilters, alignedDry]);
  for (const band of bands) {
    input.connect(band.filters[0]);
    connectSequence([...band.filters, band.upwardInput]);
    band.upwardInput.connect(band.upwardBypass);
    band.upwardBypass.connect(band.compressor);
    connectSequence([band.compressor, band.lift, sum]);
  }
  connectSequence([sum, limiter, limiterTrim, saturator, ceilingClamp, processed, output]);

  const node: SloptimizerNode = {
    input,
    output,
    alignedDry,
    alignedDryFilters,
    alignedDryEdges: ALIGNED_DRY_STAGES.map(([, edge]) => edge),
    dryDelay,
    dry,
    processed,
    bands,
    limiter,
    limiterTrim,
    saturator,
    ceilingClamp,
    nodes: [
      input,
      output,
      ...alignedDryFilters,
      alignedDry,
      dryDelay,
      dry,
      sum,
      processed,
      limiter,
      limiterTrim,
      saturator,
      ceilingClamp,
      ...bands.flatMap((band) => [
        ...band.filters,
        band.upwardInput,
        band.upwardBypass,
        band.upwardWet,
        band.compressor,
        band.lift
      ])
    ],
    latestSettings: settings,
    disposed: false,
    ready: Promise.resolve(),
    latencyFrames
  };
  applySloptimizerParameters(node, settings, context, false);
  node.ready = activateUpwardProcessors(node, context);
  return node;
}

export function updateSloptimizerNode(
  node: SloptimizerNode,
  settings: RafSloptimizerSettings,
  context: BaseAudioContext,
  previousSettings?: RafSloptimizerSettings
): void {
  node.latestSettings = settings;
  applySloptimizerParameters(node, settings, context, true, previousSettings);
}

export function disposeSloptimizerNode(node: SloptimizerNode): void {
  node.disposed = true;
  node.nodes.forEach(disconnectNode);
}

export function calculateUpwardBoostDb(
  levelDb: number,
  thresholdDb: number,
  ratio: number,
  maximumBoostDb: number
): number {
  if (
    ratio <= SLOPTIMIZER_UPWARD_RATIO_MIN
    || maximumBoostDb <= 0
    || levelDb >= thresholdDb
    || levelDb <= SLOPTIMIZER_UPWARD_DETECTOR_FLOOR_DB
  ) return 0;
  const boostDb = Math.min(maximumBoostDb, (thresholdDb - levelDb) * (1 - 1 / ratio));
  const floorFade = Math.min(1, (levelDb - SLOPTIMIZER_UPWARD_DETECTOR_FLOOR_DB) / UPWARD_FLOOR_FADE_DB);
  return boostDb * floorFade;
}

export function createSafeLimiterCurve(ceilingDb: number): Float32Array<ArrayBuffer> {
  const ceiling = decibelsToGain(clamp(ceilingDb, SLOPTIMIZER_CEILING_MIN_DB, SLOPTIMIZER_CEILING_MAX_DB));
  const knee = ceiling * 0.72;
  const curve = new Float32Array(new ArrayBuffer(LIMITER_CURVE_SIZE * Float32Array.BYTES_PER_ELEMENT));
  for (let index = 0; index < curve.length; index += 1) {
    const input = index / (curve.length - 1) * 2 - 1;
    const magnitude = Math.abs(input);
    if (magnitude <= knee) {
      curve[index] = input;
      continue;
    }
    const remaining = (1 - magnitude) / (1 - knee);
    const exponent = (1 - knee) / Math.max(ceiling - knee, Number.EPSILON);
    // The power curve meets the identity path with a unity slope, stays at
    // or below it, and flattens into the bounded ceiling without a hard corner.
    const magnitudeOut = ceiling - (ceiling - knee) * remaining ** exponent;
    curve[index] = Math.sign(input) * Math.min(ceiling, magnitudeOut);
  }
  return curve;
}

export function createCeilingClampCurve(ceilingDb: number): Float32Array<ArrayBuffer> {
  const ceiling = decibelsToGain(clamp(ceilingDb, SLOPTIMIZER_CEILING_MIN_DB, SLOPTIMIZER_CEILING_MAX_DB));
  const curve = new Float32Array(new ArrayBuffer(LIMITER_CURVE_SIZE * Float32Array.BYTES_PER_ELEMENT));
  for (let index = 0; index < curve.length; index += 1) {
    curve[index] = clamp(index / (curve.length - 1) * 2 - 1, -ceiling, ceiling);
  }
  return curve;
}

export function sloptimizerIsTransparent(settings: RafSloptimizerSettings): boolean {
  return settings.density === 0
    && (settings.upwardRatio === 1 || settings.upwardMaximumBoostDb === 0)
    && settings.lowLiftDb === 0
    && settings.midLiftDb === 0
    && settings.highLiftDb === 0
    && settings.ceilingDb === 0;
}

/**
 * Derives the graph's values. Band gains replace the native compressors'
 * hidden makeup with an explicit one that keeps a band at the reference level
 * unchanged, so density squashes without silently turning things up; the
 * limiter's hidden makeup is cancelled outright so the clipper stays a backstop.
 */
export function deriveSloptimizerGraphParameters(
  settings: RafSloptimizerSettings,
  sampleRate: number
): SloptimizerGraphParameters {
  const density = settings.density / 100;
  const speed = settings.speed / 100;
  const threshold = -3 - 29 * density;
  const ratio = 1 + 11 * density;
  const knee = 3 + 17 * density;
  const band = createCompressorCurve(threshold, knee, ratio);
  const bandMakeupDb = SLOPTIMIZER_MAKEUP_REFERENCE_DB - band.outputDb(SLOPTIMIZER_MAKEUP_REFERENCE_DB);
  const bandCompensationDb = bandMakeupDb - band.autoMakeupDb;
  const limiterThreshold = Math.max(-8, settings.ceilingDb - LIMITER_HEADROOM_DB);
  const limiter = createCompressorCurve(limiterThreshold, LIMITER_KNEE_DB, LIMITER_RATIO);
  const transparent = sloptimizerIsTransparent(settings);
  const maximumFrequency = sampleRate * 0.45;
  return {
    crossoverHz: {
      low: Math.min(settings.lowCrossoverHz, maximumFrequency),
      high: Math.min(settings.highCrossoverHz, maximumFrequency)
    },
    threshold,
    ratio,
    knee,
    attack: (30 - 27 * speed) / 1000,
    release: (320 - 250 * speed) / 1000,
    upward: {
      thresholdDb: settings.upwardThresholdDb,
      ratio: settings.upwardRatio,
      maximumBoostDb: settings.upwardMaximumBoostDb,
      speed
    },
    bandGains: [settings.lowLiftDb, settings.midLiftDb, settings.highLiftDb]
      .map((liftDb) => decibelsToGain(liftDb + bandCompensationDb)),
    limiterThreshold,
    limiterRelease: (110 - 55 * speed) / 1000,
    limiterTrim: decibelsToGain(-limiter.autoMakeupDb),
    ceilingDb: settings.ceilingDb,
    dry: transparent ? 1 : 0,
    processed: transparent ? 0 : 1
  };
}

function createBand(
  context: BaseAudioContext,
  stages: ReadonlyArray<readonly [BiquadFilterType, CrossoverEdge]>
): SloptimizerBandNode {
  const upwardInput = context.createGain();
  const upwardBypass = context.createGain();
  const upwardWet = context.createGain();
  upwardBypass.gain.value = 1;
  upwardWet.gain.value = 0;
  return {
    filters: stages.map(([type]) => createCrossoverFilter(context, type)),
    edges: stages.map(([, edge]) => edge),
    upwardInput,
    upwardBypass,
    upwardWet,
    upward: null,
    compressor: context.createDynamicsCompressor(),
    lift: context.createGain()
  };
}

function createCrossoverFilter(context: BaseAudioContext, type: BiquadFilterType): BiquadFilterNode {
  const filter = context.createBiquadFilter();
  filter.type = type;
  filter.Q.value = type === 'allpass' ? ALLPASS_Q : BUTTERWORTH_Q_DB;
  return filter;
}

function connectSequence(nodes: AudioNode[]): void {
  for (let index = 0; index < nodes.length - 1; index += 1) nodes[index].connect(nodes[index + 1]);
}

async function activateUpwardProcessors(node: SloptimizerNode, context: BaseAudioContext): Promise<void> {
  if (!await ensureUpwardWorklet(context) || node.disposed) return;

  for (const band of node.bands) {
    if (node.disposed) return;
    const { upward: parameterData } = deriveSloptimizerGraphParameters(node.latestSettings, context.sampleRate);
    let upward: AudioWorkletNode | null = null;
    try {
      upward = new AudioWorkletNode(context, UPWARD_PROCESSOR_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        parameterData
      });
      band.upward = upward;
      node.nodes.push(upward);
      band.upwardInput.connect(upward);
      upward.connect(band.upwardWet);
      band.upwardWet.connect(band.compressor);
      setAudioParam(band.upwardWet.gain, 1, context);
      setAudioParam(band.upwardBypass.gain, 0, context);
    } catch (error) {
      if (upward) disconnectNode(upward);
      console.error('Raf could not construct a Sloptimizer upward-compression stage; using its bypass.', error);
    }
  }
}

function ensureUpwardWorklet(context: BaseAudioContext): Promise<boolean> {
  const cached = upwardWorkletLoads.get(context);
  if (cached) return cached;
  if (!('audioWorklet' in context) || typeof AudioWorkletNode === 'undefined') return Promise.resolve(false);

  const worklet = (context as AudioContext).audioWorklet;
  const load = worklet.addModule(UPWARD_WORKLET_URL)
    .then(() => true)
    .catch((error) => {
      console.error('Raf could not load the Sloptimizer upward-compression worklet; using its bypass.', error);
      return false;
    });
  upwardWorkletLoads.set(context, load);
  return load;
}

function applySloptimizerParameters(
  node: SloptimizerNode,
  settings: RafSloptimizerSettings,
  context: BaseAudioContext,
  ramp: boolean,
  previousSettings?: RafSloptimizerSettings
): void {
  const next = deriveSloptimizerGraphParameters(settings, context.sampleRate);
  const previous = previousSettings ? deriveSloptimizerGraphParameters(previousSettings, context.sampleRate) : null;
  const set = (parameter: AudioParam | undefined, value: number, previousValue: number | undefined) => {
    if (!parameter || previousValue === value) return;
    if (ramp) setAudioParam(parameter, value, context);
    else parameter.value = value;
  };

  const setCrossovers = (filters: BiquadFilterNode[], edges: CrossoverEdge[]) => filters.forEach((filter, index) => {
    set(filter.frequency, next.crossoverHz[edges[index]], previous?.crossoverHz[edges[index]]);
  });
  setCrossovers(node.alignedDryFilters, node.alignedDryEdges);
  node.bands.forEach((band, index) => {
    setCrossovers(band.filters, band.edges);
    set(band.compressor.threshold, next.threshold, previous?.threshold);
    set(band.compressor.ratio, next.ratio, previous?.ratio);
    set(band.compressor.knee, next.knee, previous?.knee);
    set(band.compressor.attack, next.attack, previous?.attack);
    set(band.compressor.release, next.release, previous?.release);
    for (const [name, value] of Object.entries(next.upward) as Array<[keyof typeof next.upward, number]>) {
      set(band.upward?.parameters.get(name), value, previous?.upward[name]);
    }
    set(band.lift.gain, next.bandGains[index], previous?.bandGains[index]);
  });

  set(node.limiter.threshold, next.limiterThreshold, previous?.limiterThreshold);
  set(node.limiter.release, next.limiterRelease, previous?.limiterRelease);
  set(node.limiterTrim.gain, next.limiterTrim, previous?.limiterTrim);
  if (next.ceilingDb !== previous?.ceilingDb) {
    node.saturator.curve = createSafeLimiterCurve(next.ceilingDb);
    node.ceilingClamp.curve = createCeilingClampCurve(next.ceilingDb);
  }
  set(node.dry.gain, next.dry, previous?.dry);
  set(node.processed.gain, next.processed, previous?.processed);
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
