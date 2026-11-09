import { describe, expect, it } from 'vitest';
import { planScanCall } from './scan-intent-map';

describe('scan execution intent dispatcher', () => {
  it('maps beginScan to the begin owner call', () => {
    expect(planScanCall({ action: 'beginScan', rootId: 7 })).toEqual({ method: 'beginScan', root: 7 });
  });

  it('maps cancelScan and finishScan to their token owner calls', () => {
    expect(planScanCall({ action: 'cancelScan', token: 'scan-1-abc' })).toEqual({
      method: 'cancelScan',
      token: 'scan-1-abc'
    });
    expect(planScanCall({ action: 'finishScan', token: 'scan-1-abc' })).toEqual({
      method: 'finishScan',
      token: 'scan-1-abc'
    });
  });

  it('rejects invalid root ids', () => {
    expect(() => planScanCall({ action: 'beginScan', rootId: 0 })).toThrow('scan root id');
    expect(() => planScanCall({ action: 'beginScan', rootId: -3 })).toThrow('scan root id');
    expect(() => planScanCall({ action: 'beginScan', rootId: 1.5 })).toThrow('scan root id');
    expect(() => planScanCall({ action: 'beginScan', rootId: Number.MAX_SAFE_INTEGER + 1 })).toThrow('scan root id');
  });

  it('rejects invalid scan tokens', () => {
    expect(() => planScanCall({ action: 'cancelScan', token: '' })).toThrow('scan token');
    expect(() => planScanCall({ action: 'finishScan', token: 'has\0nul' })).toThrow('scan token');
    expect(() => planScanCall({ action: 'cancelScan', token: 'x'.repeat(129) })).toThrow('scan token');
  });

  it('rejects unknown intents', () => {
    expect(() => planScanCall({ action: 'rescan' } as never)).toThrow('scan intent');
  });
});
