import type { RafSloptimizerSettings } from '$lib/types';
import { compressorLatencyFrames, createCompressorCurve, waveShaperLatencyFrames } from './compressor-curve';
import { decibelsToGain, disconnectNode, setAudioParam, RAF_PARAMETER_RAMP_SECONDS, type RafEffectNode } from './shared';

export const SLOPTIMIZER_SLOP_MIN = 0;
export const SLOPTIMIZER_SLOP_MAX = 100;
export const SLOPTIMIZER_SIDE_SLOP_DEFAULT = 50;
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
/** The lookahead limiter holds peaks this far under the ceiling; the clipper colors the rest. */
const LIMITER_HEADROOM_DB = 0.5;
const LIMITER_LOOKAHEAD_SECONDS = 0.002;
const SATURATOR_OVERSAMPLE: OverSampleType = '2x';
const LIMITER_CURVE_SIZE = 4097;
const UPWARD_FLOOR_FADE_DB = 6;
const UPWARD_PROCESSOR_NAME = 'raf-upward-compressor';
const UPWARD_WORKLET_URL = '/raf-upward-compressor.worklet.js';
const LIMITER_PROCESSOR_NAME = 'raf-lookahead-limiter';
const LIMITER_WORKLET_URL = '/raf-lookahead-limiter.worklet.js';
const MODE_DISCONNECT_DELAY_MS = RAF_PARAMETER_RAMP_SECONDS * 1000 + 10;
const workletLoads = new Map<string, WeakMap<BaseAudioContext, Promise<boolean>>>();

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

/** The settings one three-band core is driven by. */
type SloptimizerBandSettings = Pick<
  RafSloptimizerSettings,
  'lowLiftDb' | 'midLiftDb' | 'highLiftDb' | 'lowCrossoverHz' | 'highCrossoverHz' | 'density' | 'speed'
  | 'upwardRatio' | 'upwardThresholdDb' | 'upwardMaximumBoostDb'
>;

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

/** A crossover, per-band upward/downward dynamics, and lifts, summed back to one signal. */
interface SloptimizerBandCore {
  input: GainNode;
  output: GainNode;
  bands: SloptimizerBandNode[];
  nodes: AudioNode[];
}

/** Mid/side encode, a mono core per component, and decode back to stereo. */
interface SloptimizerMidSideStage {
  input: GainNode;
  mid: SloptimizerBandCore;
  side: SloptimizerBandCore;
  output: GainNode;
  nodes: AudioNode[];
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
  stereo: SloptimizerBandCore;
  stereoOutput: GainNode;
  stereoConnected: boolean;
  midSide: SloptimizerMidSideStage | null;
  midSideConnected: boolean;
  modeTimer: ReturnType<typeof setTimeout> | null;
  mix: GainNode;
  limiterInput: GainNode;
  limiterBypass: GainNode;
  limiterWet: GainNode;
  limiter: AudioWorkletNode | null;
  saturator: WaveShaperNode;
  ceilingClamp: WaveShaperNode;
  nodes: AudioNode[];
  latestSettings: RafSloptimizerSettings;
  disposed: boolean;
  ready: Promise<void>;
  latencyFrames: number;
}

interface SloptimizerBandParameters {
  crossoverHz: Record<CrossoverEdge, number>;
  threshold: number;
  ratio: number;
  knee: number;
  attack: number;
  release: number;
  upward: Record<'thresholdDb' | 'ratio' | 'maximumBoostDb' | 'speed', number>;
  bandGains: number[];
}

/** Every audio-rate value the graph derives from one settings snapshot. */
interface SloptimizerGraphParameters {
  main: SloptimizerBandParameters;
  side: SloptimizerBandParameters;
  midSide: boolean;
  limiterCeiling: number;
  limiterRelease: number;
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

export function limiterLookaheadFrames(sampleRate: number): number {
  return Math.max(1, Math.round(LIMITER_LOOKAHEAD_SECONDS * sampleRate));
}

/** Fixed lag of the processed path: band compressor lookahead, limiter lookahead, clipper oversampling. */
export function sloptimizerLatencyFrames(sampleRate: number): number {
  return compressorLatencyFrames(sampleRate)
    + limiterLookaheadFrames(sampleRate) - 1
    + waveShaperLatencyFrames(SATURATOR_OVERSAMPLE);
}

export function createSloptimizerNode(
  context: BaseAudioContext,
  settings: RafSloptimizerSettings
): SloptimizerNode {
  const latencyFrames = sloptimizerLatencyFrames(context.sampleRate);
  const latencySeconds = latencyFrames / context.sampleRate;
  const lookaheadSeconds = (limiterLookaheadFrames(context.sampleRate) - 1) / context.sampleRate;
  const input = context.createGain();
  const output = context.createGain();
  const delay = (seconds: number) => {
    const node = context.createDelay(Math.max(seconds, 1 / context.sampleRate));
    node.delayTime.value = seconds;
    return node;
  };
  // The transparent path lags like the processed one so switching never flams.
  const dryDelay = delay(latencySeconds);
  const alignedDryFilters = ALIGNED_DRY_STAGES.map(([type]) => createCrossoverFilter(context, type));
  const alignedDry = delay(latencySeconds);
  const dry = context.createGain();
  const stereo = createBandCore(context);
  const stereoOutput = context.createGain();
  const mix = context.createGain();
  const limiterInput = context.createGain();
  // Until the limiter worklet is live, a matching delay keeps the latency fixed.
  const limiterLookahead = delay(lookaheadSeconds);
  const limiterBypass = context.createGain();
  const limiterWet = context.createGain();
  const limiterSum = context.createGain();
  const saturator = context.createWaveShaper();
  // The oversampled clipper's reconstruction filter can ring past the
  // ceiling when driven hard; a plain clamp after it makes the ceiling exact.
  const ceilingClamp = context.createWaveShaper();
  const processed = context.createGain();
  saturator.oversample = SATURATOR_OVERSAMPLE;
  ceilingClamp.oversample = 'none';
  limiterWet.gain.value = 0;

  connectSequence([input, dryDelay, dry, output]);
  connectSequence([input, ...alignedDryFilters, alignedDry]);
  connectSequence([input, stereo.input]);
  connectSequence([stereo.output, stereoOutput, mix, limiterInput]);
  connectSequence([limiterInput, limiterLookahead, limiterBypass, limiterSum]);
  limiterWet.connect(limiterSum);
  connectSequence([limiterSum, saturator, ceilingClamp, processed, output]);

  const node: SloptimizerNode = {
    input,
    output,
    alignedDry,
    alignedDryFilters,
    alignedDryEdges: ALIGNED_DRY_STAGES.map(([, edge]) => edge),
    dryDelay,
    dry,
    processed,
    stereo,
    stereoOutput,
    stereoConnected: true,
    midSide: null,
    midSideConnected: false,
    modeTimer: null,
    mix,
    limiterInput,
    limiterBypass,
    limiterWet,
    limiter: null,
    saturator,
    ceilingClamp,
    nodes: [
      input,
      output,
      ...alignedDryFilters,
      alignedDry,
      dryDelay,
      dry,
      ...stereo.nodes,
      stereoOutput,
      mix,
      limiterInput,
      limiterLookahead,
      limiterBypass,
      limiterWet,
      limiterSum,
      saturator,
      ceilingClamp,
      processed
    ],
    latestSettings: settings,
    disposed: false,
    ready: Promise.resolve(),
    latencyFrames
  };
  applySloptimizerParameters(node, settings, context, false);
  node.ready = Promise.all([
    activateUpwardStages(node, node.stereo, 'main', context),
    ...(node.midSide ? [
      activateUpwardStages(node, node.midSide.mid, 'main', context),
      activateUpwardStages(node, node.midSide.side, 'side', context)
    ] : []),
    activateLimiter(node, context)
  ]).then(() => undefined);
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
  if (node.modeTimer !== null) clearTimeout(node.modeTimer);
  node.modeTimer = null;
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

/**
 * The side core's macro amount, relative to Slop. Quiet side content gains far
 * more from upward compression than the mid, so equal amounts already widen;
 * measured on program material, about 0.75x Slop keeps the original image
 * (Side slop 0%) and 1.5x widens the side by roughly 5-10 dB (100%).
 */
export function sideSlopAmount(slop: number, sideSlop: number): number {
  const matched = 0.75 * slop;
  const widest = Math.min(SLOPTIMIZER_SLOP_MAX, 1.5 * slop);
  return matched + (widest - matched) * clamp(sideSlop, SLOPTIMIZER_SLOP_MIN, SLOPTIMIZER_SLOP_MAX) / 100;
}

/** The side component's band settings: its own macro amount, sharing the crossovers. */
export function sideBandSettings(settings: RafSloptimizerSettings): SloptimizerBandSettings {
  return { ...settings, ...mapSlopToParameters(sideSlopAmount(settings.slop, settings.sideSlop)) };
}

export function sloptimizerIsTransparent(settings: RafSloptimizerSettings): boolean {
  return bandsAreTransparent(settings)
    && settings.ceilingDb === 0
    && (!settings.midSide || bandsAreTransparent(sideBandSettings(settings)));
}

/**
 * Derives one core's values. Band gains replace the native compressors'
 * hidden makeup with an explicit one that keeps a band at the reference level
 * unchanged, so density squashes without silently turning things up.
 */
export function deriveSloptimizerBandParameters(
  settings: SloptimizerBandSettings,
  sampleRate: number
): SloptimizerBandParameters {
  const density = settings.density / 100;
  const speed = settings.speed / 100;
  const threshold = -3 - 29 * density;
  const ratio = 1 + 11 * density;
  const knee = 3 + 17 * density;
  const band = createCompressorCurve(threshold, knee, ratio);
  const bandMakeupDb = SLOPTIMIZER_MAKEUP_REFERENCE_DB - band.outputDb(SLOPTIMIZER_MAKEUP_REFERENCE_DB);
  const bandCompensationDb = bandMakeupDb - band.autoMakeupDb;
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
      .map((liftDb) => decibelsToGain(liftDb + bandCompensationDb))
  };
}

export function deriveSloptimizerGraphParameters(
  settings: RafSloptimizerSettings,
  sampleRate: number
): SloptimizerGraphParameters {
  const transparent = sloptimizerIsTransparent(settings);
  return {
    main: deriveSloptimizerBandParameters(settings, sampleRate),
    side: deriveSloptimizerBandParameters(sideBandSettings(settings), sampleRate),
    midSide: settings.midSide,
    limiterCeiling: decibelsToGain(settings.ceilingDb - LIMITER_HEADROOM_DB),
    limiterRelease: (110 - 55 * settings.speed / 100) / 1000,
    ceilingDb: settings.ceilingDb,
    dry: transparent ? 1 : 0,
    processed: transparent ? 0 : 1
  };
}

function bandsAreTransparent(settings: SloptimizerBandSettings): boolean {
  return settings.density === 0
    && (settings.upwardRatio === 1 || settings.upwardMaximumBoostDb === 0)
    && settings.lowLiftDb === 0
    && settings.midLiftDb === 0
    && settings.highLiftDb === 0;
}

function createBandCore(context: BaseAudioContext): SloptimizerBandCore {
  const input = context.createGain();
  const output = context.createGain();
  const bands = BAND_STAGES.map((stages) => createBand(context, stages));
  for (const band of bands) {
    input.connect(band.filters[0]);
    connectSequence([...band.filters, band.upwardInput]);
    band.upwardInput.connect(band.upwardBypass);
    band.upwardBypass.connect(band.compressor);
    connectSequence([band.compressor, band.lift, output]);
  }
  return {
    input,
    output,
    bands,
    nodes: [
      input,
      output,
      ...bands.flatMap((band) => [
        ...band.filters,
        band.upwardInput,
        band.upwardBypass,
        band.upwardWet,
        band.compressor,
        band.lift
      ])
    ]
  };
}

function createMidSideStage(context: BaseAudioContext): SloptimizerMidSideStage {
  // Up-mix explicitly so a mono source encodes as pure mid instead of left-only.
  const input = context.createGain();
  input.channelCount = 2;
  input.channelCountMode = 'explicit';
  input.channelInterpretation = 'speakers';
  const splitter = context.createChannelSplitter(2);
  const coefficient = (value: number) => {
    const gain = context.createGain();
    gain.gain.value = value;
    return gain;
  };
  // M = (L + R) / 2, S = (L - R) / 2; L = M + S, R = M - S.
  const leftToMid = coefficient(0.5);
  const rightToMid = coefficient(0.5);
  const leftToSide = coefficient(0.5);
  const rightToSide = coefficient(-0.5);
  const sideInvert = coefficient(-1);
  const mid = createBandCore(context);
  const side = createBandCore(context);
  const merger = context.createChannelMerger(2);
  const output = context.createGain();
  output.gain.value = 0;

  input.connect(splitter);
  splitter.connect(leftToMid, 0);
  splitter.connect(rightToMid, 1);
  splitter.connect(leftToSide, 0);
  splitter.connect(rightToSide, 1);
  leftToMid.connect(mid.input);
  rightToMid.connect(mid.input);
  leftToSide.connect(side.input);
  rightToSide.connect(side.input);
  mid.output.connect(merger, 0, 0);
  mid.output.connect(merger, 0, 1);
  side.output.connect(merger, 0, 0);
  side.output.connect(sideInvert);
  sideInvert.connect(merger, 0, 1);
  merger.connect(output);

  return {
    input,
    mid,
    side,
    output,
    nodes: [
      input,
      splitter,
      leftToMid,
      rightToMid,
      leftToSide,
      rightToSide,
      sideInvert,
      merger,
      output,
      ...mid.nodes,
      ...side.nodes
    ]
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

async function activateUpwardStages(
  node: SloptimizerNode,
  core: SloptimizerBandCore,
  component: 'main' | 'side',
  context: BaseAudioContext
): Promise<void> {
  if (!await ensureWorklet(context, UPWARD_WORKLET_URL) || node.disposed) return;

  for (const band of core.bands) {
    if (node.disposed) return;
    const { upward: parameterData } = deriveSloptimizerGraphParameters(node.latestSettings, context.sampleRate)[component];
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

async function activateLimiter(node: SloptimizerNode, context: BaseAudioContext): Promise<void> {
  if (!await ensureWorklet(context, LIMITER_WORKLET_URL) || node.disposed) return;
  const graph = deriveSloptimizerGraphParameters(node.latestSettings, context.sampleRate);
  let limiter: AudioWorkletNode | null = null;
  try {
    limiter = new AudioWorkletNode(context, LIMITER_PROCESSOR_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      processorOptions: { lookaheadFrames: limiterLookaheadFrames(context.sampleRate) },
      parameterData: { ceiling: graph.limiterCeiling, releaseSeconds: graph.limiterRelease }
    });
    node.limiter = limiter;
    node.nodes.push(limiter);
    node.limiterInput.connect(limiter);
    limiter.connect(node.limiterWet);
    setAudioParam(node.limiterWet.gain, 1, context);
    setAudioParam(node.limiterBypass.gain, 0, context);
  } catch (error) {
    if (limiter) disconnectNode(limiter);
    console.error('Raf could not construct the Sloptimizer limiter; using its clipper alone.', error);
  }
}

function ensureWorklet(context: BaseAudioContext, url: string): Promise<boolean> {
  let loads = workletLoads.get(url);
  if (!loads) {
    loads = new WeakMap();
    workletLoads.set(url, loads);
  }
  const cached = loads.get(context);
  if (cached) return cached;
  if (!('audioWorklet' in context) || typeof AudioWorkletNode === 'undefined') return Promise.resolve(false);

  const load = (context as AudioContext).audioWorklet.addModule(url)
    .then(() => true)
    .catch((error) => {
      console.error(`Raf could not load the Sloptimizer worklet ${url}; using its bypass.`, error);
      return false;
    });
  loads.set(context, load);
  return load;
}

type ParameterSetter = (parameter: AudioParam | undefined, value: number, previousValue: number | undefined) => void;

function applyBandCore(
  core: SloptimizerBandCore,
  next: SloptimizerBandParameters,
  previous: SloptimizerBandParameters | undefined,
  set: ParameterSetter
): void {
  core.bands.forEach((band, index) => {
    band.filters.forEach((filter, filterIndex) => {
      const edge = band.edges[filterIndex];
      set(filter.frequency, next.crossoverHz[edge], previous?.crossoverHz[edge]);
    });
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
  const set: ParameterSetter = (parameter, value, previousValue) => {
    if (!parameter || previousValue === value) return;
    if (ramp) setAudioParam(parameter, value, context);
    else parameter.value = value;
  };
  const setFresh: ParameterSetter = (parameter, value) => {
    if (parameter) parameter.value = value;
  };

  node.alignedDryFilters.forEach((filter, index) => {
    const edge = node.alignedDryEdges[index];
    set(filter.frequency, next.main.crossoverHz[edge], previous?.main.crossoverHz[edge]);
  });
  applyBandCore(node.stereo, next.main, previous?.main, set);
  if (next.midSide && !node.midSide) {
    // Built on first use; a fresh stage takes every value without ramps.
    node.midSide = createMidSideStage(context);
    node.nodes.push(...node.midSide.nodes);
    node.midSide.output.connect(node.mix);
    applyBandCore(node.midSide.mid, next.main, undefined, setFresh);
    applyBandCore(node.midSide.side, next.side, undefined, setFresh);
    if (ramp) {
      void activateUpwardStages(node, node.midSide.mid, 'main', context);
      void activateUpwardStages(node, node.midSide.side, 'side', context);
    }
  } else if (node.midSide) {
    applyBandCore(node.midSide.mid, next.main, previous?.main, set);
    applyBandCore(node.midSide.side, next.side, previous?.side, set);
  }
  if (previous?.midSide !== next.midSide) applyMode(node, next.midSide, context, ramp);

  set(node.limiter?.parameters.get('ceiling'), next.limiterCeiling, previous?.limiterCeiling);
  set(node.limiter?.parameters.get('releaseSeconds'), next.limiterRelease, previous?.limiterRelease);
  if (next.ceilingDb !== previous?.ceilingDb) {
    node.saturator.curve = createSafeLimiterCurve(next.ceilingDb);
    node.ceilingClamp.curve = createCeilingClampCurve(next.ceilingDb);
  }
  set(node.dry.gain, next.dry, previous?.dry);
  set(node.processed.gain, next.processed, previous?.processed);
}

/** Crossfades between the stereo core and the mid/side stage, detaching the idle one's input. */
function applyMode(node: SloptimizerNode, midSide: boolean, context: BaseAudioContext, ramp: boolean): void {
  if (node.modeTimer !== null) {
    clearTimeout(node.modeTimer);
    node.modeTimer = null;
  }
  const stage = node.midSide;
  if (midSide && stage && !node.midSideConnected) {
    node.input.connect(stage.input);
    node.midSideConnected = true;
  }
  if (!midSide && !node.stereoConnected) {
    node.input.connect(node.stereo.input);
    node.stereoConnected = true;
  }
  const apply = (parameter: AudioParam, value: number) => {
    if (ramp) setAudioParam(parameter, value, context);
    else parameter.value = value;
  };
  apply(node.stereoOutput.gain, midSide ? 0 : 1);
  if (stage) apply(stage.output.gain, midSide ? 1 : 0);

  const detach = () => {
    node.modeTimer = null;
    if (node.disposed) return;
    if (midSide && node.stereoConnected) {
      disconnectFrom(node.input, node.stereo.input);
      node.stereoConnected = false;
    }
    if (!midSide && stage && node.midSideConnected) {
      disconnectFrom(node.input, stage.input);
      node.midSideConnected = false;
    }
  };
  if (ramp) node.modeTimer = setTimeout(detach, MODE_DISCONNECT_DELAY_MS);
  else detach();
}

function disconnectFrom(source: AudioNode, destination: AudioNode): void {
  try {
    source.disconnect(destination);
  } catch {
    // Already detached.
  }
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
