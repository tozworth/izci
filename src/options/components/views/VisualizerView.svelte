<script lang="ts">
  import { t } from 'svelte-i18n';
  import {
    MAX_VISUALIZER_FRAME_RATE_LIMIT, MIN_VISUALIZER_FRAME_RATE_LIMIT,
    VISUALIZER_COLOR_SOURCE_OPTIONS, VISUALIZER_STYLE_OPTIONS, visualizerSettings
  } from '$lib/stores/visualizer-settings';
  import type { VisualizerSettings } from '$lib/types';
  import ThemedSelect from '$lib/components/options/ThemedSelect.svelte';
  import SettingsField from '$lib/components/options/SettingsField.svelte';
  import MilkDropSettings from '../MilkDropSettings.svelte';

  type SelectSetting = 'style' | 'colorSource';
  type RangeSetting = { [Key in keyof VisualizerSettings]: VisualizerSettings[Key] extends number ? Key : never }[keyof VisualizerSettings];
  type Visibility = 'always' | 'standard' | 'triangles' | 'nonMilkdrop';
  interface SelectDescriptor {
    key: SelectSetting;
    title: string;
    hint: string;
    options: ReadonlyArray<{ value: string; label: string }>;
  }
  interface RangeDescriptor {
    key: RangeSetting;
    title: string;
    hint: string;
    min: number;
    max: number;
    step: number;
    scale?: number;
    preserveFraction?: boolean;
    advanced?: boolean;
    visibility?: Visibility;
    format: (value: number) => string;
  }

  const SELECT_SETTINGS: SelectDescriptor[] = [
    {
      key: 'style', title: 'Style', options: VISUALIZER_STYLE_OPTIONS,
      hint: 'Selects the visualizer used in backdrop zones and the Visualizer tab.'
    },
    {
      key: 'colorSource', title: 'Color source', options: VISUALIZER_COLOR_SOURCE_OPTIONS,
      hint: 'Uses the current artwork palette when available, otherwise falls back to the active theme.'
    }
  ];
  const RANGE_SETTINGS: RangeDescriptor[] = [
    {
      key: 'height', title: 'Height', min: 22, max: 100, step: 1, scale: 100,
      visibility: 'nonMilkdrop',
      format: (value) => `${Math.round(value * 100)}%`,
      hint: 'Sets how far the analyzer can rise through the player background.'
    },
    {
      key: 'transparency', title: 'Opacity', min: 0, max: 85, step: 1, scale: 100,
      format: (value) => `${Math.round(value * 100)}%`,
      hint: 'Sets visualizer opacity in backdrop zones. The Visualizer tab always uses full opacity.'
    },
    {
      key: 'frameRateLimit', title: 'Frame cap', min: MIN_VISUALIZER_FRAME_RATE_LIMIT,
      max: MAX_VISUALIZER_FRAME_RATE_LIMIT, step: 1,
      advanced: true,
      format: (value) => `${Math.round(value)} fps`,
      hint: 'Limits how often every visualizer style redraws, from battery-friendlier motion to high-refresh displays.'
    },
    {
      key: 'normalizationStrength', title: 'Normalization', min: 0, max: 100, step: 1,
      scale: 100, visibility: 'standard', advanced: true, format: (value) => `${Math.round(value * 100)}%`,
      hint: 'Balances low, mid, and high frequency bands so bass-heavy or bright tracks still use the full visual range.'
    },
    {
      key: 'triangleCount', title: 'Triangle count', min: 8, max: 160, step: 1,
      visibility: 'triangles', advanced: true, format: (value) => `${Math.round(value)}`,
      hint: 'Sets how many triangle shapes are kept active in the player background.'
    },
    {
      key: 'triangleMinSize', title: 'Minimum triangle size', min: 4, max: 80, step: 1,
      scale: 100, visibility: 'triangles', advanced: true, format: (value) => `${Math.round(value * 100)}%`,
      hint: 'Sets the smallest triangle size as a percentage of the player bar height.'
    },
    {
      key: 'triangleMaxSize', title: 'Maximum triangle size', min: 8, max: 120, step: 1,
      scale: 100, visibility: 'triangles', advanced: true, format: (value) => `${Math.round(value * 100)}%`,
      hint: 'Sets the largest triangle size as a percentage of the player bar height.'
    },
    {
      key: 'triangleBaseSpeed', title: 'Base rise speed', min: 20, max: 300, step: 1,
      scale: 100, visibility: 'triangles', advanced: true, format: formatFactor,
      hint: 'Multiplies the baseline upward movement before rhythm response is applied.'
    },
    {
      key: 'triangleReactiveSpeed', title: 'Reactive rise speed', min: 0, max: 300, step: 1,
      scale: 100, visibility: 'triangles', advanced: true, format: formatFactor,
      hint: 'Multiplies the extra upward speed added by loudness and drum hits.'
    },
    {
      key: 'triangleBeatSensitivity', title: 'Hit sensitivity', min: 25, max: 200, step: 1,
      scale: 100, visibility: 'triangles', advanced: true, format: formatFactor,
      hint: 'Scales how easily drum and cymbal hits are detected. Higher values also catch softer hits.'
    },
    {
      key: 'triangleSyncOffsetMs', title: 'Hit timing offset', min: -150, max: 250, step: 5,
      visibility: 'triangles', advanced: true, format: (value) => `${value > 0 ? '+' : ''}${Math.round(value)} ms`,
      hint: 'Shifts triangle reactions relative to the timing calculated from your audio output latency. Raise it if triangles react before you hear the hit.'
    },
    {
      key: 'triangleKickResponse', title: 'Kick response', min: 0, max: 200, step: 1,
      scale: 100, visibility: 'triangles', advanced: true, format: formatFactor,
      hint: 'Multiplies how much large triangles flash and all triangles surge upward on kick hits.'
    },
    {
      key: 'triangleSnareResponse', title: 'Snare response', min: 0, max: 200, step: 1,
      scale: 100, visibility: 'triangles', advanced: true, format: formatFactor,
      hint: 'Multiplies how much medium triangles flash and all triangles rise on snare hits.'
    },
    {
      key: 'triangleHatResponse', title: 'Hi-hat response', min: 0, max: 200, step: 1,
      scale: 100, visibility: 'triangles', advanced: true, format: formatFactor,
      hint: 'Multiplies how much small triangles sparkle on hi-hat and cymbal hits.'
    },
    {
      key: 'triangleBackgroundFlash', title: 'Background flash', min: 0, max: 200, step: 1,
      scale: 100, visibility: 'triangles', advanced: true, format: formatFactor,
      hint: 'Multiplies the flash that lights the visualizer area on kick hits.'
    },
    {
      key: 'triangleBorderWidth', title: 'Border thickness', min: 0, max: 12, step: 0.25,
      preserveFraction: true, visibility: 'triangles', advanced: true, format: (value) => `${value.toFixed(2)}px`,
      hint: 'Sets a fixed outline width shared by every triangle, regardless of size.'
    }
  ];

  function formatFactor(value: number) { return `${Math.round(value * 100)}% (${value.toFixed(2)}x)`; }
  function handleSelectChange(event: CustomEvent<string>, key: SelectSetting) {
    visualizerSettings.update({ [key]: event.detail } as Partial<VisualizerSettings>);
  }
  function handleRangeChange(event: Event, setting: RangeDescriptor) {
    visualizerSettings.update({
      [setting.key]: (event.currentTarget as HTMLInputElement).valueAsNumber / (setting.scale ?? 1)
    } as Partial<VisualizerSettings>);
  }
  function getInputValue(setting: RangeDescriptor): number {
    const value = $visualizerSettings[setting.key] * (setting.scale ?? 1);
    return setting.preserveFraction ? value : Math.round(value);
  }

  function descriptorTitle(setting: SelectDescriptor | RangeDescriptor): string {
    switch (setting.key) {
      case 'style': return $t('options.visualizer.style.title', { default: 'Style' });
      case 'colorSource': return $t('options.visualizer.colorSource.title', { default: 'Color source' });
      case 'height': return $t('options.visualizer.height.title', { default: 'Height' });
      case 'transparency': return $t('options.visualizer.opacity.title', { default: 'Opacity' });
      case 'frameRateLimit': return $t('options.visualizer.frameCap.title', { default: 'Frame cap' });
      case 'normalizationStrength': return $t('options.visualizer.normalization.title', { default: 'Normalization' });
      case 'triangleCount': return $t('options.visualizer.triangleCount.title', { default: 'Triangle count' });
      case 'triangleMinSize': return $t('options.visualizer.triangleMinSize.title', { default: 'Minimum triangle size' });
      case 'triangleMaxSize': return $t('options.visualizer.triangleMaxSize.title', { default: 'Maximum triangle size' });
      case 'triangleBaseSpeed': return $t('options.visualizer.triangleBaseSpeed.title', { default: 'Base rise speed' });
      case 'triangleReactiveSpeed': return $t('options.visualizer.triangleReactiveSpeed.title', { default: 'Reactive rise speed' });
      case 'triangleBeatSensitivity': return $t('options.visualizer.triangleBeatSensitivity.title', { default: 'Hit sensitivity' });
      case 'triangleSyncOffsetMs': return $t('options.visualizer.triangleSyncOffset.title', { default: 'Hit timing offset' });
      case 'triangleKickResponse': return $t('options.visualizer.triangleKickResponse.title', { default: 'Kick response' });
      case 'triangleSnareResponse': return $t('options.visualizer.triangleSnareResponse.title', { default: 'Snare response' });
      case 'triangleHatResponse': return $t('options.visualizer.triangleHatResponse.title', { default: 'Hi-hat response' });
      case 'triangleBackgroundFlash': return $t('options.visualizer.triangleBackgroundFlash.title', { default: 'Background flash' });
      default: return $t('options.visualizer.triangleBorderWidth.title', { default: 'Border thickness' });
    }
  }
  function descriptorHint(setting: SelectDescriptor | RangeDescriptor): string {
    switch (setting.key) {
      case 'style': return $t('options.visualizer.style.hint', { default: 'Selects the visualizer used in backdrop zones and the Visualizer tab.' });
      case 'colorSource': return $t('options.visualizer.colorSource.hint', { default: 'Uses the current artwork palette when available, otherwise falls back to the active theme.' });
      case 'height': return $t('options.visualizer.height.hint', { default: 'Sets how far the analyzer can rise through the player background.' });
      case 'transparency': return $t('options.visualizer.opacity.hint', { default: 'Sets visualizer opacity in backdrop zones. The Visualizer tab always uses full opacity.' });
      case 'frameRateLimit': return $t('options.visualizer.frameCap.hint', { default: 'Limits how often every visualizer style redraws, from battery-friendlier motion to high-refresh displays.' });
      case 'normalizationStrength': return $t('options.visualizer.normalization.hint', { default: 'Balances low, mid, and high frequency bands so bass-heavy or bright tracks still use the full visual range.' });
      case 'triangleCount': return $t('options.visualizer.triangleCount.hint', { default: 'Sets how many triangle shapes are kept active in the player background.' });
      case 'triangleMinSize': return $t('options.visualizer.triangleMinSize.hint', { default: 'Sets the smallest triangle size as a percentage of the player bar height.' });
      case 'triangleMaxSize': return $t('options.visualizer.triangleMaxSize.hint', { default: 'Sets the largest triangle size as a percentage of the player bar height.' });
      case 'triangleBaseSpeed': return $t('options.visualizer.triangleBaseSpeed.hint', { default: 'Multiplies the baseline upward movement before rhythm response is applied.' });
      case 'triangleReactiveSpeed': return $t('options.visualizer.triangleReactiveSpeed.hint', { default: 'Multiplies the extra upward speed added by loudness and drum hits.' });
      case 'triangleBeatSensitivity': return $t('options.visualizer.triangleBeatSensitivity.hint', { default: 'Scales how easily drum and cymbal hits are detected. Higher values also catch softer hits.' });
      case 'triangleSyncOffsetMs': return $t('options.visualizer.triangleSyncOffset.hint', { default: 'Shifts triangle reactions relative to the timing calculated from your audio output latency. Raise it if triangles react before you hear the hit.' });
      case 'triangleKickResponse': return $t('options.visualizer.triangleKickResponse.hint', { default: 'Multiplies how much large triangles flash and all triangles surge upward on kick hits.' });
      case 'triangleSnareResponse': return $t('options.visualizer.triangleSnareResponse.hint', { default: 'Multiplies how much medium triangles flash and all triangles rise on snare hits.' });
      case 'triangleHatResponse': return $t('options.visualizer.triangleHatResponse.hint', { default: 'Multiplies how much small triangles sparkle on hi-hat and cymbal hits.' });
      case 'triangleBackgroundFlash': return $t('options.visualizer.triangleBackgroundFlash.hint', { default: 'Multiplies the flash that lights the visualizer area on kick hits.' });
      default: return $t('options.visualizer.triangleBorderWidth.hint', { default: 'Sets a fixed outline width shared by every triangle, regardless of size.' });
    }
  }
  function optionLabel(value: string): string {
    switch (value) {
      case 'bars': return $t('options.visualizer.options.bars', { default: 'Spectrum bars' });
      case 'wave': return $t('options.visualizer.options.wave', { default: 'Uniform wave' });
      case 'mirror': return $t('options.visualizer.options.mirror', { default: 'Mirror bloom' });
      case 'blocks': return $t('options.visualizer.options.blocks', { default: 'Pixel blocks' });
      case 'triangles': return $t('options.visualizer.options.triangles', { default: 'Rhythm triangles' });
      case 'milkdrop': return $t('options.visualizer.options.milkdrop', { default: 'MilkDrop' });
      case 'theme': return $t('options.visualizer.options.theme', { default: 'Follow theme' });
      default: return $t('options.visualizer.options.artwork', { default: 'Follow artwork' });
    }
  }

  $: visibleSelectSettings = SELECT_SETTINGS.filter(({ key }) => key !== 'colorSource' || $visualizerSettings.style !== 'milkdrop');
  $: visibleRangeSettings = RANGE_SETTINGS.filter(({ visibility = 'always' }) => {
    if (visibility === 'always') return true;
    if (visibility === 'triangles') return $visualizerSettings.style === 'triangles';
    if (visibility === 'nonMilkdrop') return $visualizerSettings.style !== 'milkdrop';
    return $visualizerSettings.style !== 'triangles' && $visualizerSettings.style !== 'milkdrop';
  });
</script>

<article class="view">
  <div class="section">
    <h2>{$t('options.visualizer.heading', { default: 'Visualizer' })}</h2>
    <div class="field-grid">
      {#each visibleSelectSettings as setting (setting.key)}
        <label class="field">
          <div class="field-copy">
            <span class="field-title">{descriptorTitle(setting)}</span>
          </div>
          <div class="field-control">
            <ThemedSelect
              value={String($visualizerSettings[setting.key])}
              options={setting.options.map((option) => ({ value: String(option.value), label: optionLabel(option.value) }))}
              label={descriptorTitle(setting)}
              on:change={(event) => handleSelectChange(event, setting.key)}
            />
          </div>
          <p class="field-hint">{descriptorHint(setting)}</p>
        </label>
      {/each}

      <SettingsField
        title={$t('options.visualizer.postRaf.title', { default: 'Use post-Raf audio' })}
        hint={$t('options.visualizer.postRaf.hint', { default: 'Makes every visualizer react to audio after Raf effects. Off samples before Raf, after ReplayGain. Player volume and mute do not affect either source.' })}
        checkbox
        advanced
      >
        <input type="checkbox" checked={$visualizerSettings.postRaf}
          on:change={(event) => visualizerSettings.update({ postRaf: event.currentTarget.checked })} />
      </SettingsField>

      {#each visibleRangeSettings as setting (setting.key)}
        <label class="field" class:advanced-tweak={setting.advanced === true}>
          <div class="field-copy">
            <span class="field-title">{descriptorTitle(setting)}</span>
          </div>
          <div class="field-control">
            <input
              type="range"
              min={setting.min}
              max={setting.max}
              step={setting.step}
              value={getInputValue(setting)}
              on:input={(event) => handleRangeChange(event, setting)}
            />
            <span class="field-output">{setting.format($visualizerSettings[setting.key])}</span>
          </div>
          <p class="field-hint">{descriptorHint(setting)}</p>
        </label>
      {/each}
    </div>
  </div>
  {#if $visualizerSettings.style === 'milkdrop'}
    <MilkDropSettings />
  {/if}
</article>
