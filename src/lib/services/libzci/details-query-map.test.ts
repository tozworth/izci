import { describe, expect, it } from 'vitest';
import { planDetailsQuery } from './details-query-map';

describe('details-query intent dispatcher', () => {
  it('maps lyrics and artwork to their media owner queries', () => {
    expect(planDetailsQuery({ action: 'lyrics', media: 11 })).toEqual({ method: 'queryLyrics', media: 11 });
    expect(planDetailsQuery({ action: 'artwork', media: 12 })).toEqual({ method: 'queryArtwork', media: 12 });
  });

  it('maps rendition to the kind/edge owner query', () => {
    expect(planDetailsQuery({ action: 'rendition', media: 13, kind: 'artwork', maxEdge: 512 })).toEqual({
      method: 'queryRendition',
      media: 13,
      kind: 'artwork',
      maxEdge: 512
    });
    expect(planDetailsQuery({ action: 'rendition', media: 14, kind: 'image', maxEdge: 256 })).toEqual({
      method: 'queryRendition',
      media: 14,
      kind: 'image',
      maxEdge: 256
    });
  });

  it('rejects invalid media ids', () => {
    expect(() => planDetailsQuery({ action: 'lyrics', media: 0 })).toThrow('lyric media');
    expect(() => planDetailsQuery({ action: 'artwork', media: -2 })).toThrow('artwork media');
    expect(() => planDetailsQuery({ action: 'rendition', media: 1.5, kind: 'artwork', maxEdge: 512 })).toThrow(
      'rendition media'
    );
  });

  it('rejects invalid rendition kinds and edges', () => {
    expect(() => planDetailsQuery({ action: 'rendition', media: 13, kind: 'cover' as never, maxEdge: 512 })).toThrow(
      'rendition kind'
    );
    expect(() => planDetailsQuery({ action: 'rendition', media: 13, kind: 'artwork', maxEdge: 0 })).toThrow(
      'max_edge'
    );
    expect(() => planDetailsQuery({ action: 'rendition', media: 13, kind: 'artwork', maxEdge: 4096 })).toThrow(
      'max_edge'
    );
  });

  it('rejects unknown intents', () => {
    expect(() => planDetailsQuery({ action: 'cover' } as never)).toThrow('details-query intent');
  });
});
