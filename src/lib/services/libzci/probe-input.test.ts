import { describe, expect, it } from 'vitest';
import {
  buildProbeMediaInput,
  durationSecondsForFacts,
  probeKindForFacts,
  sourceRevisionForFile,
  validateProbeMediaInput,
  validateStageMediaBatch,
  type ProbeMediaInput
} from './probe-input';

const source = { key: 'cap/file', kind: 'browser_handle' as const, locator: 'cap/file', display_path: 'Music/one.mp3' };

function audioFacts(provider: string, total: number | null = 48_000) {
  return {
    kind: 'audio' as const,
    facts: { provider: { id: provider }, rate: 48_000, total, comments: [], normalization_points: [] }
  };
}

describe('probe input boundary', () => {
  it('maps provider facts to catalog kinds', () => {
    expect(probeKindForFacts(audioFacts('org.openmpt.libopenmpt'))).toBe('module');
    expect(probeKindForFacts(audioFacts('hivelytracker.replay'))).toBe('module');
    expect(probeKindForFacts(audioFacts('org.xiph.opus'))).toBe('audio');
    expect(probeKindForFacts({ kind: 'image', facts: {} })).toBe('image');
  });

  it('binds source revisions and audio durations to live bytes', () => {
    expect(sourceRevisionForFile({ size: 100, lastModified: 7 })).toBe('100:7');
    expect(durationSecondsForFacts({ provider: { id: 'x' }, rate: 48_000, total: 96_000, comments: [] })).toBe(2);
    expect(durationSecondsForFacts({ provider: { id: 'x' }, rate: 48_000, total: null, comments: [] })).toBeUndefined();
    expect(() => sourceRevisionForFile({ size: -1, lastModified: 0 })).toThrow();
    expect(() => durationSecondsForFacts({ provider: { id: 'x' }, rate: 0, total: 10, comments: [] })).toThrow();
  });

  it('builds and validates staged media inputs', () => {
    const input = buildProbeMediaInput(source, { size: 10, lastModified: 3 }, 'audio', { title: 'One' });
    expect(input).toEqual({ source, source_revision: '10:3', kind: 'audio', metadata: { title: 'One' } });
    expect(() => validateProbeMediaInput(input)).not.toThrow();
    expect(() => buildProbeMediaInput(source, { size: 10, lastModified: 3 }, 'video' as never, {})).toThrow();
    expect(() => buildProbeMediaInput(source, { size: 10, lastModified: 3 }, 'audio', [] as never)).toThrow();
    const bad = { ...input, source_revision: '' };
    expect(() => validateProbeMediaInput(bad)).toThrow();
  });

  it('validates stage_scan batches with the 4 MiB cap', () => {
    const input: ProbeMediaInput = buildProbeMediaInput(source, { size: 10, lastModified: 3 }, 'audio', { title: 'One' });
    expect(() => validateStageMediaBatch('token-1', [input])).not.toThrow();
    expect(() => validateStageMediaBatch('', [input])).toThrow();
    expect(() => validateStageMediaBatch('token-1', [])).toThrow();
    expect(() =>
      validateStageMediaBatch('token-1', new Array(257).fill(input))
    ).toThrow();
    const huge = buildProbeMediaInput(source, { size: 10, lastModified: 3 }, 'audio', {
      blob: 'x'.repeat(4 * 1024 * 1024)
    });
    expect(() => validateStageMediaBatch('token-1', [huge])).toThrow('4 MiB');
  });
});
