import { describe, expect, it } from 'vitest';
import {
  CAPABILITY_MAX_KEY,
  CAPABILITY_MAX_REQUEST,
  makeFileStageKey,
  makeRootStageKey,
  makeScanFileKey,
  validateCapabilityKey
} from './capability-keys';

describe('core capability stage keys', () => {
  it('builds ingest, root, and scan keys', () => {
    expect(makeFileStageKey('req-1', 0)).toBe('req-1/0');
    expect(makeRootStageKey('req-1')).toBe('req-1/root');
    const digest = 'a'.repeat(64);
    expect(makeScanFileKey('cap/root', digest)).toBe(`cap/root/file/${digest}`);
    expect(() => validateCapabilityKey('cap/root')).not.toThrow();
  });

  it('rejects malformed requests, indices, and digests', () => {
    expect(() => makeFileStageKey('', 0)).toThrow();
    expect(() => makeFileStageKey('req/1', 0)).toThrow();
    expect(() => makeFileStageKey('req-1', -1)).toThrow();
    expect(() => makeRootStageKey('')).toThrow();
    expect(() => makeScanFileKey('cap/root', 'xyz')).toThrow();
    expect(() => validateCapabilityKey('')).toThrow();
    expect(() => validateCapabilityKey('x'.repeat(8193))).toThrow();
  });

  it('pins the key and request budgets', () => {
    expect(CAPABILITY_MAX_KEY).toBe(8_192);
    expect(CAPABILITY_MAX_REQUEST).toBe(256);
  });

  it('holds file stage indices to whole values in 0..9999', () => {
    for (const index of [0, 1, 9_999]) {
      expect(makeFileStageKey('req-1', index)).toBe(`req-1/${index}`);
    }
    for (const index of [10_000, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '3' as unknown, null as unknown, undefined as unknown] as unknown[]) {
      expect(() => makeFileStageKey('req-1', index as never)).toThrow('file stage index');
    }
  });

  it('rejects requests with slashes, NUL, overlong text, or missing text', () => {
    const overlong = 'r'.repeat(257);
    for (const request of ['', overlong, 'req/1', 'has\0nul', 7 as unknown, null as unknown, undefined as unknown] as unknown[]) {
      expect(() => makeFileStageKey(request as never, 0)).toThrow();
      expect(() => makeRootStageKey(request as never)).toThrow();
    }
    // The 256-char ceiling is inclusive; the valid request still stages after the sweep.
    const longest = 'r'.repeat(256);
    expect(makeFileStageKey(longest, 0)).toBe(`${longest}/0`);
    expect(makeRootStageKey(longest)).toBe(`${longest}/root`);
  });

  it('holds scan digests to 64 lowercase hex chars', () => {
    const lower = '0123456789abcdef'.repeat(4);
    expect(makeScanFileKey('cap/root', lower)).toBe(`cap/root/file/${lower}`);
    for (const digest of ['xyz', 'a'.repeat(63), 'a'.repeat(65), 'A'.repeat(64), 'g'.repeat(64), '', 42 as unknown, null as unknown, undefined as unknown] as unknown[]) {
      expect(() => makeScanFileKey('cap/root', digest as never)).toThrow('scan digest');
    }
  });

  it('rejects root keys that push composed scan keys over budget', () => {
    const digest = 'b'.repeat(64);
    // "/file/" (6) + digest (64) leaves 8122 chars for the root key.
    expect(() => makeScanFileKey('r'.repeat(8122), digest)).not.toThrow();
    expect(() => makeScanFileKey('r'.repeat(8123), digest)).toThrow('scan file key');
    for (const rootKey of ['', 'has\0nul', 9 as unknown] as unknown[]) {
      expect(() => makeScanFileKey(rootKey as never, digest)).toThrow();
    }
  });

  it('rejects NUL and non-string keys while keeping key spaces disjoint', () => {
    for (const key of ['has\0nul', 5 as unknown, null as unknown, undefined as unknown] as unknown[]) {
      expect(() => validateCapabilityKey(key as never)).toThrow();
    }
    expect(() => validateCapabilityKey('x'.repeat(8192))).not.toThrow();
    // Ingest, root, and scan shapes never collide for the same request.
    expect(makeFileStageKey('req-1', 0)).toBe('req-1/0');
    expect(makeRootStageKey('req-1')).toBe('req-1/root');
    expect(makeFileStageKey('req-1', 0)).not.toBe(makeRootStageKey('req-1'));
    expect(makeScanFileKey('req-1', 'c'.repeat(64))).toBe(`req-1/file/${'c'.repeat(64)}`);
  });
});
