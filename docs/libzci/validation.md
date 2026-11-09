# Verification

[Overview](README.md) · [Roadmap](phases.md) · [Review](review.md)

Tests, builds, devices, browser pages, and installed PWAs prove different
things. Follow AGENTS.md for authorization. History lives in the
[implementation log](implementation-log.md); phase labels there are historical,
not completion claims.

## MVP Svelte-adoption gate

A2 closes when the confirmed-baseline Svelte shell runs on libzci for:

| Area | Required result |
| --- | --- |
| Playback | MP3, WAV, FLAC, OGG/Vorbis, Opus, OpenMPT modules, AHX/HVL open/play/pause/seek/EOF through the public API with real files |
| Music processing | ReplayGain/R128 + full Raf chain, master/volume/mute, analysis taps owned by shared core DSP, not a second JS engine |
| Transitions | Gapless joins, fades/crossfades, prepared-source overlap and failure policy in core; no stale prepared source |
| Domain | Queue, library, favorites/ratings, managed scans, metadata, lyrics, artwork/images, settings, loadouts, play counts go through shared core; Svelte stores are observation/binding facades |
| Storage/access | Native SQLite + browser OPFS reopen; real File/FSA/native/SAF access; one profile owner |
| Browser/PWA | Typecheck/build, installed/offline launch, real local playback; headless Chromium acceptable for MVP |
| Compatibility | Existing browser `<video>` path still works; any temporary bridge is explicit and outside migrated domain authority |

Not required for A2: core video transport, C ABI, izci-server adoption, AVIF,
HDR/non-ICC color, heap accounting, physical Android/background, GNU/Linux,
disk-exhaustion or exhaustive perf conformance.

## Evidence

Record commit, command, target/browser, input, result, and limits in the log.
Use `open` / `implemented; checks pending` / `verified`. Never log tokens, SDP,
or file contents. A milestone awaiting a required runtime check stays pending.
