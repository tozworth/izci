import { describe, expect, it, vi, afterEach } from 'vitest';
import { get, writable } from 'svelte/store';
import {
  closeFlaggedBinding,
  getFlaggedBinding,
  setFlaggedBinding,
  type FlaggedBinding
} from './flagged-binding';
import { flaggedRestore } from './flagged-restore';
import { ingestAndPlanRestore, ingestSourceKey, registerIngestedSources } from './ingest-sources';
import type { CoreOwnerClient } from './owner-client';
import type { CoreProfileStore } from './profile-store';
import { CoreSourceRegistry } from './source-registry';
import type { QueueLoadLike } from './source-registry';

interface FakeStore {
  store: CoreProfileStore;
  access: ReturnType<typeof writable<string>>;
  ingest: ReturnType<typeof vi.fn>;
  restore: ReturnType<typeof vi.fn>;
}

function fakeStore(access = ''): FakeStore {
  const accessStore = writable(access);
  const ingest = vi.fn();
  const restore = vi.fn();
  const store = {
    client: { ingest, restore } as unknown as CoreOwnerClient,
    registry: new CoreSourceRegistry(),
    access: accessStore
  } as unknown as CoreProfileStore;
  return { store, access: accessStore, ingest, restore };
}

function publishFake(fake: FakeStore): void {
  setFlaggedBinding({ store: fake.store, close: () => undefined } as unknown as FlaggedBinding);
}

function loadFor(key: string): QueueLoadLike {
  return {
    occurrence: 1,
    source: { key, kind: 'ephemeral', locator: key, display_path: 'one.mp3' },
    position_seconds: 0,
    subsong: null,
    autoplay: true
  };
}

describe('ingest-to-restore bridge', () => {
  const teardowns: (() => void)[] = [];
  afterEach(() => {
    while (teardowns.length > 0) teardowns.pop()?.();
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('derives worker source keys and registers the batch', () => {
    expect(ingestSourceKey('9/pick', 0)).toBe('9/pick/0');
    expect(ingestSourceKey('9/pick', 3)).toBe('9/pick/3');
    const registry = new CoreSourceRegistry();
    const files = [new File(['a'], 'a.mp3'), new File(['b'], 'b.mp3')];
    registerIngestedSources(registry, '9/pick', files);
    expect(registry.has('9/pick/0')).toBe(true);
    expect(registry.has('9/pick/1')).toBe(true);
    expect(registry.has('9/pick/2')).toBe(false);
    expect(registry.resolveLoad(loadFor('9/pick/1'))).toBe(files[1]);
  });

  it('rejects while the flag is off', async () => {
    await expect(ingestAndPlanRestore([new File(['a'], 'a.mp3')])).rejects.toThrow('?libzci-profile=1');
  });

  it('ingests, registers, and plans a play when granted', async () => {
    const fake = fakeStore('granted');
    publishFake(fake);
    const file = new File(['audio'], 'one.mp3');
    fake.ingest.mockResolvedValue({
      outcome: { duplicate: false, appended: [1], revision: 2, load: null, stop: false },
      request: '2/pick'
    });
    fake.restore.mockResolvedValue(loadFor('2/pick/0'));
    teardowns.push(flaggedRestore.subscribe(() => undefined));

    const { outcome, plan, request } = await ingestAndPlanRestore([file]);
    expect(outcome.appended).toEqual([1]);
    expect(request).toBe('2/pick');
    expect(fake.store.registry.has('2/pick/0')).toBe(true);
    expect(plan).toEqual({
      action: 'play',
      file,
      occurrence: 1,
      positionSeconds: 0,
      subsong: null,
      autoplay: true,
      displayPath: 'one.mp3',
      extension: 'mp3',
      kind: 'stream'
    });
    expect(get(flaggedRestore)).toMatchObject({ status: 'ready' });
  });

  it('waits for granted access before planning', async () => {
    const fake = fakeStore('');
    publishFake(fake);
    const file = new File(['audio'], 'one.mp3');
    fake.ingest.mockResolvedValue({
      outcome: { duplicate: false, appended: [1], revision: 2, load: null, stop: false },
      request: '2/pick'
    });
    fake.restore.mockImplementation(async () => loadFor('2/pick/0'));
    teardowns.push(flaggedRestore.subscribe(() => undefined));

    const pending = ingestAndPlanRestore([file], { timeoutMs: 500 });
    // Access arrives late (worker snapshot round-trip); the plan still plays.
    fake.access.set('granted');
    const { plan } = await pending;
    expect(plan.action).toBe('play');
  });

  it('proceeds without granted access after the timeout', async () => {
    const fake = fakeStore('');
    publishFake(fake);
    fake.ingest.mockResolvedValue({
      outcome: { duplicate: false, appended: [1], revision: 2, load: null, stop: false },
      request: '2/pick'
    });
    fake.restore.mockResolvedValue(null);
    teardowns.push(flaggedRestore.subscribe(() => undefined));

    const { plan } = await ingestAndPlanRestore([new File(['a'], 'a.mp3')], { timeoutMs: 20 });
    expect(plan).toEqual({ action: 'select-track' });
  });

  it('propagates ingest failures without registering', async () => {
    const fake = fakeStore('granted');
    publishFake(fake);
    fake.ingest.mockRejectedValue(new Error('worker exploded'));
    teardowns.push(flaggedRestore.subscribe(() => undefined));

    await expect(ingestAndPlanRestore([new File(['a'], 'a.mp3')])).rejects.toThrow('worker exploded');
    expect(fake.store.registry.has('2/pick/0')).toBe(false);
    expect(fake.store.registry.size).toBe(0);
  });
});
