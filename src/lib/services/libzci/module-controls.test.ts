import { describe, expect, it } from 'vitest';
import { MODULE_MAX_LOOPS, planModuleCommands } from './module-controls';
import type { ModulePlaybackSettings } from '$lib/types';

function settings(overrides: Partial<ModulePlaybackSettings> = {}): ModulePlaybackSettings {
  return {
    repeatCount: 0,
    stereoSeparation: 100,
    panStrength: 100,
    interpolationFilter: 1,
    ramping: 'normal',
    hivelyRampingMs: 8,
    tempoFactor: 1,
    pitchFactor: 1,
    ...overrides
  } as ModulePlaybackSettings;
}

describe('module engine command planner', () => {
  it('sends interpolation, ramping, speed, pitch and finite loops to OpenMPT', () => {
    const plan = planModuleCommands(
      settings({ interpolationFilter: 4, repeatCount: 2, tempoFactor: 1.25, pitchFactor: 0.75 }),
      false,
      3
    );
    expect(plan).toEqual({
      commands: [
        { kind: 'interpolation', value: 4 },
        { kind: 'ramping', value: 3 },
        { kind: 'speed', value: 1.25 },
        { kind: 'pitch', value: 0.75 },
        { kind: 'loops', value: 2 }
      ],
      mappedInfiniteRepeat: false
    });
  });

  it('sends interpolation and finite loops to Hively, never ramping/speed/pitch', () => {
    const plan = planModuleCommands(
      settings({ interpolationFilter: 4, repeatCount: 2, tempoFactor: 1.25, pitchFactor: 0.75 }),
      true,
      3
    );
    expect(plan).toEqual({
      commands: [
        { kind: 'interpolation', value: 4 },
        { kind: 'loops', value: 2 }
      ],
      mappedInfiniteRepeat: false
    });
  });

  it('maps infinite repeats to 16 finite loops on both engines', () => {
    for (const isHively of [false, true]) {
      const plan = planModuleCommands(settings({ repeatCount: -1 }), isHively, 0);
      expect(plan.commands.at(-1)).toEqual({ kind: 'loops', value: MODULE_MAX_LOOPS });
      expect(plan.mappedInfiniteRepeat).toBe(true);
    }
  });

  it('collapses non-finite repeats to single-play and clamps large counts', () => {
    expect(planModuleCommands(settings({ repeatCount: Number.NaN }), false, 0).commands.at(-1))
      .toEqual({ kind: 'loops', value: 0 });
    expect(planModuleCommands(settings({ repeatCount: 32 }), true, 0).commands.at(-1))
      .toEqual({ kind: 'loops', value: 16 });
    expect(planModuleCommands(settings({ repeatCount: 32 }), true, 0).mappedInfiniteRepeat).toBe(false);
  });

  it('skips non-finite interpolation, tempo and pitch factors', () => {
    const plan = planModuleCommands(
      settings({ interpolationFilter: Number.NaN as never, tempoFactor: Number.NaN, pitchFactor: Number.POSITIVE_INFINITY }),
      false,
      0
    );
    expect(plan.commands).toEqual([
      { kind: 'ramping', value: 0 },
      { kind: 'loops', value: 0 }
    ]);
  });

  it('keeps default playback at provider defaults on both engines', () => {
    expect(planModuleCommands(settings(), false, 0).commands).toEqual([
      { kind: 'interpolation', value: 1 },
      { kind: 'ramping', value: 0 },
      { kind: 'speed', value: 1 },
      { kind: 'pitch', value: 1 },
      { kind: 'loops', value: 0 }
    ]);
    expect(planModuleCommands(settings(), true, 0).commands).toEqual([
      { kind: 'interpolation', value: 1 },
      { kind: 'loops', value: 0 }
    ]);
  });
});
