/// <reference lib="webworker" />
import init, {
  WebAudioDecoder,
  WebImageJob,
  classify,
  MetadataBudget,
  normalize_metadata
} from '../../../../libzci/generated/libzci_web.js';
import createCodec from '../../../../libzci/generated/opus-reference.js';
import codecWasm from '../../../../libzci/generated/opus-reference.wasm?url';
import createModules from '../../../../libzci/generated/modules-reference.js';
import moduleWasm from '../../../../libzci/generated/modules-reference.wasm?url';
import type { CoreFacts } from './protocol';
import type { ProbeFacts } from './probe-input';

/**
 * Facts-only probe worker for managed scans and `Add` flows (no output).
 *
 * Opens one file at a time through the same provider stack as the playback
 * worker (reference Opus, Symphonia-backed ordinary audio, libopenmpt/Hively
 * modules, raster images via `WebImageJob` inspection) and reports provider
 * facts without decoding output, preparing sources, or touching the audio
 * graph. Unknown extensions verify through the background OpenMPT open when
 * requested; anything unverifiable fails as `unsupported` so the scan filter
 * ignores it.
 *
 * Sequential by design: the owner keeps a bounded pool (plan
 * `probe_concurrency`) instead. Nothing here stages media, touches
 * capabilities/SQL, or plays audio.
 */

interface ProbeBackend {
  facts(): CoreFacts;
  close(): void;
}

let source: { file: File; id: number; error: unknown; reads: number } | null = null;
let cancelled = false;
let busy = false;
let codec: any = null;
let modules: any = null;

// A task-channel continuation lets codec/scan work yield to worker messages
// without depending on background-timer cadence.
const tasks = new MessageChannel();
let continuation: (() => void) | null = null;
tasks.port1.onmessage = () => {
  const resume = continuation;
  continuation = null;
  resume?.();
};
function yieldTask(): Promise<void> {
  return new Promise((resolve) => {
    if (continuation) throw new Error('reentrant probe task');
    continuation = resolve;
    tasks.port2.postMessage(null);
  });
}

function checkCancelled(): void {
  if (cancelled) throw { kind: 'cancelled', detail: 'probe superseded' };
}

function readBytes(position: number, length: number): Uint8Array {
  checkCancelled();
  if (!source) throw { kind: 'source-access', detail: 'File unavailable' };
  try {
    const reader = new FileReaderSync();
    const data = new Uint8Array(reader.readAsArrayBuffer(source.file.slice(position, position + length)));
    source.reads += 1;
    return data;
  } catch (error) {
    throw { kind: 'source-access', detail: String(error) };
  }
}

Object.assign(globalThis, {
  libzciRead: (id: number, position: number, length: number): Uint8Array => {
    if (id !== source?.id) throw new Error('stale File identity');
    return readBytes(position, length);
  }
});

async function readSource(id: number, position: number, pointer: number, length: number): Promise<number> {
  const snapshot = source;
  try {
    if (!snapshot || snapshot.id !== id || cancelled) throw { kind: 'cancelled', detail: 'source invalidated' };
    if (++snapshot.reads % 16 === 0) await yieldTask();
    checkCancelled();
    if (length < 0 || length > 32_768) throw { kind: 'resource-exhausted', detail: 'C read exceeded 32 KiB' };
    const data = new FileReaderSync().readAsArrayBuffer(snapshot.file.slice(position, position + length));
    codec.HEAPU8.set(new Uint8Array(data), pointer);
    return data.byteLength;
  } catch (error) {
    if (snapshot) snapshot.error = (error as { kind?: string })?.kind ? error : { kind: 'source-access', detail: String(error) };
    return -1;
  }
}

async function call(name: string, args: number[]): Promise<number> {
  if (!codec) throw { kind: 'unavailable', detail: 'Reference Opus was not initialized' };
  if (source) source.error = null;
  const result = await codec.ccall(name, 'number', args.map(() => 'number'), args, { async: true });
  if (source?.error) throw source.error;
  checkCancelled();
  if (result < 0) throw { kind: result === -130 ? 'unsupported' : 'decoder-failure', detail: `${name}: opusfile ${result}` };
  return result;
}

function ordinaryFacts(id: number, file: File): CoreFacts {
  const decoder = new WebAudioDecoder(id, file.size);
  try {
    return JSON.parse(decoder.facts()) as CoreFacts;
  } finally {
    try {
      decoder.free();
    } catch {
      // Best effort.
    }
  }
}

async function opusFacts(id: number, file: File): Promise<CoreFacts> {
  if (!codec) {
    codec = await createCodec({ locateFile: () => new URL(codecWasm, import.meta.url).href, readSource });
  }
  const handle = codec._zci_create(id, file.size);
  if (!handle) throw { kind: 'resource-exhausted', detail: 'codec context allocation failed' };
  try {
    await call('zci_open', [handle]);
    const comments: Array<[string, string]> = [];
    const normalizationPoints: NonNullable<CoreFacts['normalization_points']> = [];
    const text = new TextDecoder();
    const budget = new MetadataBudget();
    let sourceFrame = 0;
    try {
      for (let link = 0; link < codec._zci_links(handle); link += 1) {
        const start = comments.length;
        for (let index = 0; index < codec._zci_comment_count(handle, link); index += 1) {
          const length = codec._zci_comment_length(handle, link, index);
          const pointer = codec._zci_comment_data(handle, link, index);
          if (length < 0 || pointer < 0 || (length && !pointer) || pointer + length > codec.HEAPU8.length) {
            throw { kind: 'corrupt', detail: 'Invalid bounded Opus comment' };
          }
          budget.reserve(length);
          const bytes = codec.HEAPU8.subarray(pointer, pointer + length);
          const separator = bytes.subarray(0, 257).indexOf(61);
          if (separator >= 0) {
            const key = text.decode(bytes.subarray(0, separator));
            if (budget.visible(key, length)) comments.push([key.replace(/[a-z]/g, (character: string) => character.toUpperCase()), text.decode(bytes.subarray(separator + 1))]);
          }
        }
        const frames = codec._zci_link_total(handle, link);
        if (!Number.isSafeInteger(frames) || frames < 0) throw { kind: 'corrupt', detail: 'Invalid Opus link timeline' };
        if (frames > 0) {
          try {
            const normalized = JSON.parse(normalize_metadata(JSON.stringify(comments.slice(start)), undefined, ''));
            if (normalized?.replay_gain) normalizationPoints.push({ source_frame: sourceFrame, tags: normalized.replay_gain });
          } catch {
            // Malformed optional gain tags do not prevent probing.
          }
        }
        sourceFrame += frames;
      }
    } finally {
      budget.free();
    }
    return {
      provider: { id: 'org.xiph.opus', name: 'Reference Opus (libopusfile)', version: 'libopusfile-0.12/libopus-1.5.2/r5' },
      rate: 48_000,
      channels: 2,
      total: codec._zci_total(handle),
      comments,
      capabilities: { subsongs: 0, channels: 0 },
      module: null,
      applied: { trimmed_preskip: true, trimmed_end: true, applied_header_gain: true },
      normalization_points: normalizationPoints
    };
  } finally {
    try {
      codec._zci_close(handle);
    } catch {
      // Best effort.
    }
  }
}

async function moduleFacts(id: number, file: File, kind: string): Promise<CoreFacts> {
  if (file.size > 64 * 1024 * 1024) throw { kind: 'resource-exhausted', detail: 'Module exceeds 64 MiB' };
  const instance = (modules ??= await createModules({ locateFile: () => new URL(moduleWasm, import.meta.url).href }));
  checkCancelled();
  const input = instance._malloc(file.size);
  if (!input) throw { kind: 'resource-exhausted', detail: 'module buffer allocation' };
  let handle = 0;
  try {
    for (let offset = 0; offset < file.size; offset += 32768) {
      checkCancelled();
      const data = readBytes(offset, Math.min(32768, file.size - offset));
      if (!data.length) throw { kind: 'source-access', detail: 'Module File became unavailable' };
      instance.HEAPU8.set(data, input + offset);
      if (offset % 524288 === 0) await yieldTask();
    }
    handle = instance._zcm_create(input, file.size, Number(kind === 'hively'));
    if (!handle) throw { kind: 'corrupt', detail: 'Module could not be opened' };
  } finally {
    instance._free(input);
  }
  try {
    for (;;) {
      checkCancelled();
      const step = instance._zcm_probe_step(handle);
      if (step < 0) throw { kind: step === -2 ? 'resource-exhausted' : 'corrupt', detail: 'Module duration exceeded finite scan limit' };
      if (step === 1) break;
      await yieldTask();
    }
    const fact = (key: number): number => Math.max(0, instance._zcm_fact(handle, key));
    const readText = (key: number): string => {
      try {
        const pointer = instance._zcm_text(handle, key);
        return pointer ? instance.UTF8ToString(pointer) : '';
      } catch {
        return '';
      }
    };
    const channels = Math.min(32, fact(1));
    const row = fact(4);
    const first = Math.max(0, row - 4);
    const rows = Math.min(16, Math.max(0, fact(6) - first));
    const cells: number[][] = [];
    for (let r = first; r < first + rows; r += 1) {
      for (let channel = 0; channel < channels; channel += 1) {
        cells.push(Array.from({ length: 6 }, (_, command) => instance._zcm_cell(handle, r, channel, command)));
      }
    }
    const isHively = kind === 'hively';
    const comments: Array<[string, string]> = isHively
      ? [['title', readText(0)]]
      : (['title', 'type', 'tracker', 'artist', 'message'] as const).map((key, index) => [key, readText(index)] as [string, string]);
    return {
      provider: {
        id: isHively ? 'hivelytracker.replay' : 'org.openmpt.libopenmpt',
        name: isHively ? 'HivelyTracker' : 'libopenmpt',
        version: isHively ? 'hivelytracker-f393ca7/m1' : 'libopenmpt-0.8.4/m1'
      },
      rate: 48_000,
      channels: 2,
      total: instance._zcm_total(handle),
      comments,
      capabilities: {
        subsongs: fact(0),
        channels: fact(1),
        interpolation: true,
        channel_mute: Boolean(fact(9)),
        ramping: kind === 'module',
        speed: Boolean(fact(7)),
        pitch: Boolean(fact(8)),
        loop_limit: kind === 'module' || kind === 'hively',
        patterns: true
      },
      module: {
        selected_subsong: fact(2),
        order: fact(3),
        pattern: fact(5),
        row,
        first_row: first,
        rows,
        channels,
        cells
      },
      applied: { trimmed_preskip: false, trimmed_end: false, applied_header_gain: false }
    };
  } finally {
    try {
      if (handle) instance._zcm_close(handle);
    } catch {
      // Best effort.
    }
  }
}

let nextId = 1;
let initialized = false;

async function probe(file: File, verifyUnknown: boolean): Promise<ProbeFacts> {
  // Global resource bound mirrors the crude decode worker and the playback
  // open path; modules keep their own 64 MiB cap inside `moduleFacts`.
  if (file.size > 1_073_741_824) throw { kind: 'resource-exhausted', detail: 'File exceeds 1 GiB' };
  const id = nextId++;
  source = { file, id, error: null, reads: 0 };
  cancelled = false;
  try {
    const hint = file.name.split('.').pop()?.toLowerCase() ?? '';
    const header = new FileReaderSync().readAsArrayBuffer(file.slice(0, 8192));
    await init();
    const kind = classify(new Uint8Array(header), hint);
    if (kind === 'ordinary') return { kind: 'audio', facts: toAudioFacts(ordinaryFacts(id, file)) };
    if (kind === 'opus') return { kind: 'audio', facts: toAudioFacts(await opusFacts(id, file)) };
    if (kind === 'module' || kind === 'hively') return { kind: 'audio', facts: toAudioFacts(await moduleFacts(id, file, kind)) };
    if (kind === 'image') return { kind: 'image', facts: imageFacts(id, file) };
    if (!verifyUnknown) throw { kind: 'unsupported', detail: 'No provider claimed this File' };
    try {
      return { kind: 'audio', facts: toAudioFacts(await moduleFacts(id, file, 'module')) };
    } catch (error) {
      const failure = error as { kind?: string; detail?: string };
      throw { kind: 'unsupported', detail: `Unknown file did not verify as a module: ${String(failure.detail ?? error)}` };
    }
  } finally {
    source = null;
  }
}

function toAudioFacts(facts: CoreFacts): ProbeFacts['facts'] & object {
  return {
    provider: { id: facts.provider.id },
    rate: facts.rate,
    total: facts.total,
    comments: facts.comments,
    normalization_points: facts.normalization_points ?? []
  };
}

/** Raster image facts via inspection (bounded, output-free). */
function imageFacts(id: number, file: File): Record<string, unknown> {
  const job = WebImageJob.run(id, file.size, JSON.stringify({ kind: 'inspect' }));
  try {
    return (JSON.parse(job.info()) as { facts: Record<string, unknown> }).facts;
  } finally {
    try {
      job.free();
    } catch {
      // Best effort.
    }
  }
}

self.onmessage = (event: MessageEvent<{ type: string; [key: string]: unknown }>) => {
  const message = event.data;
  if (message.type === 'init') {
    if (!initialized) {
      initialized = true;
      self.postMessage({ type: 'ready' });
    }
    return;
  }
  if (message.type === 'probe') {
    if (busy) {
      self.postMessage({ type: 'failed', request: message.request ?? null, kind: 'busy', detail: 'Probe worker already has a job' });
      return;
    }
    busy = true;
    const request = message.request ?? null;
    const file = message.file as File;
    const verifyUnknown = message.verifyUnknown === true;
    void (async () => {
      try {
        const facts = await probe(file, verifyUnknown);
        self.postMessage({ type: 'probe-complete', request, probe: facts });
      } catch (error) {
        const failure = error as { kind?: string; detail?: string; message?: string };
        self.postMessage({
          type: 'failed',
          request,
          kind: typeof failure.kind === 'string' ? failure.kind : 'decoder-failure',
          detail: String(failure.detail ?? failure.message ?? error)
        });
      } finally {
        busy = false;
      }
    })();
    return;
  }
  if (message.type === 'close') {
    cancelled = true;
  }
};
