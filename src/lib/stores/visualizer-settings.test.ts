import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_VISUALIZER_SETTINGS, normalizeVisualizerSettings, visualizerSettings } from './visualizer-settings';

afterEach(() => visualizerSettings.reset());

describe('visualizer settings', () => {
  it('defaults to pre-Raf and preserves only explicit boolean tap preferences', () => {
    expect(normalizeVisualizerSettings({}).postRaf).toBe(false);
    expect(normalizeVisualizerSettings({ postRaf: 'true' }).postRaf).toBe(false);
    const settings = visualizerSettings.update({ postRaf: true });
    expect(normalizeVisualizerSettings(JSON.parse(JSON.stringify(settings))).postRaf).toBe(true);
    expect(visualizerSettings.reset().postRaf).toBe(false);
  });

  it('keeps MilkDrop selection and configuration through serialization', () => {
    const settings = visualizerSettings.update({
      style: 'milkdrop', milkDropPreset: '  My preset  ', milkDropCyclePresets: false,
      milkDropCycleSeconds: 90, milkDropBlendSeconds: 1.25, milkDropResolution: 0.5
    });
    expect(normalizeVisualizerSettings(JSON.parse(JSON.stringify(settings)))).toMatchObject({
      style: 'milkdrop', milkDropPreset: 'My preset', milkDropCyclePresets: false,
      milkDropCycleSeconds: 90, milkDropBlendSeconds: 1.25, milkDropResolution: 0.5
    });
    // Switching styles keeps each style's preferences in the shared store.
    visualizerSettings.update({ style: 'triangles' });
    expect(visualizerSettings.getSnapshot().milkDropResolution).toBe(0.5);
  });

  it('bounds triangle rhythm tweaks and keeps the sync offset in whole milliseconds', () => {
    expect(normalizeVisualizerSettings({
      triangleBeatSensitivity: 0, triangleSyncOffsetMs: 12.4, triangleKickResponse: -1,
      triangleSnareResponse: 9, triangleHatResponse: 'loud', triangleBackgroundFlash: 3
    })).toMatchObject({
      triangleBeatSensitivity: 0.25, triangleSyncOffsetMs: 12, triangleKickResponse: 0,
      triangleSnareResponse: 2, triangleHatResponse: DEFAULT_VISUALIZER_SETTINGS.triangleHatResponse,
      triangleBackgroundFlash: 2
    });
    expect(normalizeVisualizerSettings({ triangleSyncOffsetMs: -999 }).triangleSyncOffsetMs).toBe(-150);
    expect(normalizeVisualizerSettings({ triangleSyncOffsetMs: 999 }).triangleSyncOffsetMs).toBe(250);
  });

  it('bounds expensive rendering and timing settings and rejects malformed values', () => {
    expect(normalizeVisualizerSettings({
      style: 'invalid', milkDropPreset: {}, milkDropCyclePresets: 'false',
      milkDropCycleSeconds: -1, milkDropBlendSeconds: Infinity, milkDropResolution: 99,
      triangleMinSize: 0.8, triangleMaxSize: 0.1
    })).toMatchObject({
      style: DEFAULT_VISUALIZER_SETTINGS.style, milkDropPreset: '', milkDropCyclePresets: true,
      milkDropCycleSeconds: 5, milkDropBlendSeconds: DEFAULT_VISUALIZER_SETTINGS.milkDropBlendSeconds,
      milkDropResolution: 2, triangleMinSize: 0.8, triangleMaxSize: 0.8
    });
  });
});
