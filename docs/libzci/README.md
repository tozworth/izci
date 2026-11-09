# libzci implementation plan

Build an embeddable Rust music/media engine that runs a native player without
JavaScript and an offline PWA through WebAssembly and browser adapters. It
replaces izci's overlapping player, catalog, persistence, and DSP
implementations. The existing shells remain presentation code.

R1–M3 are done (see [roadmap cliffnotes](phases.md#done-r1m3-cliffnotes)).
Current goal is **A2: move more and more of the confirmed-baseline Svelte
shell into libzci** — all music processing (ReplayGain/R128, full Raf,
master/analysis), library management and play counts, lyrics, artwork, and
persistent settings — with Svelte stores shrinking to observation/binding
facades.

## MVP scope (2026-11-09, revised)

Required for MVP:

- The PWA/desktop shells consume libzci for queue, library, persistence and
  playback: MP3, WAV, FLAC, OGG/Vorbis, Opus, OpenMPT modules, AHX/HVL.
- All music processing in shared core DSP: ReplayGain/R128, full Raf chain,
  master/volume/mute, analysis taps.
- Library membership, favorites/ratings/scans, metadata, lyrics, artwork/
  images, play counts, persistent settings, real file access, installed/offline
  behavior, one owner per profile.
- Basic transport/status/control continuity. Browser `<video>` stays
  presentation-owned.

Deferred (post-MVP backlog unless re-prioritized):

- Gapless/crossfade and prepared-source overlap, loadout bundles.
- Core WebCodecs/FFmpeg video transport, native surfaces, hidden-video recovery.
- C ABI / foreign-caller proof, izci-server adoption ahead of the shells.
- AVIF, HDR/non-ICC color, heap accounting, physical Android/background,
  GNU/Linux, disk-exhaustion, exhaustive perf/conformance.

## Start here

Work was paused and the goal cleared on 2026-11-08. See the
[handoff](handoff.md) for the checkout, verified checkpoint, outstanding work and
local setup before continuing in a new chat.

Current work: A2 is in progress. Svelte transport already runs on the libzci
`WebEngine` (reference Opus/Symphonia/modules-reference + bounded decode worker
+ shared worklet via the audio bus; Howler removed). The flag-gated
(`?libzci-profile=1`) profile owner worker pins the queue/library adoption
contract; persistence cutover, music-processing ownership, and remaining
domain/transport/window wiring are the next slices. See the
[handoff](handoff.md), [roadmap](phases.md) and
[MVP gate](validation.md#mvp-svelte-adoption-gate). Preserve ordinary
profiles/grants; sound checks use muted/low output.

```text
lossless pipeline -> one transport -> native Opus CLI -> browser Opus
  -> files/modules/crudes -> persistent queue/PWA -> library/assets
  -> Svelte shell into libzci (current: processing + library + settings)
  -> backlog: gapless/loadouts -> video -> C embedding/server
```

## Product decisions carried forward

- Native consumers embed compiled Rust/media code, no JS runtime. Core supports
  multiple sessions and device-free rendering.
- Browser is a first-class offline PWA beside native. Both share domain, SQL,
  and DSP. Glue executes platform ops, never becomes a second engine.
- Reference Opus (libopus/libopusfile) is mandatory; WebCodecs audio optional.
  Startup-registered providers own current/probe/render instances.
- SQLite owns durable domain state on both targets. FSA capabilities stay in
  separate IndexedDB; native/SAF references stay genuine. Presentation prefs
  stay outside the engine.
- Library uniqueness, duplicate queue occurrences, per-subsong facts, metadata,
  lyrics, patterns, artwork, images are engine scope. Images never enter the
  music queue.
- Raf keeps useful roles/controls with shared native/WASM kernels as part of
  A2. Old algorithms/sound/defaults/presets need no compatibility.
- Video uses browser codecs under core transport/timing in the long term; the
  PWA ships no software video bundle. Keep the existing browser video path
  during adoption.
- Fresh libzci state. No old-state reader, migration, dual writing, or backup/
  restore. Preserve existing profiles/grants while building the engine.
- Themes, visualizers, backdrops, desktop/mobile/Oda, workspace stay shells.
  Tag writing, Troubadour, conversion, plugin ABI need separate decisions.
- Server keeps signaling/admission/pairing/permissions/WebRTC delivery
  (source-file or buffered Opus, independent Freeplay, no live RTP).

[Boundaries](boundaries.md) and [contracts](contracts.md) hold the behavioral
requirements; [scaffolding](scaffolding.md) holds implementation defaults.

## Executing the plan

Use the [roadmap](phases.md), [consumer behavior](crudes.md), and
[validation](validation.md). [Reference](reference.md) links source/inputs.

Follow [AGENTS.md](../../AGENTS.md), including build/runtime authorization. A
milestone awaiting a required runtime check stays pending. Commit coherent
behavior changes with target/command/input/result in the log.
