<script lang="ts">
  import { t } from 'svelte-i18n';
  import {
    SLOPTIMIZER_CEILING_MAX_DB,
    SLOPTIMIZER_CEILING_MIN_DB,
    SLOPTIMIZER_DENSITY_MAX,
    SLOPTIMIZER_DENSITY_MIN,
    SLOPTIMIZER_HIGH_CROSSOVER_MAX_HZ,
    SLOPTIMIZER_HIGH_CROSSOVER_MIN_HZ,
    SLOPTIMIZER_LIFT_MAX_DB,
    SLOPTIMIZER_LIFT_MIN_DB,
    SLOPTIMIZER_LOW_CROSSOVER_MAX_HZ,
    SLOPTIMIZER_LOW_CROSSOVER_MIN_HZ,
    SLOPTIMIZER_SLOP_MAX,
    SLOPTIMIZER_SLOP_MIN,
    SLOPTIMIZER_SPEED_MAX,
    SLOPTIMIZER_SPEED_MIN,
    SLOPTIMIZER_UPWARD_BOOST_MAX_DB,
    SLOPTIMIZER_UPWARD_BOOST_MIN_DB,
    SLOPTIMIZER_UPWARD_RATIO_MAX,
    SLOPTIMIZER_UPWARD_RATIO_MIN,
    SLOPTIMIZER_UPWARD_THRESHOLD_MAX_DB,
    SLOPTIMIZER_UPWARD_THRESHOLD_MIN_DB,
    mapSlopToParameters
  } from '$lib/services/raf-effects/sloptimizer';
  import { rafMeter } from '$lib/services/raf-meter';
  import { rafSettings } from '$lib/stores/raf-settings';
  import type { RafSloptimizerSettings } from '$lib/types';
  import HoverTooltip from '$lib/components/HoverTooltip.svelte';

  export let settings: RafSloptimizerSettings;

  type AdvancedKey = 'lowLiftDb' | 'midLiftDb' | 'highLiftDb' | 'lowCrossoverHz' | 'highCrossoverHz' | 'density' | 'speed' | 'upwardRatio' | 'upwardThresholdDb' | 'upwardMaximumBoostDb' | 'ceilingDb';

  function updateSlop(event: Event) {
    const slop = (event.currentTarget as HTMLInputElement).valueAsNumber;
    update({
      slop,
      customized: false,
      ...mapSlopToParameters(slop)
    });
  }

  function updateAdvanced(event: Event, key: AdvancedKey) {
    const value = (event.currentTarget as HTMLInputElement).valueAsNumber;
    const crossover = key === 'lowCrossoverHz' || key === 'highCrossoverHz';
    update(crossover ? { [key]: value } : { [key]: value, customized: true });
  }

  function updateMidSide(event: Event) {
    update({ midSide: (event.currentTarget as HTMLInputElement).checked });
  }

  function updateSideSlop(event: Event) {
    update({ sideSlop: (event.currentTarget as HTMLInputElement).valueAsNumber });
  }

  function resetMapping() {
    update({
      customized: false,
      ...mapSlopToParameters(settings.slop)
    });
  }

  function update(changes: Partial<RafSloptimizerSettings>) {
    rafSettings.updateEffect(settings.id, (effect) => effect.type === 'sloptimizer' ? { ...effect, ...changes } : effect);
  }

  function formatDb(value: number): string {
    return `${value > 0 ? '+' : ''}${value.toFixed(1)} dB`;
  }

  function formatFrequency(value: number): string {
    return value >= 1000 ? `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)} kHz` : `${value.toFixed(0)} Hz`;
  }

  function slopFlavor(value: number): string {
    if (value == 0) return $t('options.raf.sloptimizer.flavors.off', { default: 'Off' });
    if (value <= 20) return $t('options.raf.sloptimizer.flavors.subtle', { default: 'Subtle' });
    if (value <= 50) return $t('options.raf.sloptimizer.flavors.earCandy', { default: 'Ear candy' });
    if (value <= 80) return $t('options.raf.sloptimizer.flavors.sludge', { default: 'Sludge' });
    if (value <= 99) return $t('options.raf.sloptimizer.flavors.max', { default: 'Fuck me up' });
    return $t('options.raf.sloptimizer.flavors.ott', { default: 'OTT mode' });
  }

  $: slopPulse = settings.slop > 0 && settings.enabled && $rafSettings.enabled
    ? Math.max(0, Math.min(1, ($rafMeter.outputDb + 48) / 45)) ** 2
    : 0;
</script>

<div class="sloptimizer-editor">
  <label class="slop-control">
    <span class="control-name">{$t('options.raf.sloptimizer.slop', { default: 'Slop' })}</span>
    <input
      class="slop-slider"
      style={`--slop-pulse: ${(slopPulse * 68).toFixed(1)}%; --slop-glow: ${(slopPulse * 0.4).toFixed(3)}`}
      type="range"
      min={SLOPTIMIZER_SLOP_MIN}
      max={SLOPTIMIZER_SLOP_MAX}
      step="1"
      value={settings.slop}
      on:input={updateSlop}
    />
    <span class="slop-value">
      <output>{settings.slop.toFixed(0)}%</output>
      <small>{slopFlavor(settings.slop)}</small>
    </span>
  </label>

  <div class="side-control" class:inactive={!settings.midSide}>
    <label class="side-toggle hover-tooltip-anchor">
      <input type="checkbox" checked={settings.midSide} on:change={updateMidSide} aria-label={$t('options.raf.sloptimizer.midSide', { default: 'Mid/side' })} />
      <span>{$t('options.raf.sloptimizer.sideSlop', { default: 'Side slop' })}</span>
      <HoverTooltip>{$t('options.raf.sloptimizer.midSideHint', { default: 'Process mid and side separately. 0% keeps the stereo image; higher values slop the sides harder for a wider sound' })}</HoverTooltip>
    </label>
    <input
      type="range"
      min={SLOPTIMIZER_SLOP_MIN}
      max={SLOPTIMIZER_SLOP_MAX}
      step="1"
      value={settings.sideSlop}
      disabled={!settings.midSide}
      on:input={updateSideSlop}
      aria-label={$t('options.raf.sloptimizer.sideSlop', { default: 'Side slop' })}
    />
    <output>{settings.sideSlop.toFixed(0)}%</output>
  </div>

  {#if settings.advanced}
    <div class="advanced-grid">
      <label><span>{$t('options.raf.sloptimizer.lowLift', { default: 'Low lift' })}</span><input type="range" min={SLOPTIMIZER_LIFT_MIN_DB} max={SLOPTIMIZER_LIFT_MAX_DB} step="0.1" value={settings.lowLiftDb} on:input={(event) => updateAdvanced(event, 'lowLiftDb')} /><output>{formatDb(settings.lowLiftDb)}</output></label>
      <label><span>{$t('options.raf.sloptimizer.midLift', { default: 'Mid lift' })}</span><input type="range" min={SLOPTIMIZER_LIFT_MIN_DB} max={SLOPTIMIZER_LIFT_MAX_DB} step="0.1" value={settings.midLiftDb} on:input={(event) => updateAdvanced(event, 'midLiftDb')} /><output>{formatDb(settings.midLiftDb)}</output></label>
      <label><span>{$t('options.raf.sloptimizer.highLift', { default: 'High lift' })}</span><input type="range" min={SLOPTIMIZER_LIFT_MIN_DB} max={SLOPTIMIZER_LIFT_MAX_DB} step="0.1" value={settings.highLiftDb} on:input={(event) => updateAdvanced(event, 'highLiftDb')} /><output>{formatDb(settings.highLiftDb)}</output></label>
      <label><span>{$t('options.raf.sloptimizer.density', { default: 'Density' })}</span><input type="range" min={SLOPTIMIZER_DENSITY_MIN} max={SLOPTIMIZER_DENSITY_MAX} step="1" value={settings.density} on:input={(event) => updateAdvanced(event, 'density')} /><output>{settings.density.toFixed(0)}%</output></label>
      <label><span>{$t('options.raf.sloptimizer.speed', { default: 'Speed' })}</span><input type="range" min={SLOPTIMIZER_SPEED_MIN} max={SLOPTIMIZER_SPEED_MAX} step="1" value={settings.speed} on:input={(event) => updateAdvanced(event, 'speed')} /><output>{settings.speed.toFixed(0)}%</output></label>
      <label><span>{$t('options.raf.sloptimizer.upwardRatio', { default: 'Upward ratio' })}</span><input type="range" min={SLOPTIMIZER_UPWARD_RATIO_MIN} max={SLOPTIMIZER_UPWARD_RATIO_MAX} step="0.1" value={settings.upwardRatio} on:input={(event) => updateAdvanced(event, 'upwardRatio')} /><output>{settings.upwardRatio.toFixed(1)}:1</output></label>
      <label><span>{$t('options.raf.sloptimizer.upwardThreshold', { default: 'Upward threshold' })}</span><input type="range" min={SLOPTIMIZER_UPWARD_THRESHOLD_MIN_DB} max={SLOPTIMIZER_UPWARD_THRESHOLD_MAX_DB} step="0.5" value={settings.upwardThresholdDb} on:input={(event) => updateAdvanced(event, 'upwardThresholdDb')} /><output>{formatDb(settings.upwardThresholdDb)}</output></label>
      <label><span>{$t('options.raf.sloptimizer.upwardRange', { default: 'Upward range' })}</span><input type="range" min={SLOPTIMIZER_UPWARD_BOOST_MIN_DB} max={SLOPTIMIZER_UPWARD_BOOST_MAX_DB} step="0.5" value={settings.upwardMaximumBoostDb} on:input={(event) => updateAdvanced(event, 'upwardMaximumBoostDb')} /><output>{formatDb(settings.upwardMaximumBoostDb)}</output></label>
      <label><span>{$t('options.raf.sloptimizer.ceiling', { default: 'Ceiling' })}</span><input type="range" min={SLOPTIMIZER_CEILING_MIN_DB} max={SLOPTIMIZER_CEILING_MAX_DB} step="0.1" value={settings.ceilingDb} on:input={(event) => updateAdvanced(event, 'ceilingDb')} /><output>{formatDb(settings.ceilingDb)}</output></label>
    </div>
    <div class="crossover-section">
      <span class="section-label">{$t('options.raf.sloptimizer.crossovers', { default: 'Crossovers' })} <span>{$t('options.raf.sloptimizer.notMapped', { default: '(not Slop-mapped)' })}</span></span>
      <div class="crossover-grid">
        <label><span>{$t('options.raf.sloptimizer.lowMid', { default: 'Low / mid' })}</span><input type="range" min={SLOPTIMIZER_LOW_CROSSOVER_MIN_HZ} max={SLOPTIMIZER_LOW_CROSSOVER_MAX_HZ} step="5" value={settings.lowCrossoverHz} on:input={(event) => updateAdvanced(event, 'lowCrossoverHz')} aria-label={$t('options.raf.sloptimizer.lowMidFrequency', { default: 'Low to mid crossover frequency' })} /><output>{formatFrequency(settings.lowCrossoverHz)}</output></label>
        <label><span>{$t('options.raf.sloptimizer.midHigh', { default: 'Mid / high' })}</span><input type="range" min={SLOPTIMIZER_HIGH_CROSSOVER_MIN_HZ} max={SLOPTIMIZER_HIGH_CROSSOVER_MAX_HZ} step="100" value={settings.highCrossoverHz} on:input={(event) => updateAdvanced(event, 'highCrossoverHz')} aria-label={$t('options.raf.sloptimizer.midHighFrequency', { default: 'Mid to high crossover frequency' })} /><output>{formatFrequency(settings.highCrossoverHz)}</output></label>
      </div>
    </div>
    <div class="advanced-footer">
      <span>{$t('options.raf.sloptimizer.stockCrossovers', { default: 'Stock crossovers: 180 Hz / 3 kHz' })}</span>
      <button class="hover-tooltip-anchor" on:click={resetMapping} disabled={!settings.customized}>
        <span class="material-symbols-outlined" aria-hidden="true">restart_alt</span> {$t('options.raf.sloptimizer.resetMapping', { default: 'Reset mapping' })}
        <HoverTooltip>{$t('options.raf.sloptimizer.restoreMapping', { default: 'Restore the stock macro mapping at the current Slop value' })}</HoverTooltip>
      </button>
    </div>
  {/if}
</div>

<style>
  .sloptimizer-editor { display: grid; gap: 8px; padding: 2px; }
  .advanced-footer button { min-height: 24px; padding: 3px 8px; border: 1px solid var(--border-faint); border-radius: 4px; background: transparent; color: var(--muted-strong); }
  .advanced-footer button:hover:not(:disabled) { border-color: var(--accent-strong); background: var(--hover-surface); color: var(--text-strong); }
  .slop-control,
  .advanced-grid label,
  .crossover-grid label { min-width: 0; display: grid; grid-template-columns: 58px minmax(80px, 1fr) 58px; align-items: center; gap: 7px; color: var(--muted); font-size: 10px; }
  .slop-control { grid-template-columns: 35px minmax(100px, 1fr) 42px; }
  .side-control { min-width: 0; display: grid; grid-template-columns: auto minmax(80px, 1fr) 42px; align-items: center; gap: 7px; color: var(--muted); font-size: 10px; }
  .side-toggle { display: inline-flex; align-items: center; gap: 4px; color: var(--text-strong); white-space: nowrap; }
  .side-toggle input { margin: 0; }
  .side-control.inactive input[type='range'],
  .side-control.inactive output { opacity: 0.45; }
  input[type='range'] { width: 100%; min-width: 0; accent-color: var(--accent-strong); }
  .slop-slider[type='range'] {
    accent-color: color-mix(in srgb, var(--accent-strong), #fff3ad var(--slop-pulse));
    filter: drop-shadow(0 0 4px rgb(255 243 173 / var(--slop-glow)));
    transition: accent-color 140ms ease-out, filter 140ms ease-out;
  }
  output { color: var(--text-strong); text-align: right; font-variant-numeric: tabular-nums; }
  .slop-value { display: grid; justify-items: end; line-height: 1.05; }
  .slop-value small { color: var(--muted); font-size: 8px; white-space: nowrap; }
  .control-name { color: var(--text-strong); font-weight: 700; }
  .advanced-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px 14px; padding-top: 2px; }
  .crossover-section { display: grid; gap: 6px; padding-top: 3px; border-top: 1px solid var(--border-faint); }
  .section-label { color: var(--text-strong); font-size: 10px; font-weight: 700; }
  .section-label span { color: var(--muted); font-weight: 400; }
  .crossover-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px 14px; }
  .advanced-footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--muted); font-size: 9px; }
  .advanced-footer button { display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; }
  .advanced-footer button:disabled { opacity: 0.4; }
  .advanced-footer .material-symbols-outlined { font-size: 14px; }
  @container (max-width: 460px) {
    .advanced-grid,
    .crossover-grid { grid-template-columns: 1fr; }
    .advanced-footer { align-items: flex-start; flex-direction: column; }
  }
</style>
