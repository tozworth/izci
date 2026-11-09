# Implementation roadmap

[Overview](README.md) · [Implementation design](scaffolding.md) ·
[Review](review.md) · [Consumers](crudes.md) · [Checks](validation.md)

A milestone closes when its deliverable works and the listed checks pass, not
when its file list exists. Pending verification is a real dependency, not a
pass. See the build/runtime rule in [README](README.md).

## Done: R1–M3 cliffnotes

All started open at `168874dd`. Details are history in the
[pre-monster-phase archive](../../archive/libzci/implementation-log-pre-monster-phase.md).

| Milestone | Status | One-liner |
| --- | --- | --- |
| R1 bounded output | verified 2026-10-18 | Marked PCM through a slow fake sink exactly once, bounded memory, generation-safe flush |
| R2 one transport | verified 2026-10-18 | One session machine + sequential job workers; held decode can't block Stop or a second session |
| R3 native Opus CLI | verified Windows MSVC 2026-10-18 | `zci-play file.opus` to real end with trim/gain accounting, Ctrl-C, hardware listening |
| R4 browser Opus | implemented, MVP checks pass 2026-10-19 | Same session machine in engine/decode workers + audio worklet; WebCodecs optional |
| M1 files + modules + crudes | verified for MVP 2026-10-19, cleanup 2026-10-23 | Symphonia + OpenMPT/Hively + probe/render jobs in CLI, native crude, PWA crude |
| M2 queue + offline PWA | verified for MVP 2026-10-23 | Durable queue/settings in shared SQL (native SQLite / OPFS), capabilities, one owner, cold offline launch |
| M3 library + facts + assets | MVP-complete 2026-11-09 | Catalog, favorites/ratings/bookmarks, scans, metadata/lyrics/ReplayGain, counts, artwork/renditions, image navigation in both crudes |

## A2 (monster phase): everything into libzci

Status: **in progress**. A2 ends when the confirmed-baseline Svelte shell is
just presentation over libzci — no second queue/library/DSP/settings
implementation. Transport already runs in the production main window
(`mp3/wav/flac/ogg/opus`, `mod/xm/s3m/it/mo3`, `ahx/hvl` via libzci
`WebEngine` + bounded decode worker + shared worklet through the audio bus;
Howler removed). Gapless, prepared-source overlap, and loadouts are A2 scope,
not a later phase. Old M4 is absorbed; old M5/M6/A1 survive only as post-A2
backlog below.

Split into subphases so slices stay reviewable:

- **A2a playback transport (done).** Ordinary streams + OpenMPT/Hively through
  `WebEngine`; Howler removed; legacy module transports superseded.
- **A2b music processing.** ReplayGain/R128, full Raf chain,
  master/volume/mute, analysis taps in shared native/WASM DSP. No second JS
  Raf engine.
- **A2c library + persistence.** Queue/library/catalog, favorites/ratings,
  scans, OPFS-as-truth storage, real File/FSA/native/SAF access, one profile
  owner.
- **A2d details + counts.** Metadata, lyrics, artwork/renditions, image
  navigation, play counts/last-played.
- **A2e gapless + loadouts + settings.** Prepared/next-source overlap,
  fades/crossfades, failure policy, loadout context matching + persistent
  settings bundles.
- **A2f shell cutover.** Transport/window/mobile/Oda bindings; Svelte stores
  become observation/binding facades; flag-gated worker becomes the default.

Shells keep presentation only: themes, visualizers/backdrops, workspace/Oda/
mobile chrome, layout, viewports. Browser `<video>` stays on the native path
until post-A2 video work. Fresh libzci state, no dual writes or old-state
conversion. See the [handoff](handoff.md) for the slice frontier and the
[log](implementation-log.md) for the latest evidence.

## After A2: native program, no Chromium

Once A2 closes, the next consumer is a native program hooking straight into
libzci with no Chromium in sight — same sessions, catalog, DSP, and SQL,
native audio/files/surfaces, no WebView/WASM runtime. The Svelte PWA becomes
one consumer among two, not the definition of the engine.

Post-A2 backlog (not A2 gates):

- Core WebCodecs/FFmpeg video transport, native surfaces, hidden-video recovery.
- C ABI / foreign-caller proof (old M6), izci-server engine replacement (old A1).
- AVIF, HDR/non-ICC color, heap accounting, physical Android/background,
  GNU/Linux, disk-exhaustion, exhaustive perf conformance.
