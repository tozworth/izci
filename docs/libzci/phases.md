# Implementation roadmap

[Overview](README.md) · [Implementation design](scaffolding.md) ·
[Review](review.md) · [Consumers](crudes.md) · [Checks](validation.md)

A milestone closes when its deliverable works and the listed checks pass, not
when its file list exists. Pending verification is a real dependency, not a
pass. See the build/runtime rule in [README](README.md).

## Done: R1–M3 cliffnotes

All started open at `168874dd`. Details are history in the
[implementation log](implementation-log.md).

| Milestone | Status | One-liner |
| --- | --- | --- |
| R1 bounded output | verified 2026-10-18 | Marked PCM through a slow fake sink exactly once, bounded memory, generation-safe flush |
| R2 one transport | verified 2026-10-18 | One session machine + sequential job workers; held decode can't block Stop or a second session |
| R3 native Opus CLI | verified Windows MSVC 2026-10-18 | `zci-play file.opus` to real end with trim/gain accounting, Ctrl-C, hardware listening |
| R4 browser Opus | implemented, MVP checks pass 2026-10-19 | Same session machine in engine/decode workers + audio worklet; WebCodecs optional |
| M1 files + modules + crudes | verified for MVP 2026-10-19, cleanup 2026-10-23 | Symphonia + OpenMPT/Hively + probe/render jobs in CLI, native crude, PWA crude |
| M2 queue + offline PWA | verified for MVP 2026-10-23 | Durable queue/settings in shared SQL (native SQLite / OPFS), capabilities, one owner, cold offline launch |
| M3 library + facts + assets | MVP-complete 2026-11-09 | Catalog, favorites/ratings/bookmarks, scans, metadata/lyrics/ReplayGain, counts, artwork/renditions, image navigation in both crudes |

## A2 (current goal): move the working Svelte shell into libzci

Status: **in progress**. Transport already runs in the production main window
(`mp3/wav/flac/ogg/opus`, `mod/xm/s3m/it/mo3`, `ahx/hvl` via libzci
`WebEngine` + bounded decode worker + shared worklet through the audio bus;
Howler removed). The rest of the confirmed-baseline Svelte shell moves over in
coherent slices; Svelte stores become observation/binding facades.

In scope for A2:

- All music processing: ReplayGain/R128, full Raf chain, master/volume/mute,
  analysis taps in shared native/WASM DSP.
- Library management: queue/library/catalog, favorites/ratings, scans,
  metadata, play counts/last-played.
- Lyrics, artwork/renditions, image navigation.
- Persistent settings and OPFS-as-truth storage/file-access ownership, one
  profile owner, transport/window/mobile/Oda wiring.

Shells keep presentation only: themes, visualizers/backdrops, workspace/Oda/
mobile chrome, layout, viewports. Browser `<video>` stays on the native path.
Fresh libzci state, no dual writes or old-state conversion. See the
[handoff](handoff.md) for the slice frontier and the
[log](implementation-log.md) for the latest evidence.

Land roughly in this order: playback/transport → music processing (RG/Raf) →
queue/library/catalog + file access/persistence → lyrics/artwork/details +
play counts → settings → window/mobile/Oda bindings.

## Post-MVP backlog

Deferred until the user re-prioritizes; not A2 gates:

- Gapless/crossfade, prepared-source overlap, loadout bundles.
- Core WebCodecs/FFmpeg video transport, native surfaces, hidden-video recovery.
- C ABI / foreign-caller proof (M6), izci-server engine replacement (A1).
- AVIF, HDR/non-ICC color, heap accounting, physical Android/background,
  GNU/Linux, disk-exhaustion, exhaustive perf conformance.
