import { describe, expect, it } from 'vitest';
import {
  buildForwardedRequest,
  forwardedActionForOwnerType,
  ownerMessageForForwardedRequest
} from './forwarded-request';

describe('forwarded owner request contract', () => {
  it('round-trips forwardable profile channels', () => {
    const queue = { type: 'queue' as const, command: { kind: 'clear_up_next' as const }, request: 'req-1/queue' };
    const forwarded = buildForwardedRequest(queue);
    expect(forwarded.action).toBe('profile:queue');
    expect(ownerMessageForForwardedRequest(forwarded.action, forwarded.args)).toEqual(queue);

    const restore = { type: 'restore' as const, request: 'req-2/restore' };
    const forwardedRestore = buildForwardedRequest(restore);
    expect(ownerMessageForForwardedRequest(forwardedRestore.action, forwardedRestore.args)).toEqual(restore);

    const files = [new File(['audio'], 'one.mp3')];
    const ingest = { type: 'ingest' as const, files, handles: [], open: true, request: 'req-3/ingest' };
    const forwardedIngest = buildForwardedRequest(ingest);
    expect(ownerMessageForForwardedRequest(forwardedIngest.action, forwardedIngest.args).type).toBe('ingest');
  });

  it('rejects transport-local and malformed traffic before the channel', () => {
    expect(() => forwardedActionForOwnerType('attach')).toThrow('forwarded owner type');
    expect(() =>
      buildForwardedRequest({ type: 'attach', control: {}, decode: {}, rate: 48000, latency: 0 } as never)
    ).toThrow('forwarded owner type');
    expect(() => ownerMessageForForwardedRequest('profile:bogus', [{}])).toThrow('forwarded owner type');
    expect(() => ownerMessageForForwardedRequest('other:queue', [{ request: 'req-1/queue' }])).toThrow(
      'forwarded action'
    );
    expect(() => ownerMessageForForwardedRequest('profile:queue', [])).toThrow('forwarded args');
    expect(() =>
      buildForwardedRequest({ type: 'queue', command: { kind: 'bogus' }, request: 'req-1/queue' } as never)
    ).toThrow();
    expect(() => buildForwardedRequest({ type: 'queue', command: { kind: 'clear_up_next' }, request: '' } as never)).toThrow(
      'request id'
    );
  });
});
