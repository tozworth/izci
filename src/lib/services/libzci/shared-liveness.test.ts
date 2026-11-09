import { describe, expect, it } from 'vitest';
import {
  buildSharedLiveness,
  isAttachedLiveness,
  validateSharedLiveness
} from './shared-liveness';
import { idleScanObservation } from './scan-observation';

describe('shared liveness payload', () => {
  it('builds and validates owner liveness', () => {
    const payload = buildSharedLiveness('granted', idleScanObservation(), 4);
    expect(payload).toEqual({
      access: 'granted',
      scan: idleScanObservation(),
      revision: 4,
      ownership: 'owner'
    });
    expect(() => validateSharedLiveness(payload)).not.toThrow();
    expect(isAttachedLiveness(payload)).toBe(false);
    expect(isAttachedLiveness({ ...payload, ownership: 'attached' })).toBe(true);
  });

  it('allows null revisions before the first snapshot', () => {
    const payload = buildSharedLiveness('', idleScanObservation(), null);
    expect(payload.revision).toBeNull();
    expect(() => validateSharedLiveness({ ...payload, revision: undefined })).not.toThrow();
  });

  it('rejects malformed payloads before stores', () => {
    const base = buildSharedLiveness('granted', idleScanObservation(), 1);
    expect(() => buildSharedLiveness(42 as never, idleScanObservation(), 1)).toThrow('access');
    expect(() => buildSharedLiveness('granted', { ...idleScanObservation(), state: 'bogus' } as never, 1)).toThrow();
    expect(() => buildSharedLiveness('granted', idleScanObservation(), -1)).toThrow('revision');
    expect(() => validateSharedLiveness(null)).toThrow('expected an object');
    expect(() => validateSharedLiveness({ ...base, ownership: 'lost' })).toThrow('ownership');
  });
});
