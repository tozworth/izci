import { RAF_EFFECT_REGISTRY, type RafEffectDefinition } from '$lib/services/raf-effect-registry';
import { RAF_PARAMETER_RAMP_SECONDS, disconnectNode, setAudioParam, type RafEffectNode } from '$lib/services/raf-effects/shared';
import { rafSettings } from '$lib/stores/raf-settings';
import { playbackSettings } from '$lib/stores/playback-settings';
import { publishRafMeter } from '$lib/services/raf-meter';
import type { TransitionEnvelope } from '$lib/services/transition-envelope';
import type { RafEffectSettings, RafEffectType, RafRackSettings } from '$lib/types';
import type { Unsubscriber } from 'svelte/store';

interface LiveEffect {
  settings: RafEffectSettings;
  definition: RafEffectDefinition;
  processor: RafEffectNode | null;
  nodes: AudioNode[];
  dryDelay: DelayNode;
  dryLatencyFrames: number;
  /** Bypass path: the plain input, delayed to the wet path's latency. */
  dryGain: GainNode;
  /** Partial-mix dry path: the processor's phase-aligned dry, when it has one. */
  mixDryGain: GainNode;
  wetGain: GainNode;
  wetConnected: boolean;
  disconnectTimer: ReturnType<typeof setTimeout> | null;
}

interface LiveChain {
  input: GainNode;
  outputGain: GainNode;
  effects: LiveEffect[];
  connected: boolean;
}

const GRAPH_CROSSFADE_SECONDS = 0.02;
// Covers Auto Amp's longest lookahead and Pitch's high-quality latency.
const MAXIMUM_DRY_COMPENSATION_SECONDS = 0.5;
const DRY_COMPENSATION_RAMP_SECONDS = 0.05;
// Bounds the pre-chain fade normalization once a fade has reached near-silence.
const MINIMUM_TRANSITION_LEVEL = 1e-3;
// Short enough to read as a cut on pause, long enough not to click.
const PAUSE_GATE_RAMP_SECONDS = 0.03;

export class RafEngine {
  readonly input: GainNode;
  readonly output: GainNode;

  #dryGain: GainNode;
  #fadeNormalize: GainNode;
  #fadeRestore: GainNode;
  #inputAnalyser: AnalyserNode;
  #outputAnalyser: AnalyserNode;
  #inputMeterSamples: Float32Array<ArrayBuffer>;
  #outputMeterSamples: Float32Array<ArrayBuffer>;
  #meterTimer: ReturnType<typeof setInterval>;
  #activeChain: LiveChain | null = null;
  #settings: RafRackSettings | null = null;
  #unsubscribers: Unsubscriber[];
  #featureEnabled = false;
  #keepActiveAfterPause = true;
  #transportPaused = false;
  #bypassedEffectTypes = new Set<RafEffectType>();
  #disposeTimers = new Set<ReturnType<typeof setTimeout>>();
  #activeChainDisconnectTimer: ReturnType<typeof setTimeout> | null = null;
  #destroyed = false;

  constructor(readonly context: BaseAudioContext) {
    this.input = context.createGain();
    this.output = context.createGain();
    this.#dryGain = context.createGain();
    this.#fadeNormalize = context.createGain();
    this.#fadeRestore = context.createGain();
    this.#inputAnalyser = context.createAnalyser();
    this.#outputAnalyser = context.createAnalyser();
    this.#inputAnalyser.fftSize = 2048;
    this.#outputAnalyser.fftSize = 2048;
    this.#inputMeterSamples = new Float32Array(
      new ArrayBuffer(this.#inputAnalyser.fftSize * Float32Array.BYTES_PER_ELEMENT)
    );
    this.#outputMeterSamples = new Float32Array(
      new ArrayBuffer(this.#outputAnalyser.fftSize * Float32Array.BYTES_PER_ELEMENT)
    );
    this.input.connect(this.#inputAnalyser);
    this.#inputAnalyser.connect(this.#dryGain);
    this.#dryGain.connect(this.#outputAnalyser);
    this.#outputAnalyser.connect(this.output);
    this.#inputAnalyser.connect(this.#fadeNormalize);
    this.#fadeRestore.connect(this.#outputAnalyser);
    this.#dryGain.gain.value = 1;
    this.#featureEnabled = playbackSettings.getSnapshot().enableRaf;
    this.#keepActiveAfterPause = playbackSettings.getSnapshot().keepRafActiveAfterPause;
    this.#unsubscribers = [
      playbackSettings.subscribe((settings) => {
        this.#featureEnabled = settings.enableRaf;
        this.#setRackEnabled(settings.enableRaf && (this.#settings?.enabled ?? false));
        if (settings.keepRafActiveAfterPause !== this.#keepActiveAfterPause) {
          this.#keepActiveAfterPause = settings.keepRafActiveAfterPause;
          this.#applyPauseGate();
        }
      }),
      rafSettings.subscribe((settings) => this.#applySettings(settings))
    ];
    this.#meterTimer = setInterval(() => this.#publishMeters(), 100);
  }

  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#unsubscribers.forEach((unsubscribe) => unsubscribe());
    clearInterval(this.#meterTimer);
    this.#cancelActiveChainDisconnect();
    for (const timer of this.#disposeTimers) clearTimeout(timer);
    this.#disposeTimers.clear();
    if (this.#activeChain) this.#disposeChain(this.#activeChain);
    disconnectNode(this.input);
    disconnectNode(this.#dryGain);
    disconnectNode(this.#fadeNormalize);
    disconnectNode(this.#fadeRestore);
    disconnectNode(this.#inputAnalyser);
    disconnectNode(this.#outputAnalyser);
    disconnectNode(this.output);
    this.#activeChain = null;
  }

  setBypassedEffectTypes(types: Iterable<RafEffectType>): void {
    const previousTypes = this.#bypassedEffectTypes;
    const nextTypes = new Set(types);
    if (sameSet(previousTypes, nextTypes)) return;
    this.#bypassedEffectTypes = nextTypes;

    for (const effect of this.#activeChain?.effects ?? []) {
      if (previousTypes.has(effect.settings.type) === nextTypes.has(effect.settings.type)) continue;
      const enabled = this.#isEffectEnabled(effect.settings, effect.processor);
      this.#setEffectEnabled(effect, enabled);
    }
  }

  /**
   * Processes the chain at the program's pre-fade level and re-applies the
   * app's transition fade after it, aligned with the chain's latency, so
   * dynamics effects cannot level out pause fades, crossfades, or fade-outs.
   */
  setTransitionEnvelope(envelope: TransitionEnvelope): void {
    if (this.#destroyed) return;
    const startTime = envelope.kind === 'curve' ? envelope.startTime : this.context.currentTime;
    const restoreTime = startTime + this.#chainLatencyFrames() / this.context.sampleRate;
    scheduleTransitionEnvelope(this.#fadeNormalize.gain, envelope, startTime, (level) => 1 / Math.max(level, MINIMUM_TRANSITION_LEVEL));
    scheduleTransitionEnvelope(this.#fadeRestore.gain, envelope, restoreTime, (level) => level);
  }

  /**
   * A pause stops the sources but not the chain, so reverb, delay, and pitch
   * tails ring out on their own. Unless the user keeps Raf active after a
   * pause, the engine output is gated shut until playback resumes.
   */
  setTransportPaused(paused: boolean): void {
    if (this.#destroyed || paused === this.#transportPaused) return;
    this.#transportPaused = paused;
    this.#applyPauseGate();
  }

  #applyPauseGate(): void {
    if (this.#destroyed) return;
    const open = !this.#transportPaused || this.#keepActiveAfterPause;
    setAudioParam(this.output.gain, open ? 1 : 0, this.context, PAUSE_GATE_RAMP_SECONDS);
  }

  #applySettings(settings: RafRackSettings): void {
    if (this.#destroyed) return;
    const previousSettings = this.#settings;
    const topologyChanged = !previousSettings || !sameTopology(previousSettings.effects, settings.effects);
    this.#settings = settings;

    if (topologyChanged) {
      this.#replaceChain(settings);
    } else if (this.#activeChain) {
      settings.effects.forEach((effect, index) => {
        const liveEffect = this.#activeChain!.effects[index];
        if (!sameEffectSettings(liveEffect.settings, effect)) {
          this.#updateEffect(liveEffect, effect);
        }
      });
      if (previousSettings.enabled !== settings.enabled) {
        this.#setRackEnabled(this.#featureEnabled && settings.enabled);
      }
    }
  }

  #replaceChain(settings: RafRackSettings): void {
    const nextChain = this.#createChain(settings.effects);
    const previousChain = this.#activeChain;
    this.#activeChain = nextChain;

    nextChain.outputGain.gain.value = 0;

    const rackEnabled = this.#featureEnabled && settings.enabled;
    if (rackEnabled) this.#connectChain(nextChain);
    const target = rackEnabled ? 1 : 0;
    setAudioParam(nextChain.outputGain.gain, target, this.context, GRAPH_CROSSFADE_SECONDS);
    setAudioParam(this.#dryGain.gain, rackEnabled ? 0 : 1, this.context, GRAPH_CROSSFADE_SECONDS);

    if (previousChain) {
      setAudioParam(previousChain.outputGain.gain, 0, this.context, GRAPH_CROSSFADE_SECONDS);
      const timer = setTimeout(() => {
        this.#disposeTimers.delete(timer);
        this.#disposeChain(previousChain);
      }, GRAPH_CROSSFADE_SECONDS * 1000 + 5);
      this.#disposeTimers.add(timer);
    }
  }

  #createChain(effects: RafEffectSettings[]): LiveChain {
    const input = this.context.createGain();
    const outputGain = this.context.createGain();
    const liveEffects: LiveEffect[] = [];
    let previous: AudioNode = input;

    for (const settings of effects) {
      const liveEffect = this.#createEffect(settings);
      previous.connect(liveEffect.nodes[0]);
      previous = liveEffect.nodes[1];
      liveEffects.push(liveEffect);
    }

    previous.connect(outputGain);
    return { input, outputGain, effects: liveEffects, connected: false };
  }

  #createEffect(settings: RafEffectSettings): LiveEffect {
    const definition = RAF_EFFECT_REGISTRY[settings.type];
    const entry = this.context.createGain();
    const exit = this.context.createGain();
    const dryDelay = this.context.createDelay(MAXIMUM_DRY_COMPENSATION_SECONDS);
    const dryGain = this.context.createGain();
    const mixDryGain = this.context.createGain();
    const wetGain = this.context.createGain();
    let processor: RafEffectNode | null = null;

    dryDelay.delayTime.value = 0;
    entry.connect(dryDelay);
    dryDelay.connect(dryGain);
    dryGain.connect(exit);

    try {
      processor = definition.createNode(this.context, settings);
    } catch (error) {
      console.error(`Raf could not construct effect ${settings.id}; using its dry path.`, error);
    }

    if (processor?.alignedDry) {
      processor.alignedDry.connect(mixDryGain);
      mixDryGain.connect(exit);
    }

    const enabled = this.#isEffectEnabled(settings, processor);
    this.#setDryWetGains({ dryGain, mixDryGain, wetGain, settings, processor }, enabled, false);
    let wetConnected = false;
    if (enabled && processor) {
      entry.connect(processor.input);
      processor.output.connect(wetGain);
      wetGain.connect(exit);
      wetConnected = true;
    }

    const liveEffect: LiveEffect = {
      settings,
      definition,
      processor,
      nodes: [entry, exit, dryDelay, dryGain, mixDryGain, wetGain],
      dryDelay,
      dryLatencyFrames: 0,
      dryGain,
      mixDryGain,
      wetGain,
      wetConnected,
      disconnectTimer: null
    };
    this.#syncDryLatency(liveEffect, false);
    // Worklet-backed effects only know their latency once the worklet is live.
    void processor?.ready?.then(() => {
      if (!this.#destroyed) this.#syncDryLatency(liveEffect, true);
    });
    return liveEffect;
  }

  /** Delays the dry path by the wet path's latency so dry/wet mixes never comb-filter. */
  #syncDryLatency(effect: LiveEffect, ramp: boolean): void {
    const frames = Math.max(0, effect.processor?.latencyFrames ?? 0);
    if (frames === effect.dryLatencyFrames) return;
    effect.dryLatencyFrames = frames;
    const seconds = Math.min(MAXIMUM_DRY_COMPENSATION_SECONDS, frames / this.context.sampleRate);
    if (ramp) setAudioParam(effect.dryDelay.delayTime, seconds, this.context, DRY_COMPENSATION_RAMP_SECONDS);
    else effect.dryDelay.delayTime.value = seconds;
  }

  #chainLatencyFrames(): number {
    return (this.#activeChain?.effects ?? []).reduce((total, effect) => total + effect.dryLatencyFrames, 0);
  }

  #updateEffect(liveEffect: LiveEffect, settings: RafEffectSettings): void {
    const previousSettings = liveEffect.settings;
    if (liveEffect.processor) {
      liveEffect.definition.updateNode(liveEffect.processor, settings, this.context, previousSettings);
    }
    liveEffect.settings = settings;
    this.#syncDryLatency(liveEffect, true);
    const enabled = this.#isEffectEnabled(settings, liveEffect.processor);
    const previouslyEnabled = this.#isEffectEnabled(previousSettings, liveEffect.processor);
    if (enabled !== previouslyEnabled) {
      this.#setEffectEnabled(liveEffect, enabled);
    } else if (previousSettings.dryWet !== settings.dryWet) {
      // Keep the wet path live and only rebalance the dry/wet gains; the
      // bypass crossfade itself is owned by the enabled flag.
      this.#setDryWetGains(liveEffect, enabled, true);
    }
  }

  #isEffectEnabled(settings: RafEffectSettings, processor: RafEffectNode | null): boolean {
    return settings.enabled && processor !== null && !this.#bypassedEffectTypes.has(settings.type);
  }

  #setRackEnabled(enabled: boolean): void {
    this.#cancelActiveChainDisconnect();
    if (enabled && this.#activeChain) this.#connectChain(this.#activeChain);
    setAudioParam(this.#dryGain.gain, enabled ? 0 : 1, this.context);
    if (this.#activeChain) setAudioParam(this.#activeChain.outputGain.gain, enabled ? 1 : 0, this.context);
    if (!enabled && this.#activeChain?.connected) {
      const chain = this.#activeChain;
      this.#activeChainDisconnectTimer = setTimeout(() => {
        this.#activeChainDisconnectTimer = null;
        if (this.#activeChain === chain) this.#disconnectChain(chain);
      }, GRAPH_CROSSFADE_SECONDS * 1000 + 5);
    }
  }

  #disposeChain(chain: LiveChain): void {
    this.#disconnectChain(chain);
    disconnectNode(chain.input);
    disconnectNode(chain.outputGain);
    for (const effect of chain.effects) {
      if (effect.disconnectTimer !== null) clearTimeout(effect.disconnectTimer);
      effect.nodes.forEach(disconnectNode);
      if (effect.processor) effect.definition.disposeNode(effect.processor);
    }
  }

  #connectChain(chain: LiveChain): void {
    if (chain.connected) return;
    this.#fadeNormalize.connect(chain.input);
    chain.outputGain.connect(this.#fadeRestore);
    chain.connected = true;
  }

  #disconnectChain(chain: LiveChain): void {
    if (!chain.connected) return;
    try {
      this.#fadeNormalize.disconnect(chain.input);
      chain.outputGain.disconnect(this.#fadeRestore);
    } catch {
      // A replaced graph can already be detached while its crossfade timer settles.
    }
    chain.connected = false;
  }

  #cancelActiveChainDisconnect(): void {
    if (this.#activeChainDisconnectTimer === null) return;
    clearTimeout(this.#activeChainDisconnectTimer);
    this.#activeChainDisconnectTimer = null;
  }

  #setEffectEnabled(effect: LiveEffect, enabled: boolean): void {
    if (effect.disconnectTimer !== null) {
      clearTimeout(effect.disconnectTimer);
      effect.disconnectTimer = null;
    }

    if (enabled && effect.processor && !effect.wetConnected) {
      effect.nodes[0].connect(effect.processor.input);
      effect.processor.output.connect(effect.wetGain);
      effect.wetGain.connect(effect.nodes[1]);
      effect.wetConnected = true;
    }

    this.#setDryWetGains(effect, enabled, true);

    if (!enabled && effect.processor && effect.wetConnected) {
      effect.disconnectTimer = setTimeout(() => {
        effect.disconnectTimer = null;
        disconnectFrom(effect.nodes[0], effect.processor!.input);
        disconnectFrom(effect.processor!.output, effect.wetGain);
        disconnectFrom(effect.wetGain, effect.nodes[1]);
        effect.wetConnected = false;
      }, RAF_PARAMETER_RAMP_SECONDS * 1000 + 5);
    }
  }

  #setDryWetGains(
    effect: Pick<LiveEffect, 'dryGain' | 'mixDryGain' | 'wetGain' | 'settings' | 'processor'>,
    enabled: boolean,
    ramp: boolean
  ): void {
    const wetRatio = dryWetToRatio(effect.settings.dryWet);
    const aligned = Boolean(effect.processor?.alignedDry);
    const apply = (parameter: AudioParam, value: number) => {
      if (ramp) setAudioParam(parameter, value, this.context);
      else parameter.value = value;
    };
    apply(effect.dryGain.gain, enabled ? (aligned ? 0 : 1 - wetRatio) : 1);
    apply(effect.mixDryGain.gain, enabled && aligned ? 1 - wetRatio : 0);
    apply(effect.wetGain.gain, enabled ? wetRatio : 0);
  }

  #publishMeters(): void {
    this.#inputAnalyser.getFloatTimeDomainData(this.#inputMeterSamples);
    this.#outputAnalyser.getFloatTimeDomainData(this.#outputMeterSamples);
    publishRafMeter(peakDb(this.#inputMeterSamples), peakDb(this.#outputMeterSamples));
  }
}

function scheduleTransitionEnvelope(
  parameter: AudioParam,
  envelope: TransitionEnvelope,
  time: number,
  map: (level: number) => number
): void {
  // Holding keeps any fade still in flight for audio already inside the chain.
  if (typeof parameter.cancelAndHoldAtTime === 'function') parameter.cancelAndHoldAtTime(time);
  else parameter.cancelScheduledValues(time);
  if (envelope.kind === 'constant') parameter.setValueAtTime(map(envelope.value), time);
  else parameter.setValueCurveAtTime(envelope.values.map(map), time, envelope.duration);
}

function peakDb(samples: Float32Array): number {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  return peak > 0 ? 20 * Math.log10(peak) : -60;
}

function dryWetToRatio(dryWet: number): number {
  if (!Number.isFinite(dryWet)) return 1;
  return Math.min(100, Math.max(0, dryWet)) / 100;
}

export function sameTopology(first: RafEffectSettings[], second: RafEffectSettings[]): boolean {
  return first.length === second.length
    && first.every((effect, index) => effect.id === second[index].id && effect.type === second[index].type);
}

export function sameEffectSettings(first: RafEffectSettings, second: RafEffectSettings): boolean {
  if (first.id !== second.id || first.type !== second.type || first.enabled !== second.enabled || first.dryWet !== second.dryWet) return false;

  switch (first.type) {
    case 'auto-amp': {
      const candidate = second as typeof first;
      return first.gainDb === candidate.gainDb
        && first.mode === candidate.mode
        && first.targetDb === candidate.targetDb
        && first.maximumReductionDb === candidate.maximumReductionDb
        && first.maximumBoostDb === candidate.maximumBoostDb
        && first.peakHoldSeconds === candidate.peakHoldSeconds
        && first.recoveryDbPerSecond === candidate.recoveryDbPerSecond
        && first.lookaheadMs === candidate.lookaheadMs;
    }
    case 'graphic-eq': {
      const candidate = second as typeof first;
      return first.preampDb === candidate.preampDb
        && sameArray(first.bandGainsDb, candidate.bandGainsDb);
    }
    case 'stereo-width':
      return first.widthDb === (second as typeof first).widthDb;
    case 'crystalizer': {
      const candidate = second as typeof first;
      return sameArray(first.bandIntensities, candidate.bandIntensities)
        && sameArray(first.bandMuted, candidate.bandMuted)
        && sameArray(first.bandBypassed, candidate.bandBypassed);
    }
    case 'sloptimizer': {
      const candidate = second as typeof first;
      return first.advanced === candidate.advanced
        && first.slop === candidate.slop
        && first.customized === candidate.customized
        && first.lowLiftDb === candidate.lowLiftDb
        && first.midLiftDb === candidate.midLiftDb
        && first.highLiftDb === candidate.highLiftDb
        && first.lowCrossoverHz === candidate.lowCrossoverHz
        && first.highCrossoverHz === candidate.highCrossoverHz
        && first.density === candidate.density
        && first.speed === candidate.speed
        && first.upwardRatio === candidate.upwardRatio
        && first.upwardThresholdDb === candidate.upwardThresholdDb
        && first.upwardMaximumBoostDb === candidate.upwardMaximumBoostDb
        && first.ceilingDb === candidate.ceilingDb
        && first.midSide === candidate.midSide
        && first.sideSlop === candidate.sideSlop;
    }
    case 'reverb': {
      const candidate = second as typeof first;
      return first.mix === candidate.mix
        && first.roomSize === candidate.roomSize
        && first.decaySeconds === candidate.decaySeconds
        && first.preDelayMs === candidate.preDelayMs
        && first.dampingHz === candidate.dampingHz;
    }
    case 'pitch': {
      const candidate = second as typeof first;
      return first.semitones === candidate.semitones
        && first.cents === candidate.cents
        && first.quality === candidate.quality
        && first.sharpness === candidate.sharpness
        && first.preserveFormants === candidate.preserveFormants;
    }
    case 'heat': {
      const candidate = second as typeof first;
      return first.driveDb === candidate.driveDb
        && first.outputDb === candidate.outputDb
        && first.colorDb === candidate.colorDb
        && first.asymmetry === candidate.asymmetry;
    }
  }
}

function sameArray<T>(first: T[], second: T[]): boolean {
  return first.length === second.length && first.every((value, index) => value === second[index]);
}

function sameSet<T>(first: Set<T>, second: Set<T>): boolean {
  return first.size === second.size && [...first].every((value) => second.has(value));
}

function disconnectFrom(source: AudioNode, destination: AudioNode): void {
  try {
    source.disconnect(destination);
  } catch {
    // A chain replacement can dispose either side while a crossfade timer settles.
  }
}
