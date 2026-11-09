import { describe, expect, it } from 'vitest';
import { INGEST_MAX_FILES } from './ingest-request';
import { splitIngestBatches } from './ingest-batch';

function file(name: string): File {
  return new File(['audio'], name);
}

describe('ingest batch splitter', () => {
  it('passes a small drop through as one validated batch', () => {
    const batches = splitIngestBatches([file('a.mp3'), file('b.mp3')], [], false, () => 'req-0/ingest');
    expect(batches).toHaveLength(1);
    expect(batches[0]?.files.map((entry) => entry.name)).toEqual(['a.mp3', 'b.mp3']);
    expect(batches[0]?.handles).toEqual([]);
    expect(batches[0]?.open).toBe(false);
    expect(batches[0]?.request).toBe('req-0/ingest');
  });

  it('keeps handle pairing with its file across the split', () => {
    const files = [file('a.mp3'), file('b.mp3'), file('c.mp3')];
    const handles = [{ h: 'a' }, { h: 'b' }, { h: 'c' }];
    const batches = splitIngestBatches(files, handles, true, (batch) => `req-${batch}/ingest`);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.handles).toEqual(handles);
  });

  it('splits an oversized drop into 10k-capped batches in order', () => {
    const total = INGEST_MAX_FILES + 1;
    const files: File[] = [];
    for (let index = 0; index < total; index += 1) files.push(file(`t-${index}.mp3`));
    const batches = splitIngestBatches(files, [], true, (batch) => `req-${batch}/ingest`);
    expect(batches).toHaveLength(2);
    expect(batches[0]?.files).toHaveLength(INGEST_MAX_FILES);
    expect(batches[1]?.files).toHaveLength(1);
    expect(batches[0]?.files[0]?.name).toBe('t-0.mp3');
    expect(batches[0]?.files[INGEST_MAX_FILES - 1]?.name).toBe(`t-${INGEST_MAX_FILES - 1}.mp3`);
    expect(batches[1]?.files[0]?.name).toBe(`t-${INGEST_MAX_FILES}.mp3`);
    expect(batches.map((batch) => batch.request)).toEqual(['req-0/ingest', 'req-1/ingest']);
  });

  it('rejects empty drops and mismatched handles', () => {
    expect(() => splitIngestBatches([], [])).toThrow('non-empty');
    expect(() => splitIngestBatches([file('a.mp3'), file('b.mp3')], [{}])).toThrow('one per file');
    expect(() => splitIngestBatches([file('a.mp3')], [], 'yes' as never)).toThrow('open');
  });
});
