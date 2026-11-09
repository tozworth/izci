/// <reference lib="webworker" />
import init, { WebImageJob } from '../../../../libzci/generated/libzci_web.js';
import { buildRenditionRequest } from './rendition-request';

/**
 * Visual rendition worker for on-demand image/artwork jobs (no output).
 *
 * Renders bounded PNG renditions from one file at a time through shared-Rust
 * `WebImageJob` over a bounded `libzciRead` bridge (32 KiB per read, mirrors
 * the crude `image-worker.ts`). PNG bytes transfer to the owner; decoded
 * pixels stay transient and never enter domain SQL. Sequential by design:
 * the owner keeps a bounded pool instead. Nothing here stages media,
 * touches capabilities/SQL, or plays audio.
 */

let busy = false;
let file: File | null = null;

const reader = new FileReaderSync();

Object.assign(globalThis, {
  libzciRead: (id: number, position: number, length: number): Uint8Array => {
    if (id !== 1 || !file) throw new Error('stale rendition source identity');
    if (length < 0 || length > 32_768) throw new Error('Invalid bounded rendition read');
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
  if (message.type !== 'rendition') return;
  if (busy) {
    self.postMessage({ type: 'failed', request: message.request ?? null, kind: 'busy', detail: 'Rendition worker already owns a job' });
    return;
  }
  const candidate = message.file as File | undefined;
  if (!candidate || !(candidate instanceof File)) {
    self.postMessage({ type: 'failed', request: message.request ?? null, kind: 'invalid-argument', detail: 'Rendition jobs require a real File' });
    return;
  }
  let request: { kind: 'image' | 'artwork'; spec: { max_edge: number } };
  try {
    const job = message.job as { kind?: unknown; spec?: { max_edge?: unknown } } | undefined;
    request = buildRenditionRequest(job?.kind as 'image' | 'artwork', Number(job?.spec?.max_edge));
  } catch (error) {
    self.postMessage({ type: 'failed', request: message.request ?? null, kind: 'invalid-argument', detail: String(error) });
    return;
  }
  busy = true;
  file = candidate;
  const id = message.request ?? null;
  void (async () => {
    let job: WebImageJob | null = null;
    try {
      await init();
      job = WebImageJob.run(1, file!.size, JSON.stringify(request));
      try {
        const png = job.png();
        self.postMessage(
          { type: 'rendition-complete', request: id, result: { ...JSON.parse(job.info()), png } },
          [png.buffer as ArrayBuffer]
        );
      } finally {
        job.free();
      }
    } catch (error) {
      self.postMessage({ type: 'failed', request: id, ...failure(error) });
    } finally {
      busy = false;
      file = null;
    }
  })();
};
