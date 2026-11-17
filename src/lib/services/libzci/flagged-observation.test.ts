import { describe, expect, it, vi, afterEach } from 'vitest';
import { get } from 'svelte/store';
import { createProfileBinding } from './profile-binding';
import { createElectedProfileBinding } from './elected-binding';
import {
  closeFlaggedBinding,
  getFlaggedProfileStore,
  onFlaggedBindingChange,
  setFlaggedBinding,
  type FlaggedBinding
} from './flagged-binding';
import {
  flaggedBindingRole,
  flaggedProfileObservation,
  idleFlaggedObservation,
  isFlaggedProfileLive,
  queryFlaggedCatalog,
  queryFlaggedCatalogAll,
  queryFlaggedRoots,
  type FlaggedBindingRole
} from './flagged-observation';
import type { OwnerChannelLocks, OwnerChannelTransport } from './owner-channel';
import type { ProfileOwnerHandle } from './profile-owner';

function mockDirectWorker(): { workerClass: unknown } {
  class MockWorker {
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror: unknown = null;
    constructor(public url: URL, public options: { type: string }) {}
    postMessage(): void {}
    terminate(): void {}
  }
  return { workerClass: MockWorker };
}

function mockChannel(): OwnerChannelTransport & { posted: unknown[] } {
  const posted: unknown[] = [];
  let handler: ((message: unknown) => void) | null = null;
  const transport = {
    posted,
    postMessage(message: unknown): void {
      posted.push(message);
    },
    close(): void {}
  } as OwnerChannelTransport & { posted: unknown[] };
  Object.defineProperty(transport, 'onmessage', {
    get: () => handler,
    set: (next: ((message: unknown) => void) | null) => {
      handler = next;
    }
  });
  return transport;
}

function mockLocks(granted: unknown): OwnerChannelLocks {
  return {
    request: async (_name: string, _options: { ifAvailable: boolean }, callback: (lock: unknown) => Promise<void>) => {
      await callback(granted);
    }
  };
}

function mockOwnerWorker(): ProfileOwnerHandle {
  const inner = {
    postMessage(): void {},
    terminate(): void {},
    onmessage: null as unknown,
    onerror: null as unknown
  } as unknown as Worker;
  return { worker: inner, name: 'default' } as unknown as ProfileOwnerHandle;
}

function pushQueueSnapshot(access: string, revision: number, state: 'idle' | 'scanning' = 'idle'): void {
  getFlaggedProfileStore()?.client.handleMessage({
    type: 'snapshot',
    profile: {
      revision,
      catalog_revision: revision,
      sources: [{ key: 'a', kind: 'browser_handle', locator: 'fs:a', display_path: '/music/one.mp3' }],
      queue: { items: [{ id: 1, source_key: 'a', subsong: null }], current: 1, up_next: [] },
      position_seconds: 0
    },
    access,
    scan: { state, root: state === 'idle' ? null : 3, visited: 0, accepted: 0, ignored: 0, detail: '' }
  });
}

describe('flagged profile observation facade', () => {
  const teardowns: (() => void)[] = [];
  afterEach(() => {
    while (teardowns.length > 0) teardowns.pop()?.();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    closeFlaggedBinding('test teardown');
    expect(getFlaggedProfileStore()).toBeNull();
  });

  it('stays idle while no binding is published', () => {
    expect(isFlaggedProfileLive()).toBe(false);
    expect(get(flaggedProfileObservation)).toEqual({
      queue: null,
      catalog: null,
      access: '',
      scan: { state: 'idle', root: null, visited: 0, accepted: 0, ignored: 0, detail: '' }
    });
    expect(idleFlaggedObservation()).not.toBe(idleFlaggedObservation());
    expect(idleFlaggedObservation().scan).not.toBe(idleFlaggedObservation().scan);
  });

  it('notifies binding listeners on publish and close, isolating throwers', () => {
    const seen: unknown[] = [];
    const detach = onFlaggedBindingChange((binding) => {
      seen.push(binding);
    });
    teardowns.push(detach);
    const failing = onFlaggedBindingChange(() => {
      throw new Error('facade listener boom');
    });
    teardowns.push(failing);

    const { workerClass } = mockDirectWorker();
    vi.stubGlobal('Worker', workerClass as never);
    const binding = createProfileBinding('default');
    expect(() => setFlaggedBinding(binding)).not.toThrow();
    expect(seen).toEqual([binding]);
    expect(isFlaggedProfileLive()).toBe(true);

    detach();
    closeFlaggedBinding('test done');
    // Detached listener sees the publish but not the close; the thrower never broke publishing.
    expect(seen).toEqual([binding]);
    expect(isFlaggedProfileLive()).toBe(false);
    expect(get(flaggedProfileObservation)).toEqual(idleFlaggedObservation());
    binding.close();
  });

  it('follows a direct binding through snapshots and catalog pages', () => {
    const { workerClass } = mockDirectWorker();
    vi.stubGlobal('Worker', workerClass as never);
    const binding = createProfileBinding('default');
    const values: unknown[] = [];
    const unsubscribe = flaggedProfileObservation.subscribe((value) => {
      values.push(value);
    });
    teardowns.push(unsubscribe);
    setFlaggedBinding(binding);
    expect(isFlaggedProfileLive()).toBe(true);
    expect(get(flaggedProfileObservation)).toMatchObject({ access: '', queue: null, catalog: null });

    pushQueueSnapshot('granted', 2, 'scanning');
    expect(get(flaggedProfileObservation).access).toBe('granted');
    expect(get(flaggedProfileObservation).queue?.revision).toBe(2);
    expect(get(flaggedProfileObservation).scan.state).toBe('scanning');

    // Catalog pages feed the same derived store through the catalog facade.
    binding.store.catalogFacade.pushObservation({
      revision: 3,
      total: 1,
      rows: [
        {
          id: 1,
          kind: 'audio' as const,
          in_library: true,
          source: { key: 'a', kind: 'browser_handle' as const, locator: 'fs:a', display_path: '/music/one.mp3' },
          metadata: { title: 'One', artist: '', album: '', duration_seconds: null },
          facts: { favorite: false, rating: 0, play_count: 0, last_played_ms: null }
        }
      ]
    });
    expect(get(flaggedProfileObservation).catalog?.revision).toBe(3);

    closeFlaggedBinding('test done');
    expect(get(flaggedProfileObservation)).toEqual(idleFlaggedObservation());
    expect(values.length).toBeGreaterThan(1);
    binding.close();
  });

  it('follows an elected owner binding and resets on close', async () => {
    const worker = mockOwnerWorker();
    const owner = await createElectedProfileBinding({
      profile: 'default',
      selfId: 'owner-1',
      randomId: () => 'term-1',
      createChannel: () => mockChannel(),
      locks: mockLocks({ held: true }),
      spawnWorker: () => worker
    });
    expect(owner.isOwner).toBe(true);
    const seen: string[] = [];
    const unsubscribe = flaggedProfileObservation.subscribe((value) => {
      seen.push(value.access);
    });
    teardowns.push(unsubscribe);
    setFlaggedBinding(owner);

    pushQueueSnapshot('granted', 4);
    expect(get(flaggedProfileObservation).access).toBe('granted');
    expect(get(flaggedProfileObservation).queue?.revision).toBe(4);
    expect(seen).toContain('granted');

    closeFlaggedBinding('test done');
    expect(get(flaggedProfileObservation)).toEqual(idleFlaggedObservation());
    expect(isFlaggedProfileLive()).toBe(false);
  });

  it('follows an elected follower binding without requiring a worker', async () => {
    let spawned = 0;
    const follower = await createElectedProfileBinding({
      profile: 'default',
      selfId: 'client-1',
      createChannel: () => mockChannel(),
      locks: mockLocks(null),
      spawnWorker: () => {
        spawned += 1;
        return mockOwnerWorker();
      }
    });
    expect(follower.isOwner).toBe(false);
    expect(spawned).toBe(0);
    setFlaggedBinding(follower);
    expect(isFlaggedProfileLive()).toBe(true);

    // Follower stores still apply owner-forwarded snapshots locally in tests.
    follower.store.client.handleMessage({
      type: 'snapshot',
      profile: {
        revision: 7,
        catalog_revision: 7,
        sources: [],
        queue: { items: [], current: null, up_next: [] },
        position_seconds: 0
      },
      access: 'granted'
    });
    expect(get(flaggedProfileObservation).queue?.revision).toBe(7);
    expect(get(flaggedProfileObservation).access).toBe('granted');

    closeFlaggedBinding('test done');
    expect(get(flaggedProfileObservation)).toEqual(idleFlaggedObservation());
  });

  it('re-subscribes on swap: old-store updates stop flowing', () => {
    const { workerClass } = mockDirectWorker();
    vi.stubGlobal('Worker', workerClass as never);
    const first = createProfileBinding('first');
    const second = createProfileBinding('second');
    const values: string[] = [];
    const unsubscribe = flaggedProfileObservation.subscribe((value) => {
      values.push(value.access);
    });
    teardowns.push(unsubscribe);

    setFlaggedBinding(first);
    first.store.client.handleMessage({
      type: 'snapshot',
      profile: {
        revision: 1,
        catalog_revision: 1,
        sources: [],
        queue: { items: [], current: null, up_next: [] },
        position_seconds: 0
      },
      access: 'granted'
    });
    expect(get(flaggedProfileObservation).access).toBe('granted');

    setFlaggedBinding(second);
    expect(get(flaggedProfileObservation).access).toBe('');
    second.store.client.handleMessage({
      type: 'snapshot',
      profile: {
        revision: 1,
        catalog_revision: 1,
        sources: [],
        queue: { items: [], current: null, up_next: [] },
        position_seconds: 0
      },
      access: 'checking'
    });
    expect(get(flaggedProfileObservation).access).toBe('checking');

    // Late updates to the detached first store must not leak into the facade.
    first.store.client.handleMessage({
      type: 'snapshot',
      profile: {
        revision: 2,
        catalog_revision: 2,
        sources: [],
        queue: { items: [], current: null, up_next: [] },
        position_seconds: 0
      },
      access: 'granted'
    });
    expect(get(flaggedProfileObservation).access).toBe('checking');
    expect(values).toContain('checking');

    closeFlaggedBinding('test done');
    expect(get(flaggedProfileObservation)).toEqual(idleFlaggedObservation());
    first.close();
    second.close();
  });

  it('stops flowing to unsubscribed readers', () => {
    const { workerClass } = mockDirectWorker();
    vi.stubGlobal('Worker', workerClass as never);
    const binding = createProfileBinding('default');
    setFlaggedBinding(binding);
    const values: unknown[] = [];
    const unsubscribe = flaggedProfileObservation.subscribe((value) => {
      values.push(value);
    });
    const seen = values.length;
    unsubscribe();
    pushQueueSnapshot('granted', 9);
    expect(values.length).toBe(seen);
    // A fresh subscriber still sees the live store value.
    expect(get(flaggedProfileObservation).access).toBe('granted');
    closeFlaggedBinding('test done');
    binding.close();
  });

  it('tracks the document role across publish, swap, and close', async () => {
    expect(get(flaggedBindingRole)).toBe('off');
    const seen: FlaggedBindingRole[] = [];
    const unsubscribe = flaggedBindingRole.subscribe((role) => {
      seen.push(role);
    });
    teardowns.push(unsubscribe);

    const { workerClass } = mockDirectWorker();
    vi.stubGlobal('Worker', workerClass as never);
    const binding = createProfileBinding('default');
    setFlaggedBinding(binding);
    expect(get(flaggedBindingRole)).toBe('owner');

    const follower = await createElectedProfileBinding({
      profile: 'default',
      selfId: 'client-1',
      createChannel: () => mockChannel(),
      locks: mockLocks(null),
      spawnWorker: () => mockOwnerWorker()
    });
    setFlaggedBinding(follower);
    expect(get(flaggedBindingRole)).toBe('follower');

    closeFlaggedBinding('test done');
    expect(get(flaggedBindingRole)).toBe('off');
    expect(seen).toContain('owner');
    expect(seen).toContain('follower');
    binding.close();
    follower.close();
  });

  it('rejects roots queries while the flag is off', async () => {
    expect(isFlaggedProfileLive()).toBe(false);
    await expect(queryFlaggedRoots()).rejects.toThrow('?libzci-profile=1');
  });

  it('resolves roots through the live binding and validates rows', async () => {
    const posted: unknown[] = [];
    class CapturingWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: unknown = null;
      constructor(public url: URL, public options: { type: string }) {}
      postMessage(message: unknown): void {
        posted.push(message);
      }
      terminate(): void {}
    }
    vi.stubGlobal('Worker', CapturingWorker as never);
    const binding = createProfileBinding('default');
    setFlaggedBinding(binding);
    posted.length = 0; // Drop the profile-init post; only owner-channel traffic matters here.

    const source = { key: 'cap/root', kind: 'browser_handle' as const, locator: 'cap/root', display_path: 'Music' };
    const root = {
      id: 3,
      revision: 5,
      config: {
        source,
        settings: { recursive: true, scan_on_launch: false, verify_unknown: true, probe_concurrency: 2 }
      }
    };
    const pending = queryFlaggedRoots();
    expect(posted).toHaveLength(1);
    expect((posted[0] as { type: string }).type).toBe('roots');
    binding.store.client.handleMessage({
      type: 'result',
      request: (posted[0] as { request: string }).request,
      value: [root]
    });
    await expect(pending).resolves.toEqual([root]);

    const invalid = queryFlaggedRoots();
    binding.store.client.handleMessage({
      type: 'result',
      request: (posted[1] as { request: string }).request,
      value: [{ ...root, id: -1 }]
    });
    await expect(invalid).rejects.toThrow();

    closeFlaggedBinding('test done');
    binding.close();
  });

  it('rejects catalog queries while the flag is off', async () => {
    await expect(
      queryFlaggedCatalog({ collection: 'library', search: '', sort: 'title', descending: false, offset: 0, limit: 5 })
    ).rejects.toThrow('?libzci-profile=1');
  });

  it('resolves catalog pages through the live binding and feeds the facade', async () => {
    const posted: unknown[] = [];
    class CapturingWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: unknown = null;
      constructor(public url: URL, public options: { type: string }) {}
      postMessage(message: unknown): void {
        posted.push(message);
      }
      terminate(): void {}
    }
    vi.stubGlobal('Worker', CapturingWorker as never);
    const binding = createProfileBinding('default');
    setFlaggedBinding(binding);
    posted.length = 0; // Drop the profile-init post; only owner-channel traffic matters here.

    const page = {
      revision: 3,
      total: 1,
      rows: [
        {
          id: 1,
          kind: 'audio' as const,
          in_library: true,
          source: { key: 'a', kind: 'browser_handle' as const, locator: 'fs:a', display_path: '/music/one.mp3' },
          metadata: { title: 'One', artist: 'Someone', album: '', duration_seconds: null },
          facts: { favorite: false, rating: 0, play_count: 0, last_played_ms: null }
        }
      ]
    };
    const pending = queryFlaggedCatalog({
      collection: 'library',
      search: '',
      sort: 'title',
      descending: false,
      offset: 0,
      limit: 5
    });
    expect(posted).toHaveLength(1);
    expect((posted[0] as { type: string }).type).toBe('catalog_query');
    binding.store.client.handleMessage({
      type: 'result',
      request: (posted[0] as { request: string }).request,
      value: page
    });
    await expect(pending).resolves.toEqual(page);
    // The facade drank the same page, so observation readers see it too.
    expect(get(flaggedProfileObservation).catalog?.revision).toBe(3);
    expect(get(flaggedProfileObservation).catalog?.rows[0]).toMatchObject({ title: 'One', artist: 'Someone' });

    closeFlaggedBinding('test done');
    binding.close();
  });

  it('rejects catalog-all reads while the flag is off', async () => {
    await expect(
      queryFlaggedCatalogAll({ collection: 'library', search: '', sort: 'title', descending: false, offset: 0, limit: 5 }, 7)
    ).rejects.toThrow('?libzci-profile=1');
  });

  it('forwards catalog-all reads with the pinned revision', async () => {
    const calls: unknown[][] = [];
    const store = {
      client: {
        queryCatalogAll: async (...args: unknown[]) => {
          calls.push(args);
          return { revision: 7, total: 0, rows: [] };
        }
      }
    };
    setFlaggedBinding({ store } as unknown as FlaggedBinding);
    const query = { collection: 'library' as const, search: '', sort: 'title' as const, descending: false, offset: 0, limit: 500 };
    await expect(queryFlaggedCatalogAll(query, 7)).resolves.toEqual({ revision: 7, total: 0, rows: [] });
    expect(calls).toEqual([[query, 7]]);
    closeFlaggedBinding('test done');
  });
});
