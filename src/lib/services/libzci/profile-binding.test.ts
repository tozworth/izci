import { describe, expect, it, vi, afterEach } from 'vitest';
import { get } from 'svelte/store';
import { createProfileBinding, isProfileBindingEnabled } from './profile-binding';

describe('profile binding construction site', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  it('gates on the libzci-profile query flag', () => {
    expect(isProfileBindingEnabled('?libzci-profile=1')).toBe(true);
    expect(isProfileBindingEnabled('?libzci-profile=0')).toBe(false);
    expect(isProfileBindingEnabled('')).toBe(false);
    expect(isProfileBindingEnabled('?other=1')).toBe(false);
  });

  it('binds worker messages into the profile store', () => {
    const posted: unknown[] = [];
    class MockWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: unknown = null;
      constructor(public url: URL, public options: { type: string }) {}
      postMessage(message: unknown): void {
        posted.push(message);
      }
      terminate(): void {}
    }
    vi.stubGlobal('Worker', MockWorker as never);
    const ready: string[] = [];
    const binding = createProfileBinding('default', { onReady: () => ready.push('ready') });
    expect(String((binding.handle.worker as unknown as MockWorker).url)).toContain('profile-owner.worker');
    expect(posted).toEqual([{ type: 'profile-init', name: 'default' }]);

    // Capture the assigned handler and drive it.
    const assigned = (binding.handle.worker as unknown as MockWorker).onmessage;
    expect(assigned).toBeTypeOf('function');
    const onMessage = assigned as unknown as (event: MessageEvent) => void;
    onMessage({ data: { type: 'profile-ready' } } as MessageEvent);
    expect(ready).toEqual(['ready']);

    // Snapshot flows into the queue facade revision.
    onMessage({
      data: {
        type: 'snapshot',
        profile: {
          revision: 4,
          catalog_revision: 4,
          sources: [],
          queue: { items: [], current: null, up_next: [] },
          position_seconds: 0
        }
      }
    } as MessageEvent);
    expect(binding.store.client.pending).toBe(0);

    // Queue command posts through the worker.
    const pending = binding.store.client.queue({ kind: 'clear_up_next' }, 'test');
    expect(posted[posted.length - 1]).toMatchObject({ type: 'queue' });
    binding.handle.worker.onmessage?.({
      data: {
        type: 'result',
        request: (posted[posted.length - 1] as { request: string }).request,
        value: { duplicate: false, appended: [], revision: 5, load: null, stop: false }
      }
    } as unknown as MessageEvent);
    return expect(pending).resolves.toMatchObject({ revision: 5 }).then(() => binding.close());
  });

  it('routes worker failure and error events to the failure callbacks', () => {
    class MockWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: Event) => void) | null = null;
      constructor(public url: URL, public options: { type: string }) {}
      postMessage(): void {}
      terminate(): void {}
    }
    vi.stubGlobal('Worker', MockWorker as never);
    const failures: string[] = [];
    const errors: string[] = [];
    const binding = createProfileBinding('default', {
      onFailure: (error) => failures.push(String(error)),
      onError: (error) => errors.push(String(error))
    });
    const worker = binding.handle.worker as unknown as MockWorker;
    // profile-failed surfaces the worker detail through onFailure.
    worker.onmessage?.({ data: { type: 'profile-failed', error: 'corrupt profile' } } as MessageEvent);
    expect(failures).toEqual(['Error: corrupt profile']);
    // Host-level worker errors surface through onError.
    worker.onerror?.({ type: 'error', message: 'boom' } as unknown as Event);
    expect(errors).toEqual(['Error: boom']);
    binding.close();
  });

  it('ignores malformed worker messages without touching the store', () => {
    class MockWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: unknown = null;
      constructor(public url: URL, public options: { type: string }) {}
      postMessage(): void {}
      terminate(): void {}
    }
    vi.stubGlobal('Worker', MockWorker as never);
    const binding = createProfileBinding('peek');
    const onMessage = (binding.handle.worker as unknown as MockWorker).onmessage as unknown as (
      event: MessageEvent
    ) => void;
    expect(() => {
      onMessage({ data: null } as unknown as MessageEvent);
      onMessage({ data: 'profile-ready' } as unknown as MessageEvent);
      onMessage({ data: {} } as unknown as MessageEvent);
      onMessage({ data: { type: 7 } } as unknown as MessageEvent);
      onMessage({ data: { type: 'unknown-kind' } } as unknown as MessageEvent);
    }).not.toThrow();
    // Unknown message types fall through to the store, which ignores them.
    expect(get(binding.store.queueFacade.revision)).toBeNull();
    binding.close();
  });
});
