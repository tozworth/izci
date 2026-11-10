import { describe, expect, it, vi, afterEach } from 'vitest';
import { get } from 'svelte/store';
import { createProfileBinding } from './profile-binding';
import { closeFlaggedBinding, getFlaggedBinding, setFlaggedBinding } from './flagged-binding';
import { flaggedRestore, idleFlaggedRestore, refreshFlaggedRestore, type FlaggedRestoreState } from './flagged-restore';
import type { QueueLoadLike } from './source-registry';

function mockDirectWorker(posted: unknown[]): { workerClass: unknown } {
  class MockWorker {
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror: unknown = null;
    constructor(public url: URL, public options: { type: string }) {}
    postMessage(message: unknown): void {
      posted.push(message);
    }
    terminate(): void {}
  }
  return { workerClass: MockWorker };
}

function loadFor(key: string, displayPath: string): QueueLoadLike {
  return {
    occurrence: 1,
    source: { key, kind: 'ephemeral', locator: key, display_path: displayPath },
    position_seconds: 2,
    subsong: null,
    autoplay: true
  };
}

function restoreRequest(posted: unknown[]): { request: string } {
  const found = posted.filter((message) => (message as { type?: string }).type === 'restore').at(-1) as
    | { request: string }
    | undefined;
  if (!found) throw new Error('expected a restore post');
  return found;
}

function snapshot(revision: number, access: string) {
  return {
    type: 'snapshot' as const,
    profile: {
      revision,
      catalog_revision: revision,
      sources: [],
      queue: { items: [], current: null, up_next: [] },
      position_seconds: 0
    },
    access
  };
}

describe('flagged cold-start restore', () => {
  const teardowns: (() => void)[] = [];
  afterEach(() => {
    while (teardowns.length > 0) teardowns.pop()?.();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedBinding()).toBeNull();
  });

  it('stays idle while no binding is published', () => {
    expect(get(flaggedRestore)).toEqual(idleFlaggedRestore());
    expect(idleFlaggedRestore()).not.toBe(idleFlaggedRestore());
  });

  it('restores an empty queue to select-track', async () => {
    const posted: unknown[] = [];
    const { workerClass } = mockDirectWorker(posted);
    vi.stubGlobal('Worker', workerClass as never);
    const binding = createProfileBinding('default');
    const values: FlaggedRestoreState[] = [];
    teardowns.push(flaggedRestore.subscribe((value) => values.push(value)));
    setFlaggedBinding(binding);

    expect(get(flaggedRestore)).toEqual({ status: 'restoring' });
    binding.store.client.handleMessage({
      type: 'result',
      request: restoreRequest(posted).request,
      value: null
    });
    await vi.waitFor(() => {
      expect(get(flaggedRestore)).toEqual({ status: 'ready', plan: { action: 'select-track' } });
    });
    expect(values[0]).toEqual({ status: 'idle' });
    expect(values).toContainEqual({ status: 'restoring' });
    closeFlaggedBinding('test done');
    expect(get(flaggedRestore)).toEqual(idleFlaggedRestore());
    binding.close();
  });

  it('restores a resolvable load to a play plan under granted access', async () => {
    const posted: unknown[] = [];
    const { workerClass } = mockDirectWorker(posted);
    vi.stubGlobal('Worker', workerClass as never);
    const binding = createProfileBinding('default');
    const file = new File(['audio'], 'one.mp3');
    binding.store.registry.register('svelte/a', file);
    binding.store.client.handleMessage(snapshot(2, 'granted'));
    teardowns.push(flaggedRestore.subscribe(() => undefined));
    setFlaggedBinding(binding);

    binding.store.client.handleMessage({
      type: 'result',
      request: restoreRequest(posted).request,
      value: loadFor('svelte/a', '/music/one.mp3')
    });
    await vi.waitFor(() => {
      expect(get(flaggedRestore)).toEqual({
        status: 'ready',
        plan: { action: 'play', file, occurrence: 1, positionSeconds: 2, subsong: null, autoplay: true, displayPath: '/music/one.mp3', extension: 'mp3', kind: 'stream' }
      });
    });
    closeFlaggedBinding('test done');
    binding.close();
  });

  it('surfaces owner restore failures without planning', async () => {
    const posted: unknown[] = [];
    const { workerClass } = mockDirectWorker(posted);
    vi.stubGlobal('Worker', workerClass as never);
    const binding = createProfileBinding('default');
    teardowns.push(flaggedRestore.subscribe(() => undefined));
    setFlaggedBinding(binding);

    binding.store.client.handleMessage({
      type: 'result',
      request: restoreRequest(posted).request,
      error: 'worker exploded'
    });
    await vi.waitFor(() => {
      expect(get(flaggedRestore)).toEqual({ status: 'error', message: 'worker exploded' });
    });
    closeFlaggedBinding('test done');
    binding.close();
  });

  it('re-runs on swap and ignores the orphaned run', async () => {
    const posted: unknown[] = [];
    const { workerClass } = mockDirectWorker(posted);
    vi.stubGlobal('Worker', workerClass as never);
    const first = createProfileBinding('first');
    const second = createProfileBinding('second');
    const values: FlaggedRestoreState[] = [];
    teardowns.push(flaggedRestore.subscribe((value) => values.push(value)));
    setFlaggedBinding(first);
    const firstRequest = restoreRequest(posted).request;

    // Swap before the first restore answers; the orphaned answer must not publish.
    setFlaggedBinding(second);
    const secondRequest = restoreRequest(posted).request;
    expect(secondRequest).not.toBe(firstRequest);
    first.store.client.handleMessage({ type: 'result', request: firstRequest, value: null });
    await Promise.resolve();
    expect(get(flaggedRestore)).toEqual({ status: 'restoring' });

    second.store.client.handleMessage({ type: 'result', request: secondRequest, value: null });
    await vi.waitFor(() => {
      expect(get(flaggedRestore)).toEqual({ status: 'ready', plan: { action: 'select-track' } });
    });
    // Exactly one ready publication despite two answered restores.
    expect(values.filter((value) => value.status === 'ready')).toHaveLength(1);
    closeFlaggedBinding('test done');
    first.close();
    second.close();
  });

  it('stops publishing to unsubscribed readers', async () => {
    const posted: unknown[] = [];
    const { workerClass } = mockDirectWorker(posted);
    vi.stubGlobal('Worker', workerClass as never);
    const binding = createProfileBinding('default');
    setFlaggedBinding(binding);
    const values: FlaggedRestoreState[] = [];
    const unsubscribe = flaggedRestore.subscribe((value) => values.push(value));
    const seen = values.length;
    unsubscribe();
    binding.store.client.handleMessage({
      type: 'result',
      request: restoreRequest(posted).request,
      value: null
    });
    await Promise.resolve();
    expect(values.length).toBe(seen);
    closeFlaggedBinding('test done');
    binding.close();
  });

  it('re-runs on explicit refresh without republishing', async () => {
    const posted: unknown[] = [];
    const { workerClass } = mockDirectWorker(posted);
    vi.stubGlobal('Worker', workerClass as never);
    const binding = createProfileBinding('default');
    teardowns.push(flaggedRestore.subscribe(() => undefined));
    setFlaggedBinding(binding);

    binding.store.client.handleMessage({
      type: 'result',
      request: restoreRequest(posted).request,
      value: null
    });
    await vi.waitFor(() => {
      expect(get(flaggedRestore)).toEqual({ status: 'ready', plan: { action: 'select-track' } });
    });
    refreshFlaggedRestore();
    expect(get(flaggedRestore)).toEqual({ status: 'restoring' });
    binding.store.client.handleMessage({
      type: 'result',
      request: restoreRequest(posted).request,
      value: null
    });
    await vi.waitFor(() => {
      expect(get(flaggedRestore)).toEqual({ status: 'ready', plan: { action: 'select-track' } });
    });
    expect(posted.filter((message) => (message as { type?: string }).type === 'restore')).toHaveLength(2);
    closeFlaggedBinding('test done');
    binding.close();
  });

  it('refresh is a no-op while off', () => {
    expect(() => refreshFlaggedRestore()).not.toThrow();
    expect(get(flaggedRestore)).toEqual(idleFlaggedRestore());
  });
});
