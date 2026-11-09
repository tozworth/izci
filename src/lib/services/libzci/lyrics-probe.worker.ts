/// <reference lib="webworker" />
import init, { read_embedded_lyrics } from '../../../../libzci/generated/libzci_web.js';

/**
 * Embedded-lyrics reader worker for on-demand lyric jobs (no output).
 *
 * Reads bounded lyric payloads (ID3 USLT/TXXX, FLAC/Vorbis comments, LRC)
 * from one file at a time through shared-Rust `read_embedded_lyrics` over a
 * bounded `libzciRead` bridge (32 KiB per read, mirrors the crude
 * `lyrics-worker.ts`). Sequential by design: the owner keeps a bounded pool
 * instead. Nothing here stages media, touches capabilities/SQL, or plays
 * audio.
 */

let busy = false;
let file: File | null = null;

const reader = new FileReaderSync();

Object.assign(globalThis, {
  libzciRead: (id: number, position: number, length: number): Uint8Array => {
    if (id !== 1 || !file) throw new Error('stale lyric source identity');
    if (length < 0 || length > 32_768) throw new Error('Invalid bounded lyric read');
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
  if (message.type !== 'lyrics') return;
  if (busy) {
    self.postMessage({ type: 'failed', request: message.request ?? null, kind: 'busy', detail: 'Lyrics worker already owns a job' });
    return;
  }
  const candidate = message.file as File | undefined;
  if (!candidate || !(candidate instanceof File)) {
    self.postMessage({ type: 'failed', request: message.request ?? null, kind: 'invalid-argument', detail: 'Lyrics require a real File' });
    return;
  }
  busy = true;
  file = candidate;
  const request = message.request ?? null;
  void (async () => {
    try {
      await init();
      const raw = read_embedded_lyrics(1, file!.size);
      self.postMessage({ type: 'lyrics-complete', request, document: raw ? JSON.parse(raw) : null });
    } catch (error) {
      self.postMessage({ type: 'failed', request, ...failure(error) });
    } finally {
      busy = false;
      file = null;
    }
  })();
};
