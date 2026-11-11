// Realtime pitch shifter for the Raf rack.
//
// Pitch shifting is done as resample-then-stretch, entirely inside one
// fixed-latency stream:
//
// 1. A windowed-sinc resampler reads the input at `ratio` samples per output
//    sample, producing a "z" stream whose pitch is already shifted but whose
//    duration is wrong. Upward shifts lower the kernel cutoff, so nothing
//    above the new Nyquist folds back.
// 2. A phase vocoder takes analysis frames from z at hop H / ratio and places
//    them in the output at hop H. Each output frame is centred on the same
//    input time as its analysis frame, so the output stays in lockstep with
//    the input and the latency is constant.
//
// Because the vocoder only stretches (no bins are moved), every frequency is
// treated uniformly and transients can be kept sharp:
//
// - Zero-phase frames on a 2x zero-padded FFT: the window centre sits at
//   index 0, so a region's phase slope across bins is its time offset from
//   the centre, and linear-phase delays have room to move content without
//   wrapping around.
// - Identity phase locking: each spectral peak region shares one phase
//   rotation, propagated as rot += (H - Ha) * omega. All channels share it
//   too, so the stereo image and inter-channel phase survive exactly. At unity
//   ratio the rotation is zero and the input is reconstructed exactly.
// - Sharpness: a region whose energy jumps between frames is re-anchored to a
//   linear-phase delay that puts its content exactly where the stretch should
//   (rot(k) = k * (ratio - 1) * phaseSlope). Since that is a pure delay, the
//   regions of a transient line up again instead of smearing over the
//   window. Higher sharpness re-anchors on smaller energy rises.
// - Formant preservation: a cepstrally smoothed envelope of the analysis
//   frame re-weights each bin by env(ratio * k) / env(k), undoing the
//   resampler's formant shift.
//
// Latency is fixed at windowSize / 2 * (1 + MAX_RATIO) plus the kernel reach,
// so changing the pitch never moves the output in time.

const MIN_RATIO = 0.5;
const MAX_RATIO = 2;
const QUALITY_PRESETS = [
  { window: 2048, overlap: 8 }, // low latency
  { window: 4096, overlap: 8 } // high quality
];
const OVERSAMPLE = 2;
const KERNEL_ZEROS = 12; // sinc zero crossings per side at full bandwidth
const KERNEL_RESOLUTION = 512; // table entries per zero crossing
const KERNEL_BETA = 9;
const ENVELOPE_BINS = 512;
const ENVELOPE_QUEFRENCY_SECONDS = 0.0014;
const FORMANT_MAX_BOOST = Math.log(10 ** (12 / 20));
const FORMANT_MAX_CUT = Math.log(10 ** (-24 / 20));
const SILENCE_POWER = 1e-20;
const HOLD_CHANGE_DB = 1.5;
const PENDING_CAPACITY = 16;
const TWO_PI = 2 * Math.PI;

const KERNEL = createKernel();

function createKernel() {
  const length = KERNEL_ZEROS * KERNEL_RESOLUTION + 2;
  const table = new Float32Array(length);
  const normalizer = besselI0(KERNEL_BETA);
  for (let index = 0; index < length; index += 1) {
    const position = index / KERNEL_RESOLUTION;
    if (position >= KERNEL_ZEROS) continue;
    const sinc = position === 0 ? 1 : Math.sin(Math.PI * position) / (Math.PI * position);
    const fraction = position / KERNEL_ZEROS;
    table[index] = sinc * besselI0(KERNEL_BETA * Math.sqrt(1 - fraction * fraction)) / normalizer;
  }
  return table;
}

function besselI0(value) {
  let sum = 1;
  let term = 1;
  const quarter = (value * value) / 4;
  for (let index = 1; index < 50; index += 1) {
    term *= quarter / (index * index);
    sum += term;
    if (term < sum * 1e-12) break;
  }
  return sum;
}

class Fft {
  constructor(size) {
    this.size = size;
    this.cos = new Float64Array(size / 2);
    this.sin = new Float64Array(size / 2);
    for (let index = 0; index < size / 2; index += 1) {
      this.cos[index] = Math.cos((TWO_PI * index) / size);
      this.sin[index] = Math.sin((TWO_PI * index) / size);
    }
    this.reverse = new Uint32Array(size);
    const bits = Math.log2(size);
    for (let index = 0; index < size; index += 1) {
      let reversed = 0;
      for (let bit = 0; bit < bits; bit += 1) reversed = (reversed << 1) | ((index >> bit) & 1);
      this.reverse[index] = reversed;
    }
  }

  // In place and unnormalized; the inverse uses conjugate twiddles.
  transform(re, im, inverse) {
    const { size, reverse, cos, sin } = this;
    for (let index = 0; index < size; index += 1) {
      const target = reverse[index];
      if (index < target) {
        let swap = re[index]; re[index] = re[target]; re[target] = swap;
        swap = im[index]; im[index] = im[target]; im[target] = swap;
      }
    }
    const sign = inverse ? 1 : -1;
    for (let length = 2; length <= size; length <<= 1) {
      const half = length >> 1;
      const step = size / length;
      for (let start = 0; start < size; start += length) {
        for (let offset = 0, table = 0; offset < half; offset += 1, table += step) {
          const twiddleReal = cos[table];
          const twiddleImag = sign * sin[table];
          const even = start + offset;
          const odd = even + half;
          const oddReal = re[odd] * twiddleReal - im[odd] * twiddleImag;
          const oddImag = re[odd] * twiddleImag + im[odd] * twiddleReal;
          re[odd] = re[even] - oddReal;
          im[odd] = im[even] - oddImag;
          re[even] += oddReal;
          im[even] += oddImag;
        }
      }
    }
  }
}

function nextPowerOfTwo(value) {
  return 2 ** Math.ceil(Math.log2(value));
}

function createConfig(qualityIndex, sampleRateValue) {
  const preset = QUALITY_PRESETS[qualityIndex];
  const windowSize = preset.window;
  const fftSize = windowSize * OVERSAMPLE;
  const hop = windowSize / preset.overlap;
  const analysis = new Float64Array(windowSize);
  for (let index = 0; index < windowSize; index += 1) {
    analysis[index] = 0.5 - 0.5 * Math.cos((TWO_PI * index) / windowSize);
  }
  // Hann x Hann overlap-adds to a constant; fold it and the inverse FFT
  // scale into the synthesis window.
  let overlapSum = 0;
  for (let index = 0; index < windowSize; index += hop) overlapSum += analysis[index] * analysis[index];
  const synthesis = new Float64Array(windowSize);
  for (let index = 0; index < windowSize; index += 1) {
    synthesis[index] = analysis[index] / (overlapSum * fftSize);
  }
  // The kernel reaches KERNEL_ZEROS * MAX_RATIO input samples at the lowest
  // cutoff; the last frame of an output sample needs z up to half a window
  // past its centre, i.e. MAX_RATIO * windowSize / 2 input samples.
  const kernelReach = Math.ceil(KERNEL_ZEROS * MAX_RATIO) + 2;
  // Two extra render quanta cover synthesis running one quantum after
  // analysis.
  const latency = Math.ceil((windowSize / 2) * (1 + MAX_RATIO)) + kernelReach + 2 + 256;
  const inputLength = nextPowerOfTwo(latency * 2 + 256);
  const zLength = nextPowerOfTwo(Math.ceil((latency + windowSize) / MIN_RATIO) * 2);
  const outputLength = nextPowerOfTwo(latency + windowSize + 256);
  return {
    quality: qualityIndex,
    windowSize,
    fftSize,
    hop,
    half: fftSize / 2,
    analysis,
    synthesis,
    fft: new Fft(fftSize),
    latency,
    inputMask: inputLength - 1,
    inputLength,
    zMask: zLength - 1,
    zLength,
    outputMask: outputLength - 1,
    outputLength,
    envelopeStride: fftSize / 2 / ENVELOPE_BINS,
    envelopeFft: new Fft(ENVELOPE_BINS * 2),
    liftering: Math.max(4, Math.round(ENVELOPE_QUEFRENCY_SECONDS * sampleRateValue))
  };
}

function createChannel(config) {
  const bins = config.half + 1;
  return {
    input: new Float32Array(config.inputLength),
    z: new Float32Array(config.zLength),
    output: new Float64Array(config.outputLength),
    re: new Float64Array(bins),
    im: new Float64Array(bins),
    previousRe: new Float64Array(bins),
    previousIm: new Float64Array(bins),
    outRe: new Float64Array(bins),
    outIm: new Float64Array(bins)
  };
}

class RafPitchProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'pitch', defaultValue: 1, minValue: MIN_RATIO, maxValue: MAX_RATIO, automationRate: 'k-rate' },
      { name: 'quality', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'sharpness', defaultValue: 0.5, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'formants', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ];
  }

  constructor() {
    super();
    this.config = null;
    this.channels = [];
  }

  configure(qualityIndex, channelCount) {
    if (this.config && this.config.quality === qualityIndex && this.channels.length === channelCount) return;
    const config = createConfig(qualityIndex, typeof sampleRate === 'number' ? sampleRate : 48_000);
    const bins = config.half + 1;
    this.config = config;
    this.channels = Array.from({ length: channelCount }, () => createChannel(config));
    this.bufferRe = new Float64Array(config.fftSize);
    this.bufferIm = new Float64Array(config.fftSize);
    this.power = new Float64Array(bins);
    this.previousPower = new Float64Array(bins);
    this.background = new Float64Array(bins);
    this.anchors = new Float64Array(bins);
    this.previousAnchors = new Float64Array(bins);
    this.rotation = new Float64Array(bins);
    this.previousRotation = new Float64Array(bins);
    this.regionLow = new Int32Array(bins);
    this.regionHigh = new Int32Array(bins);
    this.regionPeak = new Int32Array(bins);
    this.regionRotation = new Float64Array(bins);
    this.regionAnchor = new Float64Array(bins);
    this.regionDelay = new Float64Array(bins);
    this.logEnvelope = new Float64Array(bins);
    this.envelopeRe = new Float64Array(ENVELOPE_BINS * 2);
    this.envelopeIm = new Float64Array(ENVELOPE_BINS * 2);
    this.inputCount = 0; // input samples received
    this.zCount = 0; // z samples produced
    // Frames start half a window before the stream so its first samples get
    // the full overlap-add; their z (and input) before time 0 is silence.
    const firstCentre = -(config.windowSize / 2 - config.hop);
    this.zPosition = firstCentre; // input position of the next z sample
    this.nextCentre = firstCentre; // input/output time of the next frame centre
    // Frames waiting for their z window: z centre, output centre, ratio.
    this.pendingZ = new Float64Array(PENDING_CAPACITY);
    this.pendingCentre = new Float64Array(PENDING_CAPACITY);
    this.pendingRatio = new Float64Array(PENDING_CAPACITY);
    this.pendingHead = 0;
    this.pendingCount = 0;
    this.previousFrameZ = -1;
    this.synthesisPending = false;
    this.synthesisCentre = 0;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0] ?? [];
    const output = outputs[0];
    const frameCount = output?.[0]?.length ?? 0;
    if (frameCount === 0) return true;

    const quality = (parameters.quality?.[0] ?? 1) >= 0.5 ? 1 : 0;
    const channelCount = Math.max(1, output.length);
    this.configure(quality, channelCount);
    const config = this.config;

    const ratio = clamp(parameters.pitch?.[0] ?? 1, MIN_RATIO, MAX_RATIO);
    const sharpness = clamp(parameters.sharpness?.[0] ?? 0.5, 0, 1);
    const formants = (parameters.formants?.[0] ?? 0) >= 0.5;

    for (let channel = 0; channel < channelCount; channel += 1) {
      const ring = this.channels[channel].input;
      // A mono input feeding a stereo output is upmixed by duplication.
      const source = input[channel] ?? input[0];
      for (let frame = 0; frame < frameCount; frame += 1) {
        ring[(this.inputCount + frame) & config.inputMask] = source ? source[frame] : 0;
      }
    }
    this.inputCount += frameCount;

    this.resample(ratio);
    // A frame is split over two render quanta (analysis, then synthesis) to
    // halve the worst-case cost of any one quantum; a backlog catches up.
    let worked = false;
    if (this.synthesisPending) {
      this.synthesize(this.synthesisCentre);
      this.synthesisPending = false;
      worked = true;
    }
    while (this.pendingCount > 0 && this.pendingZ[this.pendingHead] + config.windowSize / 2 <= this.zCount) {
      if (worked && this.pendingCount < 2) break;
      const head = this.pendingHead;
      this.pendingHead = (head + 1) % PENDING_CAPACITY;
      this.pendingCount -= 1;
      if (this.synthesisPending) {
        this.synthesize(this.synthesisCentre);
        this.synthesisPending = false;
      }
      this.analyzeFrame(this.pendingZ[head], this.pendingCentre[head], this.pendingRatio[head], sharpness, formants);
      worked = true;
    }

    // Output runs a fixed latency behind the input. Read slots are cleared so
    // the ring can be reused by later frames.
    const outputStart = this.inputCount - frameCount - config.latency;
    for (let channel = 0; channel < channelCount; channel += 1) {
      const ring = this.channels[channel].output;
      const target = output[channel];
      for (let frame = 0; frame < frameCount; frame += 1) {
        const position = outputStart + frame;
        if (position < 0) {
          target[frame] = 0;
          continue;
        }
        const slot = position & config.outputMask;
        target[frame] = ring[slot];
        ring[slot] = 0;
      }
    }
    return true;
  }

  // Produce z samples (input read at `ratio` per sample, band-limited to the
  // lower of both Nyquists) for as far as the received input allows, and
  // schedule a frame whenever z passes the next frame centre.
  resample(ratio) {
    const config = this.config;
    const channels = this.channels;
    const cutoff = ratio > 1 ? 1 / ratio : 1;
    const reach = Math.ceil(KERNEL_ZEROS / cutoff);
    const tableStep = cutoff * KERNEL_RESOLUTION;
    const inputMask = config.inputMask;
    const zMask = config.zMask;

    while (Math.floor(this.zPosition) + reach < this.inputCount) {
      const position = this.zPosition;
      if (position >= this.nextCentre - ratio / 2 && this.pendingCount < PENDING_CAPACITY) {
        const tail = (this.pendingHead + this.pendingCount) % PENDING_CAPACITY;
        this.pendingZ[tail] = this.zCount;
        this.pendingCentre[tail] = this.nextCentre;
        this.pendingRatio[tail] = ratio;
        this.pendingCount += 1;
        this.nextCentre += config.hop;
      }
      const base = Math.floor(position);
      const fraction = position - base;
      const zSlot = this.zCount & zMask;
      for (const state of channels) {
        const ring = state.input;
        let sum = 0;
        for (let tap = -reach + 1; tap <= reach; tap += 1) {
          const tablePosition = Math.abs(tap - fraction) * tableStep;
          const index = Math.floor(tablePosition);
          if (index >= KERNEL.length - 1) continue;
          const weight = KERNEL[index] + (KERNEL[index + 1] - KERNEL[index]) * (tablePosition - index);
          sum += ring[(base + tap) & inputMask] * weight;
        }
        state.z[zSlot] = sum * cutoff;
      }
      this.zCount += 1;
      this.zPosition += ratio;
    }
  }

  analyzeFrame(frameZ, centre, ratio, sharpness, formants) {
    const channels = this.channels;
    const { half } = this.config;
    const power = this.power;
    const analysisHop = this.previousFrameZ < 0 ? 0 : frameZ - this.previousFrameZ;
    this.previousFrameZ = frameZ;

    this.analyze(frameZ);

    let totalPower = 0;
    for (let bin = 0; bin <= half; bin += 1) {
      let sum = 0;
      for (const state of channels) sum += state.re[bin] * state.re[bin] + state.im[bin] * state.im[bin];
      power[bin] = sum;
      totalPower += sum;
    }

    if (totalPower > SILENCE_POWER) {
      const shaped = formants && ratio !== 1;
      if (shaped) this.computeEnvelope();
      this.rotateRegions(ratio, analysisHop, sharpness, shaped);
      this.synthesisPending = true;
      this.synthesisCentre = centre;
    } else {
      this.rotation.fill(0);
    }
    this.updateBackground(sharpness);
    if (totalPower <= SILENCE_POWER) this.anchors.fill(0);

    for (const state of channels) {
      let swap = state.previousRe; state.previousRe = state.re; state.re = swap;
      swap = state.previousIm; state.previousIm = state.im; state.im = swap;
    }
    let swap = this.previousRotation; this.previousRotation = this.rotation; this.rotation = swap;
    swap = this.previousAnchors; this.previousAnchors = this.anchors; this.anchors = swap;
    swap = this.previousPower; this.previousPower = this.power; this.power = swap;
  }

  analyze(centreZ) {
    const { windowSize, fftSize, half, analysis, fft, zMask } = this.config;
    const centre = windowSize / 2;
    const start = centreZ - centre;
    const bufferRe = this.bufferRe;
    const bufferIm = this.bufferIm;
    const channels = this.channels;

    for (let channel = 0; channel < channels.length; channel += 2) {
      const first = channels[channel];
      const second = channels[channel + 1];
      bufferRe.fill(0);
      bufferIm.fill(0);
      // Zero-phase placement: the window centre lands on index 0.
      for (let index = 0; index < windowSize; index += 1) {
        const slot = index < centre ? fftSize - centre + index : index - centre;
        const position = (start + index) & zMask;
        bufferRe[slot] = first.z[position] * analysis[index];
        if (second) bufferIm[slot] = second.z[position] * analysis[index];
      }
      fft.transform(bufferRe, bufferIm, false);

      if (!second) {
        for (let bin = 0; bin <= half; bin += 1) {
          first.re[bin] = bufferRe[bin];
          first.im[bin] = bufferIm[bin];
        }
        continue;
      }
      // Two real channels share one complex transform.
      for (let bin = 0; bin <= half; bin += 1) {
        const mirror = (fftSize - bin) & (fftSize - 1);
        const real = bufferRe[bin];
        const imag = bufferIm[bin];
        const mirrorReal = bufferRe[mirror];
        const mirrorImag = -bufferIm[mirror];
        first.re[bin] = 0.5 * (real + mirrorReal);
        first.im[bin] = 0.5 * (imag + mirrorImag);
        second.re[bin] = 0.5 * (imag - mirrorImag);
        second.im[bin] = -0.5 * (real - mirrorReal);
      }
    }
  }

  rotateRegions(ratio, analysisHop, sharpness, formants) {
    const { half, hop, fftSize } = this.config;
    const channels = this.channels;
    const power = this.power;
    const rotation = this.rotation;
    const previousRotation = this.previousRotation;
    const envelope = this.logEnvelope;
    const background = this.background;
    const previousPower = this.previousPower;
    const anchors = this.anchors;
    const previousAnchors = this.previousAnchors;
    const { regionLow, regionHigh, regionPeak, regionRotation, regionAnchor, regionDelay } = this;
    const binToOmega = TWO_PI / fftSize;
    const unity = ratio === 1;
    const stretchHop = analysisHop > 0 ? hop - analysisHop : 0;
    // A region is anchored while its energy stands this far (dB) above the
    // slowly rising background; sharpness lowers the bar, zero disables it.
    const anchoring = !unity && sharpness > 0;
    const onsetDb = onsetThresholdDb(sharpness);
    const onsetRampDb = 2;

    // Regions: one per local maximum over +-2 bins (one window bin at 2x
    // padding), each ending at the deepest bin before the next peak.
    let regionCount = 0;
    for (let bin = 1; bin < half; bin += 1) {
      const value = power[bin];
      if (value <= power[bin - 1] || value < power[bin + 1]) continue;
      if (bin >= 2 && value <= power[bin - 2]) continue;
      if (bin + 2 <= half && value < power[bin + 2]) continue;
      regionPeak[regionCount] = bin;
      regionCount += 1;
    }
    if (regionCount === 0) {
      regionPeak[0] = 1;
      regionCount = 1;
    }
    for (let region = 0; region < regionCount; region += 1) {
      regionLow[region] = region === 0 ? 0 : regionHigh[region - 1] + 1;
      let high = half;
      if (region + 1 < regionCount) {
        const peak = regionPeak[region];
        const next = regionPeak[region + 1];
        high = peak;
        for (let bin = peak + 1; bin < next; bin += 1) {
          if (power[bin] < power[high]) high = bin;
        }
        if (high === peak) high = next - 1;
      }
      regionHigh[region] = high;
    }

    // Pass 1: horizontal rotation per region (identity phase locking), plus
    // the onset weight and time offset of regions whose energy jumps.
    let firstAnchored = -1;
    for (let region = 0; region < regionCount; region += 1) {
      const peak = regionPeak[region];
      const low = regionLow[region];
      const high = regionHigh[region];
      regionAnchor[region] = 0;
      if (unity) {
        // Glide leftover rotation from an earlier shift back to identity.
        regionRotation[region] = previousRotation[peak] * 0.9;
        continue;
      }
      // Instantaneous frequency at the peak from the channel-summed
      // cross-frame spectrum.
      let crossReal = 0;
      let crossImag = 0;
      for (const state of channels) {
        crossReal += state.re[peak] * state.previousRe[peak] + state.im[peak] * state.previousIm[peak];
        crossImag += state.im[peak] * state.previousRe[peak] - state.re[peak] * state.previousIm[peak];
      }
      const centreOmega = peak * binToOmega;
      let omega = centreOmega;
      if (analysisHop > 0 && crossReal * crossReal + crossImag * crossImag > 0) {
        omega += principal(Math.atan2(crossImag, crossReal) - analysisHop * centreOmega) / analysisHop;
      }
      regionRotation[region] = principal(previousRotation[peak] + stretchHop * omega);

      if (!anchoring || high <= low) continue;
      let current = 0;
      let previous = 0;
      let settled = 0;
      for (let bin = low; bin <= high; bin += 1) {
        current += power[bin];
        previous += previousPower[bin];
        settled += background[bin];
      }
      const excessDb = 10 * Math.log10((current + 1e-30) / (settled + 1e-30));
      let anchor = clamp((excessDb - onsetDb) / onsetRampDb, 0, 1);
      // Only transient content may be anchored. Bins either side of a
      // transient's peak advance at their own bin frequencies (spread ~1
      // bin); a partial's bins all share its frequency (spread ~0).
      // Re-anchoring a partial frame after frame would phase-reset it every
      // hop, which is exactly the granular roughness this engine avoids.
      if (anchor > 0 && analysisHop > 0 && peak > 1 && peak + 1 < half) {
        const spread = (this.binOmega(peak + 1, analysisHop) - this.binOmega(peak - 1, analysisHop)) / (2 * binToOmega);
        anchor *= clamp((spread - 0.25) / 0.5, 0, 1);
      }
      // Hold an onset while the region's energy keeps moving quickly: a
      // transient leaving the window falls by several dB per hop, whereas a
      // sustained or slowly decaying note settles.
      const changeDb = Math.abs(10 * Math.log10((current + 1e-30) / (previous + 1e-30)));
      if (changeDb > HOLD_CHANGE_DB) anchor = Math.max(anchor, previousAnchors[peak] * 0.9);
      if (anchor <= 0) continue;
      // The phase slope across bins is -2 pi t / N for content t samples
      // from the frame centre; the stretch should place it at ratio * t.
      let slopeReal = 0;
      let slopeImag = 0;
      for (const state of channels) {
        for (let bin = low; bin < high; bin += 1) {
          slopeReal += state.re[bin + 1] * state.re[bin] + state.im[bin + 1] * state.im[bin];
          slopeImag += state.im[bin + 1] * state.re[bin] - state.re[bin + 1] * state.im[bin];
        }
      }
      regionAnchor[region] = anchor;
      regionDelay[region] = (ratio - 1) * Math.atan2(slopeImag, slopeReal);
      if (firstAnchored < 0) firstAnchored = region;
    }

    // Pass 2: integrate the anchored delay phase across bins so it stays
    // continuous at region boundaries (a jump there would band-split the
    // transient). Unanchored stretches carry the nearest onset's delay.
    let delayPhase = 0;
    let carriedDelay = firstAnchored >= 0 ? regionDelay[firstAnchored] : 0;
    for (let region = 0; region < regionCount; region += 1) {
      const low = regionLow[region];
      const high = regionHigh[region];
      const anchor = regionAnchor[region];
      if (anchor > 0) carriedDelay = regionDelay[region];
      const horizontal = regionRotation[region];
      let real = Math.cos(horizontal);
      let imag = Math.sin(horizontal);
      for (let bin = low; bin <= high; bin += 1) {
        let binRotation = horizontal;
        if (anchor > 0) {
          binRotation = principal(horizontal + anchor * principal(delayPhase - horizontal));
          real = Math.cos(binRotation);
          imag = Math.sin(binRotation);
        }
        delayPhase += carriedDelay;
        rotation[bin] = binRotation;
        anchors[bin] = anchor;
        let gainReal = real;
        let gainImag = imag;
        if (formants) {
          const gain = Math.exp(clamp(0.5 * (sampleEnvelope(envelope, bin * ratio, half) - envelope[bin]), FORMANT_MAX_CUT, FORMANT_MAX_BOOST));
          gainReal *= gain;
          gainImag *= gain;
        }
        for (const state of channels) {
          const sourceReal = state.re[bin];
          const sourceImag = state.im[bin];
          state.outRe[bin] = sourceReal * gainReal - sourceImag * gainImag;
          state.outIm[bin] = sourceReal * gainImag + sourceImag * gainReal;
        }
      }
    }
  }

  binOmega(bin, analysisHop) {
    const centreOmega = (bin * TWO_PI) / this.config.fftSize;
    let crossReal = 0;
    let crossImag = 0;
    for (const state of this.channels) {
      crossReal += state.re[bin] * state.previousRe[bin] + state.im[bin] * state.previousIm[bin];
      crossImag += state.im[bin] * state.previousRe[bin] - state.re[bin] * state.previousIm[bin];
    }
    if (crossReal * crossReal + crossImag * crossImag <= 0) return centreOmega;
    return centreOmega + principal(Math.atan2(crossImag, crossReal) - analysisHop * centreOmega) / analysisHop;
  }

  // Per-bin background power: follows drops quickly but rises slowly, so a
  // transient stands out for its whole passage through the window while a
  // sustained note settles back to phase-locked (tonal) propagation. The
  // rise is set so a steady new note stays above the onset threshold for
  // 0.75 (soft) to 1.5 (sharp) analysis windows.
  updateBackground(sharpness) {
    const power = this.power;
    const background = this.background;
    const holdFrames = (this.config.windowSize / this.config.hop) * (0.75 + 0.75 * sharpness);
    const rise = 1 - (1 - 10 ** (-onsetThresholdDb(sharpness) / 10)) ** (1 / holdFrames);
    for (let bin = 0; bin <= this.config.half; bin += 1) {
      const value = power[bin];
      const level = background[bin];
      background[bin] = level + (value > level ? rise : 0.5) * (value - level);
    }
  }

  // Natural-log power envelope of the analysis frame, cepstrally smoothed on
  // a coarse grid (the envelope only needs ~1 ms of quefrency).
  computeEnvelope() {
    const { half, envelopeStride, envelopeFft, liftering } = this.config;
    const power = this.power;
    const re = this.envelopeRe;
    const im = this.envelopeIm;
    const size = ENVELOPE_BINS * 2;
    let peak = 0;
    for (let bin = 0; bin <= half; bin += 1) peak = Math.max(peak, power[bin]);
    const floor = peak * 1e-9 + 1e-30;
    for (let index = 0; index < ENVELOPE_BINS; index += 1) {
      let sum = 0;
      const first = index * envelopeStride;
      for (let bin = first; bin < first + envelopeStride; bin += 1) sum += power[bin];
      re[index] = Math.log(sum / envelopeStride + floor);
    }
    re[ENVELOPE_BINS] = re[ENVELOPE_BINS - 1];
    for (let index = 1; index < ENVELOPE_BINS; index += 1) re[size - index] = re[index];
    im.fill(0);
    envelopeFft.transform(re, im, false);
    const taper = Math.max(2, Math.round(liftering / 4));
    for (let index = 0; index <= ENVELOPE_BINS; index += 1) {
      let weight = 0;
      if (index <= liftering - taper) weight = 1;
      else if (index < liftering + taper) weight = 0.5 + 0.5 * Math.cos((Math.PI * (index - liftering + taper)) / (2 * taper));
      re[index] *= weight;
      im[index] *= weight;
      if (index > 0 && index < ENVELOPE_BINS) {
        re[size - index] *= weight;
        im[size - index] *= weight;
      }
    }
    envelopeFft.transform(re, im, true);
    const envelope = this.logEnvelope;
    for (let bin = 0; bin <= half; bin += 1) {
      const position = clamp(bin / envelopeStride - 0.5, 0, ENVELOPE_BINS - 1);
      const lower = Math.floor(position);
      const upper = Math.min(ENVELOPE_BINS - 1, lower + 1);
      envelope[bin] = (re[lower] + (re[upper] - re[lower]) * (position - lower)) / size;
    }
  }

  synthesize(centre) {
    const { windowSize, fftSize, half, synthesis, fft, outputMask } = this.config;
    const windowCentre = windowSize / 2;
    const start = centre - windowCentre;
    const bufferRe = this.bufferRe;
    const bufferIm = this.bufferIm;
    const channels = this.channels;

    for (let channel = 0; channel < channels.length; channel += 2) {
      const first = channels[channel];
      const second = channels[channel + 1];
      // DC and Nyquist must stay real or they leak across the packed pair.
      first.outIm[0] = 0;
      first.outIm[half] = 0;
      if (second) {
        second.outIm[0] = 0;
        second.outIm[half] = 0;
      }
      for (let bin = 0; bin <= half; bin += 1) {
        const firstReal = first.outRe[bin];
        const firstImag = first.outIm[bin];
        const secondReal = second ? second.outRe[bin] : 0;
        const secondImag = second ? second.outIm[bin] : 0;
        bufferRe[bin] = firstReal - secondImag;
        bufferIm[bin] = firstImag + secondReal;
        if (bin > 0 && bin < half) {
          const mirror = fftSize - bin;
          bufferRe[mirror] = firstReal + secondImag;
          bufferIm[mirror] = secondReal - firstImag;
        }
      }
      fft.transform(bufferRe, bufferIm, true);
      for (let index = Math.max(0, -start); index < windowSize; index += 1) {
        const slot = index < windowCentre ? fftSize - windowCentre + index : index - windowCentre;
        const position = (start + index) & outputMask;
        first.output[position] += bufferRe[slot] * synthesis[index];
        if (second) second.output[position] += bufferIm[slot] * synthesis[index];
      }
    }
  }
}

function onsetThresholdDb(sharpness) {
  return 9 - 6 * sharpness;
}

function sampleEnvelope(envelope, position, half) {
  if (position >= half) return envelope[half];
  const lower = Math.floor(position);
  return envelope[lower] + (envelope[lower + 1] - envelope[lower]) * (position - lower);
}

function principal(phase) {
  return phase - TWO_PI * Math.round(phase / TWO_PI);
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

registerProcessor('raf-pitch', RafPitchProcessor);
