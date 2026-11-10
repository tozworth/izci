import { describe, expect, it } from 'vitest';
import { guardTransportCommand } from './transport-guard';

const CONTROLS = ['seek', 'subsong', 'volume', 'mute'];
const BYPASSES = ['pause', 'stop', 'dispose'];
const DENIED_ACCESS = [
  '',
  'checking',
  'no selected source',
  'non-restorable: Plain File selection; choose it again after reload',
  'access-required: denied',
  'unavailable: device lost'
];

describe('transport command guard', () => {
  it('lets pause/stop/dispose through without access', () => {
    for (const kind of ['pause', 'stop', 'dispose']) {
      expect(guardTransportCommand(kind, '')).toEqual({ allowed: true, restoreFirst: false });
      expect(guardTransportCommand(kind, 'access-required: denied')).toEqual({ allowed: true, restoreFirst: false });
    }
  });

  it('plays with restore-first unless granted', () => {
    expect(guardTransportCommand('play', 'granted')).toEqual({ allowed: true, restoreFirst: false });
    const gated = guardTransportCommand('play', '');
    expect(gated.allowed).toBe(true);
    expect(gated.restoreFirst).toBe(true);
  });

  it('requires granted access for seeks and controls', () => {
    expect(guardTransportCommand('seek', 'granted')).toEqual({ allowed: true, restoreFirst: false });
    expect(guardTransportCommand('seek', '').allowed).toBe(false);
    expect(guardTransportCommand('volume', 'checking').allowed).toBe(false);
    expect(guardTransportCommand('subsong', 'granted').allowed).toBe(true);
  });

  it('lets every known command through on granted access', () => {
    for (const kind of ['play', 'pause', 'stop', 'seek', 'subsong', 'volume', 'mute', 'dispose']) {
      expect(guardTransportCommand(kind, 'granted')).toEqual({ allowed: true, restoreFirst: false });
    }
  });

  it('keeps pause/stop/dispose unconditional on every access string', () => {
    for (const kind of BYPASSES) {
      for (const access of ['granted', ...DENIED_ACCESS]) {
        expect(guardTransportCommand(kind, access)).toEqual({ allowed: true, restoreFirst: false });
      }
    }
  });

  it('plays restore-first on every non-granted access with the detail as reason', () => {
    for (const access of DENIED_ACCESS) {
      const gated = guardTransportCommand('play', access);
      expect(gated.allowed).toBe(true);
      expect(gated.restoreFirst).toBe(true);
      expect(gated.reason).toBe(access === '' ? 'Select a queue occurrence' : access);
    }
  });

  it('denies seeks and controls on every non-granted access with the detail as reason', () => {
    for (const kind of CONTROLS) {
      for (const access of DENIED_ACCESS) {
        const gated = guardTransportCommand(kind, access);
        expect(gated.allowed).toBe(false);
        expect(gated.restoreFirst).toBe(false);
        expect(gated.reason).toBe(access === '' ? 'Select a queue occurrence' : access);
      }
    }
    // The valid grants still pass after the denial sweep.
    for (const kind of CONTROLS) {
      expect(guardTransportCommand(kind, 'granted')).toEqual({ allowed: true, restoreFirst: false });
    }
  });

  it('treats unknown kinds as guarded controls, not bypasses', () => {
    expect(guardTransportCommand('dance', 'granted')).toEqual({ allowed: true, restoreFirst: false });
    expect(guardTransportCommand('dance', '')).toEqual({
      allowed: false,
      restoreFirst: false,
      reason: 'Select a queue occurrence'
    });
    expect(guardTransportCommand('dance', 'access-required: denied')).toEqual({
      allowed: false,
      restoreFirst: false,
      reason: 'access-required: denied'
    });
  });
});
