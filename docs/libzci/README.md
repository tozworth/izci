# libzci implementation plan

Build an embeddable Rust music/media engine that runs a native player without
JavaScript and an offline PWA through WebAssembly and browser adapters. It
replaces izci's overlapping player, catalog, persistence, and DSP
implementations. The existing shells remain presentation code.

R1–M3 are done (see [roadmap cliffnotes](phases.md#done-r1m3-cliffnotes)).
Current goal is **A2, the monster phase: everything into libzci**. Move more
and more of the confirmed-baseline Svelte shell into shared core — all music
processing (ReplayGain/R128, full Raf, master/analysis), library management
and play counts, lyrics, artwork, gapless/prepared overlap, loadouts, and
persistent settings — with Svelte stores shrinking to observation/binding
facades. After A2, the planned future is a native program hooking straight
into libzci with no Chromium in sight.

## MVP scope (2026-11-09, revised)

Required for A2:

- The PWA/desktop shells consume libzci for queue, library, persistence and
  playback: MP3, WAV, FLAC, OGG/Vorbis, Opus, OpenMPT modules, AHX/HVL.
- All music processing in shared core DSP: ReplayGain/R128, full Raf chain,
  master/volume/mute, analysis taps — plus gapless/crossfade and
  prepared-source overlap.
- Library membership, favorites/ratings/scans, metadata, lyrics, artwork/
  images, play counts, loadouts, persistent settings, real file access,
  installed/offline behavior, one owner per profile.
- Basic transport/status/control continuity. Browser `<video>` stays
  presentation-owned until post-A2 video work.

Deferred (post-A2 backlog unless re-prioritized):

- Core WebCodecs/FFmpeg video transport, native surfaces, hidden-video recovery.
- C ABI / foreign-caller proof, izci-server adoption ahead of the shells.
- AVIF, HDR/non-ICC color, heap accounting, physical Android/background,
  GNU/Linux, disk-exhaustion, exhaustive perf/conformance.

## Start here

Work was paused and the goal cleared on 2026-11-08. See the
[handoff](handoff.md) for the checkout, verified checkpoint, outstanding work and
local setup before continuing in a new chat.

Current work: A2 is in progress, split into subphases (see
[roadmap](phases.md#a2-monster-phase-everything-into-libzci)). Svelte transport
already runs on the libzci `WebEngine` (reference Opus/Symphonia/
modules-reference + bounded decode worker + shared worklet via the audio bus;
Howler removed). The flag-gated (`?libzci-profile=1`) profile owner worker pins
the queue/library adoption contract; music-processing ownership, persistence
cutover, gapless/loadouts, and remaining domain/transport/window wiring are the
next slices. See the [handoff](handoff.md), [roadmap](phases.md) and
[MVP gate](validation.md#mvp-svelte-adoption-gate). Preserve ordinary
profiles/grants; sound checks use muted/low output.

```text
lossless pipeline -> one transport -> native Opus CLI -> browser Opus
  -> files/modules/crudes -> persistent queue/PWA -> library/assets
  -> everything into libzci (current: A2a-f)
  -> native program with no Chromium (next)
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
  A2, plus gapless/prepared overlap and loadout matching. Old algorithms/sound/
  defaults/presets need no compatibility.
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
