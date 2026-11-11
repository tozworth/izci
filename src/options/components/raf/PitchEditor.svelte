<script lang="ts">
  import { t } from 'svelte-i18n';
  import {
    PITCH_CENTS_MAX,
    PITCH_CENTS_MIN,
    PITCH_LATENCY_FRAMES,
    PITCH_SEMITONES_MAX,
    PITCH_SEMITONES_MIN,
    PITCH_SHARPNESS_MAX,
    PITCH_SHARPNESS_MIN
  } from '$lib/services/raf-effects/pitch';
  import { rafSettings } from '$lib/stores/raf-settings';
  import type { RafPitchQuality, RafPitchSettings } from '$lib/types';

  export let settings: RafPitchSettings;

  type PitchKey = 'semitones' | 'cents' | 'sharpness';

  $: latencyMs = Math.round(PITCH_LATENCY_FRAMES[settings.quality] / 48);

  function update(changes: Partial<RafPitchSettings>) {
    rafSettings.updateEffect(settings.id, (effect) => effect.type === 'pitch' ? { ...effect, ...changes } : effect);
  }

  function updateNumber(event: Event, key: PitchKey) {
    update({ [key]: (event.currentTarget as HTMLInputElement).valueAsNumber });
  }

  function updateQuality(quality: RafPitchQuality) {
    update({ quality });
  }

  function signed(value: number): string {
    return `${value > 0 ? '+' : ''}${value.toFixed(0)}`;
  }
</script>

<div class="pitch-editor">
  <div class="quality-control">
    <span>{$t('options.raf.pitch.quality', { default: 'Mode' })}</span>
    <div class="quality-switch" role="group" aria-label={$t('options.raf.pitch.quality', { default: 'Mode' })}>
      <button class:active={settings.quality === 'low-latency'} aria-pressed={settings.quality === 'low-latency'} on:click={() => updateQuality('low-latency')}>{$t('options.raf.pitch.qualities.lowLatency', { default: 'Low latency' })}</button>
      <button class:active={settings.quality === 'high-quality'} aria-pressed={settings.quality === 'high-quality'} on:click={() => updateQuality('high-quality')}>{$t('options.raf.pitch.qualities.highQuality', { default: 'High quality' })}</button>
    </div>
  </div>

  <label class="pitch-control">
    <span>{$t('options.raf.pitch.lower', { default: 'Lower' })}</span>
    <input type="range" min={PITCH_SEMITONES_MIN} max={PITCH_SEMITONES_MAX} step="1" value={settings.semitones} on:input={(event) => updateNumber(event, 'semitones')} aria-label={$t('options.raf.pitch.semitones', { default: 'Pitch shift' })} />
    <span>{$t('options.raf.pitch.higher', { default: 'Higher' })}</span>
    <output>{signed(settings.semitones)} st</output>
  </label>

  <div class="tweak-grid">
    <label>
      <span>{$t('options.raf.pitch.fineTune', { default: 'Fine tune' })}</span>
      <input type="range" min={PITCH_CENTS_MIN} max={PITCH_CENTS_MAX} step="1" value={settings.cents} on:input={(event) => updateNumber(event, 'cents')} />
      <output>{signed(settings.cents)} ct</output>
    </label>
    <label>
      <span>{$t('options.raf.pitch.sharpness', { default: 'Sharpness' })}</span>
      <input type="range" min={PITCH_SHARPNESS_MIN} max={PITCH_SHARPNESS_MAX} step="1" value={settings.sharpness} on:input={(event) => updateNumber(event, 'sharpness')} />
      <output>{settings.sharpness.toFixed(0)}%</output>
    </label>
    <label class="check">
      <input type="checkbox" checked={settings.preserveFormants} on:change={(event) => update({ preserveFormants: event.currentTarget.checked })} />
      <span>{$t('options.raf.pitch.preserveFormants', { default: 'Preserve formants' })}</span>
    </label>
  </div>

  <p class="pitch-note">{$t('options.raf.pitch.note', { default: 'Sharpness keeps drums and attacks crisp; lower it for smoother sustained notes. Adds about {latency} ms of latency.', values: { latency: latencyMs } })}</p>
</div>

<style>
  .pitch-editor { display: grid; gap: 10px; padding: 2px; }
  .quality-control { display: grid; grid-template-columns: 42px minmax(200px, 1fr); align-items: center; gap: 7px; }
  .quality-control > span,
  .pitch-control > span { color: var(--muted); font-size: 10px; }
  .quality-switch { min-width: 0; display: inline-flex; border: 1px solid var(--border-faint); border-radius: 999px; overflow: hidden; }
  .quality-switch button { min-width: 0; min-height: 24px; padding: 2px 10px; flex: 1 1 auto; border-radius: 0; background: transparent; color: var(--muted-strong); font-size: 10px; white-space: nowrap; }
  .quality-switch button + button { border-left: 1px solid var(--border-faint); }
  .quality-switch button.active { background: var(--accent); color: var(--accent-text, #fff); }
  .quality-switch button:hover:not(.active) { background: var(--hover-surface); color: var(--text-strong); }
  .pitch-control { width: 100%; min-width: 0; display: grid; grid-template-columns: auto minmax(90px, 1fr) auto 54px; align-items: center; gap: 7px; }
  .tweak-grid { display: grid; gap: 7px; padding-top: 9px; border-top: 1px solid var(--border-faint); }
  .tweak-grid label { min-width: 0; display: grid; grid-template-columns: 70px minmax(80px, 1fr) 54px; align-items: center; gap: 7px; color: var(--muted); font-size: 10px; }
  .tweak-grid label.check { grid-template-columns: auto 1fr; justify-content: start; }
  input[type='range'] { width: 100%; min-width: 0; accent-color: var(--accent-strong); }
  input[type='checkbox'] { margin: 0; accent-color: var(--accent-strong); }
  output { color: var(--text-strong); text-align: right; font-variant-numeric: tabular-nums; }
  .pitch-note { margin: 0; color: var(--muted); font-size: 10px; line-height: 1.4; }
</style>
