import { describe, expect, it } from 'vitest';
import {
  SCAN_BATCH_MAX,
  SCAN_BATCH_MIN,
  SCAN_BATCH_TOKEN_MAX,
  scanBatchCount,
  validateStageBatch
} from './scan-batch';

describe('scan staging batches', () => {
  it('validates batch envelopes', () => {
    expect(() => validateStageBatch('scan-1-abc', [{}])).not.toThrow();
    expect(() => validateStageBatch('scan-1-abc', new Array(256).fill({}))).not.toThrow();
    expect(() => validateStageBatch('', [{}])).toThrow();
    expect(() => validateStageBatch('scan-1-abc', [])).toThrow('1..256');
    expect(() => validateStageBatch('scan-1-abc', new Array(257).fill({}))).toThrow('1..256');
  });

  it('counts batches for entry totals', () => {
    expect(scanBatchCount(0)).toBe(0);
    expect(scanBatchCount(256)).toBe(1);
    expect(scanBatchCount(257)).toBe(2);
    expect(() => scanBatchCount(-1)).toThrow();
  });

  it('pins the batch and token budgets', () => {
    expect(SCAN_BATCH_MIN).toBe(1);
    expect(SCAN_BATCH_MAX).toBe(256);
    expect(SCAN_BATCH_TOKEN_MAX).toBe(128);
  });

  it('holds tokens to 1..128 chars without NUL', () => {
    expect(() => validateStageBatch('t'.repeat(128), [{}])).not.toThrow();
    for (const token of ['', 't'.repeat(129), 'has\0nul', 7 as unknown, null as unknown, undefined as unknown] as unknown[]) {
      expect(() => validateStageBatch(token as never, [{}])).toThrow('scan token');
    }
    // The valid envelope still stages after the rejection sweep.
    expect(() => validateStageBatch('scan-1-abc', [{}])).not.toThrow();
  });

  it('rejects non-array batch payloads', () => {
    for (const media of ['entry', 7, null, undefined, {}] as unknown[]) {
      expect(() => validateStageBatch('scan-1-abc', media as never)).toThrow('1..256');
    }
    expect(() => validateStageBatch('scan-1-abc', new Array(1).fill({}))).not.toThrow();
  });

  it('counts batches with ceiling division', () => {
    expect(scanBatchCount(0)).toBe(0);
    expect(scanBatchCount(1)).toBe(1);
    expect(scanBatchCount(255)).toBe(1);
    expect(scanBatchCount(256)).toBe(1);
    expect(scanBatchCount(257)).toBe(2);
    expect(scanBatchCount(512)).toBe(2);
    expect(scanBatchCount(513)).toBe(3);
    expect(scanBatchCount(100_000)).toBe(391);
    for (const total of [-1, -100, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '257' as unknown, null as unknown, undefined as unknown] as unknown[]) {
      expect(() => scanBatchCount(total as never)).toThrow('scan entry total');
    }
  });
});
