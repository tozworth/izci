import { writable } from 'svelte/store';
import { RHYTHM_FFT_SIZE } from './rhythm-detector';

interface VisualizerSource {
  analyser: AnalyserNode;
  /** Unsmoothed spectra for onset detection; the display smoothing above would erase transients. */
  rhythmAnalyser: AnalyserNode;
  context: BaseAudioContext;
}

function configureAnalyser(analyser: AnalyserNode): AnalyserNode {
  analyser.fftSize = 1024;
  analyser.minDecibels = -88;
  analyser.maxDecibels = -18;
  analyser.smoothingTimeConstant = 0.82;
  return analyser;
}

function configureRhythmAnalyser(analyser: AnalyserNode): AnalyserNode {
  analyser.fftSize = RHYTHM_FFT_SIZE;
  analyser.smoothingTimeConstant = 0;
  return analyser;
}

function createVisualizerService() {
  const source = writable<VisualizerSource | null>(null);

  function clear(): void {
    source.set(null);
  }

  return {
    source,
    setAnalysers(analyser: AnalyserNode, rhythmAnalyser: AnalyserNode): void {
      source.set({
        analyser: configureAnalyser(analyser),
        rhythmAnalyser: configureRhythmAnalyser(rhythmAnalyser),
        context: analyser.context
      });
    },
    clear
  };
}

export const visualizerService = createVisualizerService();
