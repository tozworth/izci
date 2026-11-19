// Stereo-linked lookahead peak limiter.
//
// For each frame the gain that would put the frame exactly at the ceiling is
// held for the lookahead window (a running minimum), released with a one-pole
// recovery, and averaged over the same window. Delaying the audio by
// lookahead - 1 frames aligns every frame with a window whose gains are all at
// or below its own requirement, so the averaged gain can never let a sample
// past the ceiling, while the average turns the gain change into a smooth ramp
// that starts before the peak arrives.

const CEILING_MARGIN = 1 - 1e-6;

class RafLookaheadLimiterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'ceiling', defaultValue: 1, minValue: 0.001, maxValue: 1, automationRate: 'k-rate' },
      { name: 'releaseSeconds', defaultValue: 0.1, minValue: 0.001, maxValue: 2, automationRate: 'k-rate' }
    ];
  }

  constructor(options) {
    super();
    const lookahead = Math.max(1, Math.floor(options?.processorOptions?.lookaheadFrames ?? 1));
    this.lookahead = lookahead;
    this.channels = [];
    this.delayIndex = 0;
    // Monotonic deque of (frame, gain) holding the window's running minimum.
    this.holdFrames = new Float64Array(lookahead + 1);
    this.holdGains = new Float32Array(lookahead + 1);
    this.holdHead = 0;
    this.holdLength = 0;
    this.frame = 0;
    this.released = 1;
    // Box average of the released gain over the lookahead window.
    this.boxValues = new Float32Array(lookahead).fill(1);
    this.boxIndex = 0;
    this.boxSum = lookahead;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    const frameCount = output[0]?.length ?? 0;
    if (frameCount === 0) return true;

    const lookahead = this.lookahead;
    const ceiling = parameters.ceiling[0] * CEILING_MARGIN;
    const releaseCoefficient = Math.exp(-1 / Math.max(parameters.releaseSeconds[0] * sampleRate, 1));
    while (this.channels.length < output.length) this.channels.push(new Float32Array(lookahead));
    const capacity = this.holdGains.length;

    for (let frame = 0; frame < frameCount; frame += 1) {
      let peak = 0;
      for (let channel = 0; channel < input.length; channel += 1) {
        const sample = input[channel]?.[frame] ?? 0;
        const magnitude = sample < 0 ? -sample : sample;
        if (magnitude > peak) peak = magnitude;
      }
      const required = peak > ceiling ? ceiling / peak : 1;

      // Running minimum over the last `lookahead` frames.
      const now = this.frame;
      while (this.holdLength > 0) {
        const tail = (this.holdHead + this.holdLength - 1) % capacity;
        if (this.holdGains[tail] < required) break;
        this.holdLength -= 1;
      }
      const slot = (this.holdHead + this.holdLength) % capacity;
      this.holdFrames[slot] = now;
      this.holdGains[slot] = required;
      this.holdLength += 1;
      if (this.holdFrames[this.holdHead] <= now - lookahead) {
        this.holdHead = (this.holdHead + 1) % capacity;
        this.holdLength -= 1;
      }
      const held = this.holdGains[this.holdHead];

      // Attack is immediate here (the box average supplies the ramp); recovery is one-pole.
      this.released = held < this.released ? held : held + (this.released - held) * releaseCoefficient;

      this.boxSum += this.released - this.boxValues[this.boxIndex];
      this.boxValues[this.boxIndex] = this.released;
      this.boxIndex = this.boxIndex + 1 === lookahead ? 0 : this.boxIndex + 1;
      const gain = this.boxSum / lookahead;

      // The delay line holds the last `lookahead` frames; the oldest is lookahead - 1 frames back.
      const readIndex = this.delayIndex + 1 === lookahead ? 0 : this.delayIndex + 1;
      for (let channel = 0; channel < output.length; channel += 1) {
        const line = this.channels[channel];
        line[this.delayIndex] = input[channel]?.[frame] ?? 0;
        const delayed = line[readIndex];
        const limited = delayed * gain;
        // Guards against the running sum's rounding ever leaving a hair above the ceiling.
        output[channel][frame] = limited > ceiling ? ceiling : limited < -ceiling ? -ceiling : limited;
      }
      this.delayIndex = readIndex;
      this.frame = now + 1;
    }

    // Re-derive the running sum each block so floating-point drift cannot accumulate.
    let sum = 0;
    for (let index = 0; index < lookahead; index += 1) sum += this.boxValues[index];
    this.boxSum = sum;
    return true;
  }
}

registerProcessor('raf-lookahead-limiter', RafLookaheadLimiterProcessor);
