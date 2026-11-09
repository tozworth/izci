import { describe, expect, it } from 'vitest';
import { buildIngestRequest, validateIngestRequest } from './ingest-request';

describe('core ingest request boundary', () => {
  it('builds validated ingest requests', () => {
    const files = [new File(['audio'], 'one.mp3'), new File(['audio'], 'two.ogg')];
    const built = buildIngestRequest(files, [], true, 'req-1/ingest');
    expect(built.files).toHaveLength(2);
    expect(built.handles).toEqual([]);
    expect(built.open).toBe(true);
    expect(() => validateIngestRequest(built)).not.toThrow();
  });

  it('requires parallel handles when present', () => {
    const files = [new File(['a'], 'one.mp3'), new File(['b'], 'two.mp3')];
    expect(() => buildIngestRequest(files, [{}], true, 'req-2/ingest')).toThrow('one per file');
    expect(() =>
      buildIngestRequest(files, [{}, {}], true, 'req-2/ingest')
    ).not.toThrow();
  });

  it('rejects empty batches and oversized files', () => {
    expect(() => buildIngestRequest([], [], true, 'req-3/ingest')).toThrow('1..10000');
    // 64 MiB modules fail at open/probe time, not ingest: large ordinary
    // audio ingests like the crude (1 GiB decode guard).
    const largeAudio = new File([new Uint8Array(64 * 1024 * 1024 + 1)], 'large.wav');
    expect(() => buildIngestRequest([largeAudio], [], true, 'req-4/ingest')).not.toThrow();
    const huge = new File(['audio'], 'huge.wav');
    Object.defineProperty(huge, 'size', { value: 1_073_741_824 + 1 });
    expect(() => buildIngestRequest([huge], [], true, 'req-5/ingest')).toThrow('1 GiB');
  });
});
