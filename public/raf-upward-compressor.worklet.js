const MINIMUM_LEVEL = 1e-8;
const DETECTOR_FLOOR_DB = -72;
const DETECTOR_FLOOR = 10 ** (DETECTOR_FLOOR_DB / 20);
const FLOOR_FADE_DB = 6;
// The gain computer runs once per control interval and the applied gain ramps
// linearly between evaluations, keeping log/pow out of the per-sample loop.
// At the fastest attack this stays within about 1 dB of per-sample evaluation
// for a fraction of a millisecond after a 30 dB step (erring toward less boost).
const CONTROL_INTERVAL = 8;

class RafUpwardCompressorProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'thresholdDb', defaultValue: -36, minValue: -60, maxValue: -12, automationRate: 'k-rate' },
      { name: 'ratio', defaultValue: 1, minValue: 1, maxValue: 8, automationRate: 'k-rate' },
      { name: 'maximumBoostDb', defaultValue: 0, minValue: 0, maxValue: 24, automationRate: 'k-rate' },
      { name: 'speed', defaultValue: 0.3, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ];
  }

  envelope = 0;
  gain = 1;

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    const frameCount = output[0]?.length ?? 0;
    if (frameCount === 0) return true;

    const thresholdDb = parameters.thresholdDb[0];
    const ratio = parameters.ratio[0];
    const maximumBoostDb = parameters.maximumBoostDb[0];
    const speed = parameters.speed[0];
    const attackSeconds = (30 - 27 * speed) / 1000;
    const releaseSeconds = (320 - 250 * speed) / 1000;
    const attackCoefficient = Math.exp(-1 / Math.max(attackSeconds * sampleRate, 1));
    const releaseCoefficient = Math.exp(-1 / Math.max(releaseSeconds * sampleRate, 1));
    const active = ratio > 1 && maximumBoostDb > 0;
    const threshold = 10 ** (thresholdDb / 20);

    for (let start = 0; start < frameCount; start += CONTROL_INTERVAL) {
      const end = Math.min(frameCount, start + CONTROL_INTERVAL);
      let envelope = this.envelope;
      for (let frame = start; frame < end; frame += 1) {
        let peak = 0;
        for (let channel = 0; channel < input.length; channel += 1) {
          const sample = input[channel]?.[frame] ?? 0;
          const magnitude = sample < 0 ? -sample : sample;
          if (magnitude > peak) peak = magnitude;
        }
        const coefficient = peak > envelope ? attackCoefficient : releaseCoefficient;
        envelope = coefficient * envelope + (1 - coefficient) * peak;
      }
      this.envelope = envelope;

      const target = active && envelope < threshold && envelope > DETECTOR_FLOOR
        ? 10 ** (calculateUpwardBoostDb(20 * Math.log10(Math.max(envelope, MINIMUM_LEVEL)), thresholdDb, ratio, maximumBoostDb) / 20)
        : 1;
      const step = (target - this.gain) / (end - start);
      for (let channel = 0; channel < output.length; channel += 1) {
        const source = input[channel];
        const destination = output[channel];
        let gain = this.gain;
        for (let frame = start; frame < end; frame += 1) {
          gain += step;
          destination[frame] = (source?.[frame] ?? 0) * gain;
        }
      }
      this.gain = target;
    }

    return true;
  }
}

function calculateUpwardBoostDb(levelDb, thresholdDb, ratio, maximumBoostDb) {
  if (ratio <= 1 || maximumBoostDb <= 0 || levelDb >= thresholdDb || levelDb <= DETECTOR_FLOOR_DB) return 0;
  const boostDb = Math.min(maximumBoostDb, (thresholdDb - levelDb) * (1 - 1 / ratio));
  const floorFade = Math.min(1, (levelDb - DETECTOR_FLOOR_DB) / FLOOR_FADE_DB);
  return boostDb * floorFade;
}

registerProcessor('raf-upward-compressor', RafUpwardCompressorProcessor);
