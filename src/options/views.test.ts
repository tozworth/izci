import { describe, expect, it } from 'vitest';
import { buildOptionsWindowPath } from './views';

describe('options window path flag carry', () => {
  it('builds bare and view paths without a flag by default', () => {
    expect(buildOptionsWindowPath('appearance', '')).toBe('/options.html');
    expect(buildOptionsWindowPath('playback', '')).toBe('/options.html?view=playback');
    expect(buildOptionsWindowPath('appearance')).toBe('/options.html');
  });

  it('carries the flag-gated profile binding from the given search', () => {
    expect(buildOptionsWindowPath('appearance', '?libzci-profile=1')).toBe('/options.html?libzci-profile=1');
    expect(buildOptionsWindowPath('playback', '?libzci-profile=1')).toBe(
      '/options.html?view=playback&libzci-profile=1'
    );
    expect(buildOptionsWindowPath('appearance', '?view=tracks&libzci-profile=1')).toBe(
      '/options.html?libzci-profile=1'
    );
  });

  it('never adds the flag when absent or not enabled', () => {
    for (const search of ['', '?view=playback', '?libzci-profile=0', '?libzci-profile=', '?libzci-profile=2', '?other=1']) {
      expect(buildOptionsWindowPath('playback', search)).toBe('/options.html?view=playback');
    }
    expect(buildOptionsWindowPath('appearance', '?libzci-profile=0')).toBe('/options.html');
  });
});
