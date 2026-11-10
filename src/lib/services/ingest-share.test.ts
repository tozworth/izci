import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from '$lib/services/libzci/flagged-binding';
import { CoreSourceRegistry } from '$lib/services/libzci/source-registry';
import {
  INGEST_SHARE_MAX_FILES,
  INGEST_SHARE_SOURCE,
  shareIngestedBatch,
  startIngestShareListener,
  type IngestShareTransport
} from './ingest-share';

function fakeChannel() {
  const messages: unknown[] = [];
  const listeners = new Set<(event: { data?: unknown }) => void>();
  const channel: IngestShareTransport = {
    postMessage: (message: unknown) => {
      messages.push(message);
    },
    addEventListener: (_type, listener) => {
      listeners.add(listener);
    },
    removeEventListener: (_type, listener) => {
      listeners.delete(listener);
    }
  };
  return {
    channel,
    messages,
    emit: (data: unknown) => {
      for (const listener of [...listeners]) listener({ data });
    },
    listenerCount: () => listeners.size
  };
}

function publishRegistry() {
  const registry = new CoreSourceRegistry();
  setFlaggedBinding({ store: { registry } } as unknown as FlaggedBinding);
  return registry;
}

describe('ingest share', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('posts valid batches to the channel', () => {
    const fake = fakeChannel();
    const files = [new File(['a'], 'a.mp3'), new File(['b'], 'b.ogg')];
    shareIngestedBatch('9/pick', files, fake.channel);
    expect(fake.messages).toEqual([{ source: INGEST_SHARE_SOURCE, request: '9/pick', files }]);
  });

  it('skips invalid batches and channel failures without throwing', () => {
    const fake = fakeChannel();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(() => shareIngestedBatch('', [new File(['a'], 'a.mp3')], fake.channel)).not.toThrow();
    expect(() => shareIngestedBatch('9/pick', [], fake.channel)).not.toThrow();
    expect(() => shareIngestedBatch('9/pick', ['nope'] as never, fake.channel)).not.toThrow();
    expect(() =>
      shareIngestedBatch('9/pick', new Array(INGEST_SHARE_MAX_FILES + 1).fill(new File(['x'], 'x.mp3')), fake.channel)
    ).not.toThrow();
    expect(() => shareIngestedBatch('9/pick', [new File(['a'], 'a.mp3')], null)).not.toThrow();
    expect(fake.messages).toEqual([]);
    expect(warn).toHaveBeenCalled();
    const exploding: IngestShareTransport = {
      postMessage: () => {
        throw new Error('channel down');
      },
      addEventListener: () => undefined,
      removeEventListener: () => undefined
    };
    expect(() => shareIngestedBatch('9/pick', [new File(['a'], 'a.mp3')], exploding)).not.toThrow();
  });

  it('registers foreign batches locally and nudges the caller', () => {
    const registry = publishRegistry();
    const fake = fakeChannel();
    const nudged: unknown[] = [];
    const stop = startIngestShareListener({
      channel: fake.channel,
      onRegistered: (batch) => nudged.push(batch)
    });
    const files = [new File(['a'], 'a.mp3')];
    fake.emit({ source: INGEST_SHARE_SOURCE, request: '9/pick', files });
    expect(registry.has('9/pick/0')).toBe(true);
    expect(registry.resolveLoad({
      occurrence: 1,
      source: { key: '9/pick/0', kind: 'ephemeral', locator: '9/pick/0', display_path: 'a.mp3' },
      position_seconds: 0,
      subsong: null,
      autoplay: true
    })).toBe(files[0]);
    expect(nudged).toEqual([{ request: '9/pick', files }]);
    stop();
    expect(fake.listenerCount()).toBe(0);
  });

  it('ignores foreign garbage and stays silent while the flag is off', () => {
    const fake = fakeChannel();
    const nudged: unknown[] = [];
    const stop = startIngestShareListener({
      channel: fake.channel,
      onRegistered: (batch) => nudged.push(batch)
    });
    // No binding published: registrations go nowhere, nothing nudges.
    fake.emit({ source: INGEST_SHARE_SOURCE, request: '9/pick', files: [new File(['a'], 'a.mp3')] });
    fake.emit({ source: 'something-else', request: '9/pick', files: [new File(['a'], 'a.mp3')] });
    fake.emit({ source: INGEST_SHARE_SOURCE, request: '', files: [new File(['a'], 'a.mp3')] });
    fake.emit({ source: INGEST_SHARE_SOURCE, request: '9/pick', files: [] });
    fake.emit(null);
    expect(nudged).toEqual([]);
    const registry = publishRegistry();
    fake.emit({ source: INGEST_SHARE_SOURCE, request: '9/pick', files: [] });
    expect(registry.size).toBe(0);
    stop();
  });
});
