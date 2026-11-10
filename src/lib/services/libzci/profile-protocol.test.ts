import { describe, expect, it } from 'vitest';
import {
  validateCatalogOutcome,
  validateDocumentMessage,
  validateProfileOutcome,
  validateResultPayload,
  validateSnapshotPayload
} from './profile-protocol';

describe('profile worker protocol', () => {
  it('accepts known channels and rejects unknown ones', () => {
    expect(() =>
      validateDocumentMessage({ type: 'queue', command: { kind: 'clear_up_next' }, request: 'a/b' })
    ).not.toThrow();
    expect(() =>
      validateDocumentMessage({ type: 'catalog_query', query: { collection: 'library', search: '', sort: 'title', descending: false, offset: 0, limit: 100 }, request: 'a/b' })
    ).not.toThrow();
    expect(() => validateDocumentMessage({ type: 'bogus', request: 'a/b' })).toThrow('Unknown');
    expect(() => validateDocumentMessage({ type: 'queue', command: { kind: 'bogus' }, request: 'a/b' })).toThrow();
    expect(() => validateDocumentMessage({ type: 'begin_scan', root: 0, request: 'a/b' })).toThrow();
    expect(() => validateDocumentMessage({ type: 'cancel_scan', token: '', request: 'a/b' })).toThrow();
    expect(() =>
      validateDocumentMessage({ type: 'ingest', files: [new File(['a'], 'one.mp3')], handles: [], open: true, request: 'a/b' })
    ).not.toThrow();
    expect(() => validateDocumentMessage({ type: 'ingest', files: [], handles: [], open: true, request: 'a/b' })).toThrow();
    expect(() => validateDocumentMessage({ type: 'restore', request: '' })).toThrow();
    expect(() => validateDocumentMessage({ type: 'attach', rate: 48000, latency: 128 })).not.toThrow();
    expect(() => validateDocumentMessage({ type: 'attach', rate: 0, latency: 0 })).toThrow();
    expect(() => validateDocumentMessage({ type: 'context', state: 'running' })).not.toThrow();
    expect(() => validateDocumentMessage({ type: 'context', state: 'bogus' })).toThrow();
    expect(() => validateDocumentMessage({ type: 'ack' })).not.toThrow();
    expect(() => validateDocumentMessage({ type: 'output-error', detail: '' })).toThrow();
    expect(() => validateDocumentMessage({ type: 'lyrics', media: 7, request: 'a/b' })).not.toThrow();
    expect(() => validateDocumentMessage({ type: 'lyrics', media: 0, request: 'a/b' })).toThrow();
    expect(() => validateDocumentMessage({ type: 'artwork', media: 7, request: 'a/b' })).not.toThrow();
    expect(() => validateDocumentMessage({ type: 'artwork', media: 0, request: 'a/b' })).toThrow();
    expect(() =>
      validateDocumentMessage({ type: 'rendition', media: 7, kind: 'artwork', max_edge: 512, request: 'a/b' })
    ).not.toThrow();
    expect(() => validateDocumentMessage({ type: 'rendition', media: 0, kind: 'artwork', max_edge: 512, request: 'a/b' })).toThrow();
    expect(() =>
      validateDocumentMessage({ type: 'rendition', media: 7, kind: 'tape' as never, max_edge: 512, request: 'a/b' })
    ).toThrow();
    expect(() =>
      validateDocumentMessage({ type: 'rendition', media: 7, kind: 'artwork', max_edge: 0, request: 'a/b' })
    ).toThrow();
  });

  it('validates snapshot and result payloads', () => {
    expect(() => validateSnapshotPayload({ profile: { revision: 3, catalog_revision: 2 } })).not.toThrow();
    expect(() => validateSnapshotPayload({ profile: { revision: 'x' } })).toThrow();
    expect(() =>
      validateResultPayload('image_sequence', { revision: 1, media: [] })
    ).toThrow();
    expect(() =>
      validateResultPayload('image_sequence', { revision: 1, media: [5] })
    ).not.toThrow();
    const load = { occurrence: 1, source: { key: 'a', kind: 'ephemeral', locator: 'a', display_path: 'one.mp3' }, position_seconds: 0, subsong: null, autoplay: false };
    expect(() => validateResultPayload('restore', null)).not.toThrow();
    expect(() => validateResultPayload('restore', load)).not.toThrow();
    expect(() => validateResultPayload('restore', { ...load, occurrence: 0 })).toThrow();
    expect(() =>
      validateResultPayload('finish_scan', { root: 3, entries: 1, added: 1, removed: 0 })
    ).not.toThrow();
    expect(() => validateResultPayload('ingest', null)).toThrow();
    expect(() => validateResultPayload('queue', null)).toThrow();
    const document = { raw: '[00:01.00] hi', plain: 'hi', lines: [{ time_ms: 1000, text: 'hi' }], offset_ms: 0 };
    expect(() => validateResultPayload('lyrics', null)).not.toThrow();
    expect(() => validateResultPayload('lyrics', document)).not.toThrow();
    expect(() => validateResultPayload('lyrics', { ...document, lines: 'x' })).toThrow();
    const cover = { info: { mime: 'image/png', picture_type: 3, bytes: 3 }, bytes: new Uint8Array([1, 2, 3]) };
    expect(() => validateResultPayload('artwork', null)).not.toThrow();
    expect(() => validateResultPayload('artwork', cover)).not.toThrow();
    expect(() => validateResultPayload('artwork', { ...cover, bytes: 'x' })).toThrow();
    const rendition = {
      facts: null,
      rendition: { width: 256, height: 128, mime: 'image/png', bytes: 3 },
      metadata: null,
      png: new Uint8Array([1, 2, 3])
    };
    expect(() => validateResultPayload('rendition', rendition)).not.toThrow();
    expect(() => validateResultPayload('rendition', { ...rendition, png: 'x' })).toThrow();
  });

  it('validates profile outcomes with core id/revision bounds', () => {
    const load = { occurrence: 1, source: { key: 'a', kind: 'ephemeral', locator: 'a', display_path: 'one.mp3' }, position_seconds: 0, subsong: null, autoplay: false };
    expect(() =>
      validateProfileOutcome({ duplicate: false, appended: [1, 2], revision: 3, load: null, stop: false })
    ).not.toThrow();
    expect(() =>
      validateProfileOutcome({ duplicate: true, appended: [], revision: 0, load, stop: true })
    ).not.toThrow();
    expect(() =>
      validateProfileOutcome({ duplicate: false, appended: [0], revision: 3, load: null, stop: false })
    ).toThrow('appended');
    expect(() =>
      validateProfileOutcome({ duplicate: false, appended: [], revision: -1, load: null, stop: false })
    ).toThrow('revision');
    expect(() =>
      validateProfileOutcome({ duplicate: false, appended: [], revision: 3, load: { ...load, occurrence: 0 }, stop: false })
    ).toThrow();
    expect(() =>
      validateResultPayload('queue', { duplicate: false, appended: [1], revision: 4, load: null, stop: false })
    ).not.toThrow();
    expect(() =>
      validateResultPayload('ingest', { duplicate: false, appended: [], revision: 4, load: null, stop: false })
    ).not.toThrow();
    expect(() => validateResultPayload('queue', { duplicate: false, appended: [0], revision: 4, load: null, stop: false })).toThrow();
  });

  it('validates catalog outcomes with core id/revision bounds', () => {
    const scan = { root: 3, entries: 1, added: 1, removed: 0 };
    expect(() =>
      validateCatalogOutcome({ duplicate: false, revision: 5, media: [7], bookmark: null, root: null, scan: null })
    ).not.toThrow();
    expect(() =>
      validateCatalogOutcome({ duplicate: true, revision: 5, media: [], bookmark: 9, root: 3, scan })
    ).not.toThrow();
    expect(() =>
      validateCatalogOutcome({ duplicate: false, revision: 5, media: [0], bookmark: null, root: null, scan: null })
    ).toThrow('media');
    expect(() =>
      validateCatalogOutcome({ duplicate: false, revision: -1, media: [], bookmark: null, root: null, scan: null })
    ).toThrow('revision');
    expect(() =>
      validateCatalogOutcome({ duplicate: false, revision: 5, media: [], bookmark: 0, root: null, scan: null })
    ).toThrow('bookmark');
    expect(() =>
      validateCatalogOutcome({ duplicate: false, revision: 5, media: [], bookmark: null, root: 0, scan: null })
    ).toThrow('root');
    expect(() =>
      validateCatalogOutcome({ duplicate: false, revision: 5, media: [], bookmark: null, root: null, scan: { ...scan, root: 0 } })
    ).toThrow();
    expect(() =>
      validateResultPayload('catalog', { duplicate: false, revision: 6, media: [1], bookmark: null, root: null, scan: null })
    ).not.toThrow();
    expect(() =>
      validateResultPayload('catalog', { duplicate: false, revision: 6, media: [0], bookmark: null, root: null, scan: null })
    ).toThrow();
  });

  it('validates handle-carrying managed-root uploads', () => {
    const handle = { kind: 'directory', name: 'music', isSameEntry: async () => true };
    const settings = { recursive: true, scan_on_launch: false, verify_unknown: true, probe_concurrency: 2 };
    expect(() =>
      validateDocumentMessage({ type: 'add_root', handle, settings, request: 'a/b' })
    ).not.toThrow();
    expect(() => validateDocumentMessage({ type: 'add_root', handle: null, settings, request: 'a/b' })).toThrow('directory handle');
    expect(() =>
      validateDocumentMessage({ type: 'add_root', handle, settings: { ...settings, probe_concurrency: 99 }, request: 'a/b' })
    ).toThrow();
    expect(() => validateDocumentMessage({ type: 'add_root', handle, settings, request: '' })).toThrow();
    expect(() =>
      validateResultPayload('add_root', { duplicate: false, revision: 6, media: [], bookmark: null, root: 3, scan: null })
    ).not.toThrow();
    expect(() =>
      validateResultPayload('add_root', { duplicate: false, revision: 6, media: [0], bookmark: null, root: null, scan: null })
    ).toThrow();
  });

  it('validates file-carrying catalog adds', () => {
    const files = [new File(['audio'], 'one.opus')];
    const handle = { kind: 'file', name: 'one.opus', isSameEntry: async () => true };
    expect(() =>
      validateDocumentMessage({ type: 'add_files', files, handles: [], verify_unknown: true, request: 'a/b' })
    ).not.toThrow();
    expect(() =>
      validateDocumentMessage({ type: 'add_files', files, handles: [handle], verify_unknown: false, request: 'a/b' })
    ).not.toThrow();
    expect(() => validateDocumentMessage({ type: 'add_files', files: [], handles: [], verify_unknown: true, request: 'a/b' })).toThrow('1..256');
    expect(() =>
      validateDocumentMessage({ type: 'add_files', files, handles: [handle, handle], verify_unknown: true, request: 'a/b' })
    ).toThrow('one per file');
    expect(() =>
      validateResultPayload('add_files', { duplicate: false, revision: 6, media: [2], bookmark: null, root: null, scan: null })
    ).not.toThrow();
    expect(() =>
      validateResultPayload('add_files', { duplicate: false, revision: 6, media: [0], bookmark: null, root: null, scan: null })
    ).toThrow();
  });
});
