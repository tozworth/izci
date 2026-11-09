/// <reference lib="webworker" />
import init, { WebArtwork } from '../../../../libzci/generated/libzci_web.js';

/**
 * Embedded-artwork reader worker for on-demand artwork jobs (no output).
 *
 * Extracts the bounded encoded front-cover/fallback payload from one file at
 * a time through shared-Rust `WebArtwork` over a bounded `libzciRead` bridge
 * (32 KiB per read, mirrors the crude `artwork-worker.ts`). Payload bytes
 * transfer to the owner; encoded originals stay transient and never enter
 * domain SQL. Sequential by design: the owner keeps a bounded pool instead.
 * Nothing here stages media, touches capabilities/SQL, or plays audio.
 */

let busy = false;
let file: File | null = null;

const reader = new FileReaderSync();

Object.assign(globalThis, {
  libzciRead: (id: number, position: number, length: number): Uint8Array => {
    if (id !== 1 || !file) throw new Error('stale artwork source identity');
    if (length < 0 || length > 32_768) throw new Error('Invalid bounded artwork read');
    return new Uint8Array(reader.readAsArrayBuffer(file.slice(position, position + length)));
  }
});

function failure(error: unknown): { kind: string; detail: string } {
  const failure = error as { kind?: unknown; detail?: unknown; message?: unknown };
  return {
    kind: typeof failure.kind === 'string' ? failure.kind : 'decoder-failure',
    detail: String(failure.detail ?? failure.message ?? error)
  };
}

self.onmessage = (event: MessageEvent<{ type: string; [key: string]: unknown }>) => {
  const message = event.data;
  if (message.type === 'close') {
    file = null;
    busy = false;
    return;
  }
  if (message.type !== 'artwork') return;
  if (busy) {
    self.postMessage({ type: 'failed', request: message.request ?? null, kind: 'busy', detail: 'Artwork worker already owns a job' });
    return;
  }
  const candidate = message.file as File | undefined;
  if (!candidate || !(candidate instanceof File)) {
    self.postMessage({ type: 'failed', request: message.request ?? null, kind: 'invalid-argument', detail: 'Artwork requires a real File' });
    return;
  }
  busy = true;
  file = candidate;
  const request = message.request ?? null;
  void (async () => {
    let resource: WebArtwork | null = null;
    try {
      await init();
      resource = WebArtwork.from_source(1, file!.size) ?? null;
      if (!resource) {
        self.postMessage({ type: 'artwork-complete', request, artwork: null });
        return;
      }
      try {
        const bytes = resource.bytes();
        self.postMessage({ type: 'artwork-complete', request, artwork: { info: JSON.parse(resource.info()), bytes } }, [bytes.buffer as ArrayBuffer]);
      } finally {
        resource.free();
      }
    } catch (error) {
      self.postMessage({ type: 'failed', request, ...failure(error) });
    } finally {
      busy = false;
      file = null;
    }
  })();
};
