import { describe, expect, it } from 'vitest';
import { INGEST_MAX_FILES, type CoreIngestRequest } from './ingest-request';
import { postIngestBatches, splitIngestBatches, type IngestBatchPost } from './ingest-batch';
import type { CoreProfileOutcome } from './owner-client';

function file(name: string): File {
  return new File(['audio'], name);
}

function outcome(revision: number): CoreProfileOutcome {
  return { duplicate: false, appended: [], revision, load: null, stop: false };
}

/** Stub channel post: records requests, returns canned outcomes. */
function stubPost(failOn = -1): { post: IngestBatchPost; posted: CoreIngestRequest[] } {
  const posted: CoreIngestRequest[] = [];
  const post: IngestBatchPost = (request) => {
    posted.push(request);
    if (posted.length === failOn) return Promise.reject(new Error('owner ingest failed'));
    return Promise.resolve(outcome(posted.length));
  };
  return { post, posted };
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

describe('ingest batch posting', () => {
  it('posts one batch in order and collects the outcome', async () => {
    const { post, posted } = stubPost();
    const outcomes = await postIngestBatches(post, [file('a.mp3')], [{ h: 'a' }], false, () => 'drop-0/ingest');
    expect(posted).toHaveLength(1);
    expect(posted[0]?.files.map((entry) => entry.name)).toEqual(['a.mp3']);
    expect(posted[0]?.handles).toEqual([{ h: 'a' }]);
    expect(posted[0]?.open).toBe(false);
    expect(posted[0]?.request).toBe('drop-0/ingest');
    expect(outcomes).toEqual([outcome(1)]);
  });

  it('posts oversized drops batch by batch in drop order', async () => {
    const { post, posted } = stubPost();
    const files: File[] = [];
    for (let index = 0; index < INGEST_MAX_FILES + 1; index += 1) files.push(file(`t-${index}.mp3`));
    const outcomes = await postIngestBatches(post, files, [], true, (batch) => `drop-${batch}/ingest`);
    expect(posted).toHaveLength(2);
    expect(posted.map((request) => request.request)).toEqual(['drop-0/ingest', 'drop-1/ingest']);
    expect(posted[0]?.files).toHaveLength(INGEST_MAX_FILES);
    expect(posted[1]?.files).toHaveLength(1);
    expect(outcomes).toEqual([outcome(1), outcome(2)]);
  });

  it('validates before posting anything', async () => {
    const { post, posted } = stubPost();
    await expect(postIngestBatches(post, [], [])).rejects.toThrow('non-empty');
    await expect(postIngestBatches(post, [file('a.mp3'), file('b.mp3')], [{}])).rejects.toThrow('one per file');
    expect(posted).toEqual([]);
  });

  it('propagates batch failures after earlier batches landed', async () => {
    const { post, posted } = stubPost(2);
    const files: File[] = [];
    for (let index = 0; index < INGEST_MAX_FILES + 1; index += 1) files.push(file(`t-${index}.mp3`));
    await expect(postIngestBatches(post, files)).rejects.toThrow('owner ingest failed');
    expect(posted).toHaveLength(2);
  });
});
