import type { RafPitchQuality, RafPitchSettings } from '$lib/types';
import { disconnectNode, setAudioParam, type RafEffectNode } from './shared';

export const PITCH_SEMITONES_MIN = -12;
export const PITCH_SEMITONES_MAX = 12;
export const PITCH_CENTS_MIN = -50;
export const PITCH_CENTS_MAX = 50;
export const PITCH_SHARPNESS_MIN = 0;
export const PITCH_SHARPNESS_MAX = 100;
export const PITCH_DEFAULT_SHARPNESS = 50;
export const PITCH_DEFAULT_QUALITY: RafPitchQuality = 'high-quality';

// Fixed worklet latency in samples per quality (windowSize / 2 * (1 + max
// ratio) plus resampler reach and render-quantum slack; see the worklet).
export const PITCH_LATENCY_FRAMES: Record<RafPitchQuality, number> = {
  'low-latency': 3356,
  'high-quality': 6428
};

const PITCH_PROCESSOR = 'raf-pitch';
const PITCH_WORKLET_URL = '/raf-pitch.worklet.js';

const pitchWorkletLoads = new WeakMap<BaseAudioContext, Promise<boolean>>();

interface PitchNode extends RafEffectNode {
  input: GainNode;
  output: GainNode;
  worklet: AudioWorkletNode | null;
  pitchParam: AudioParam | null;
  nodes: AudioNode[];
  latestSettings: RafPitchSettings;
  disposed: boolean;
  ready: Promise<void>;
  /** Samples the wet path lags its input once the worklet is active. */
  latencyFrames: number;
}

export function isRafPitchQuality(value: unknown): value is RafPitchQuality {
  return value === 'low-latency' || value === 'high-quality';
}

/** Combined shift in semitones, clamped to the one-octave range the worklet supports. */
export function pitchShiftSemitones(settings: Pick<RafPitchSettings, 'semitones' | 'cents'>): number {
  return clamp(settings.semitones + settings.cents / 100, PITCH_SEMITONES_MIN, PITCH_SEMITONES_MAX);
}

export function semitoneToFactor(semitones: number): number {
  return 2 ** (clamp(semitones, PITCH_SEMITONES_MIN, PITCH_SEMITONES_MAX) / 12);
}

export function createPitchNode(context: BaseAudioContext, settings: RafPitchSettings): PitchNode {
  const input = context.createGain();
  const output = context.createGain();
  // The dry path keeps the rack live while the worklet module loads.
  input.connect(output);
  const node: PitchNode = {
    input,
    output,
    worklet: null,
    pitchParam: null,
    nodes: [input, output],
    latestSettings: settings,
    disposed: false,
    ready: Promise.resolve(),
    latencyFrames: 0
  };
  node.ready = activatePitchProcessor(node, context);
  return node;
}

export function updatePitchNode(
  node: PitchNode,
  settings: RafPitchSettings,
  context: BaseAudioContext,
  previousSettings?: RafPitchSettings
): void {
  const previous = previousSettings ?? node.latestSettings;
  node.latestSettings = settings;
  const worklet = node.worklet;
  if (!worklet) return;

  if (pitchShiftSemitones(previous) !== pitchShiftSemitones(settings) && node.pitchParam) {
    setAudioParam(node.pitchParam, semitoneToFactor(pitchShiftSemitones(settings)), context);
  }
  // Structural parameters are read per render quantum and never ramped.
  if (previous.quality !== settings.quality) {
    setParamInstant(worklet.parameters.get('quality'), qualityValue(settings.quality));
    node.latencyFrames = PITCH_LATENCY_FRAMES[settings.quality];
  }
  if (previous.sharpness !== settings.sharpness) {
    setParamInstant(worklet.parameters.get('sharpness'), sharpnessValue(settings.sharpness));
  }
  if (previous.preserveFormants !== settings.preserveFormants) {
    setParamInstant(worklet.parameters.get('formants'), settings.preserveFormants ? 1 : 0);
  }
}

export function disposePitchNode(node: PitchNode): void {
  node.disposed = true;
  node.nodes.forEach(disconnectNode);
}

async function activatePitchProcessor(node: PitchNode, context: BaseAudioContext): Promise<void> {
  if (!await ensurePitchWorklet(context) || node.disposed) return;

  let worklet: AudioWorkletNode | null = null;
  try {
    const settings = node.latestSettings;
    worklet = new AudioWorkletNode(context, PITCH_PROCESSOR, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      parameterData: {
        pitch: semitoneToFactor(pitchShiftSemitones(settings)),
        quality: qualityValue(settings.quality),
        sharpness: sharpnessValue(settings.sharpness),
        formants: settings.preserveFormants ? 1 : 0
      }
    });
    node.input.disconnect(node.output);
    node.worklet = worklet;
    node.pitchParam = worklet.parameters.get('pitch') ?? null;
    node.latencyFrames = PITCH_LATENCY_FRAMES[settings.quality];
    node.nodes.push(worklet);
    node.input.connect(worklet);
    worklet.connect(node.output);
  } catch (error) {
    if (worklet) disconnectNode(worklet);
    console.error('Raf could not construct the Pitch effect; using its dry path.', error);
  }
}

function ensurePitchWorklet(context: BaseAudioContext): Promise<boolean> {
  const cached = pitchWorkletLoads.get(context);
  if (cached) return cached;
  if (!('audioWorklet' in context) || typeof AudioWorkletNode === 'undefined') return Promise.resolve(false);

  const load = (context as AudioContext).audioWorklet.addModule(PITCH_WORKLET_URL)
    .then(() => true)
    .catch((error) => {
      console.error('Raf could not load the Pitch worklet; using its dry path.', error);
      return false;
    });
  pitchWorkletLoads.set(context, load);
  return load;
}

function qualityValue(quality: RafPitchQuality): number {
  return quality === 'low-latency' ? 0 : 1;
}

function sharpnessValue(sharpness: number): number {
  return clamp(sharpness, PITCH_SHARPNESS_MIN, PITCH_SHARPNESS_MAX) / 100;
}

function setParamInstant(parameter: AudioParam | null | undefined, value: number): void {
  if (parameter) parameter.value = value;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
