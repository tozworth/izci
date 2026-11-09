# Handoff — 2026-11-09 (A2 hundred-nineteenth slice)

## Checkout and scope

- Workspace: `C:\Users\Toz\Projects\izci`, branch `libzci-codex`.
- Implementation commit: `5f70199a` (`Pin libzci boundary quality gate for A2`).
- Worktree: clean after this documentation checkpoint; no task-owned preview,
  browser, Cargo or audio process should remain running.
- The MVP is **Svelte adoption with working playback for most existing formats**,
  not full parity with every research goal. A2 is now in progress; it is not
  complete.
- Follow [phases.md](phases.md), the
  [MVP readiness gate](validation.md#mvp-svelte-adoption-gate), and the current
  [implementation log](implementation-log.md). Historical phase labels are not
  completion evidence.

## Current implementation

R1–M3 have substantial native/browser evidence. M3 is complete for the MVP
scope. Both crudes exercise catalog identities/facts, paged/grouped queries,
managed scans, metadata/lyrics, ReplayGain/R128, consumed-media play counts,
artwork, image imports/scans, captured image navigation and separate bounded
rendition caches.

A2's transport slices are implemented in the production Svelte main window
(same as the third slice, unchanged since):

- Ordinary stream formats (`mp3`, `wav`, `flac`, `ogg`, `opus`), OpenMPT
  tracker modules (`mod`, `xm`, `s3m`, `it`, `mo3`) and Hively modules (`ahx`,
  `hvl`) load and play through the libzci `WebEngine`, reference
  Opus/Symphonia/modules-reference providers, a bounded decode worker and the
  shared audio-only worklet. Both Svelte transports share one engine-link
  runtime; generated WASM now emits to workspace-ignored `libzci/generated/`.
- PCM is routed through the existing `audioBusService` source route. Master
  volume, transition/fade gain, the Raf compatibility graph, visualizer analyser
  and Media Session facade remain explicit shell-side bridges, not a second
  transport. Video stays on the native `<video>` path (M5 deferred); Raf stays
  shell-side with an explicit `auto-amp` video bypass (M4 deferred).
- The old Howler transport, dependency, ambient types and test were removed.
  The legacy OpenMPT and Hively audio transports are superseded (OpenMPT
  pattern songs still use the legacy inspection worker; Hively pattern songs
  use output-free replay-core inspection).

Since then, pure Svelte seams plus the live profile-only worker pin
the queue/library adoption contract (all typechecked, unit-tested, built;
worker chunk emitted but flag-gated with no default behavior change; lock/
channel wiring, transport, and job execution remain open;
storage/capability/routing/binding/election/checkpoint/probe-input/scan-walk/
staging/filter/run/add/jobs/worker-adapters/launch/election-client/probe
landed since):

- Queue: snapshot probe + validated snapshots + read-only facade (+
  `catalog_revision`), command boundary (all 12 `QueueCommand`s, settings mapping), durable request ids
  (revision-prefixed + 128-revision window), live-`File` source registry,
  `QueueLoad` → playback resolution (`access-required` vs `unsupported`),
  Svelte→core settings mapping, checkpoint schedule (2 s throttle, granted +
  no-pending gate, frame→second conversion), transport guards.
- Catalog/library: snapshot probe + read-only facade (rating `0..10` →
  half-star), validated catalog pages/rows before facade feeding, user-facts commands (favorite/rate/bookmark/remove) + rating
  mapping, `add` builder from probe inputs (`1..256` per command), query boundary, groups boundary + view mapping (years/folders
  shell-side), bookmarks boundary + sorting, image-sequence boundary +
  stepping, managed scan-roots boundary + folder mapping, root command
  builders, capability stage keys, ingest request boundary, probe input
  boundary (provider→kind, revision, duration, `MediaInput` + 4 MiB batch),
  scan walk boundary (relative paths, recursion gate, depth 64, 1M visited,
  cancellation), scan staging splitter (greedy 256-entry + 4 MiB payloads),
  scan extension filter (`verify_unknown` gate + failure classification),
  scan run orchestration (walk→filter→probe→change-check→stage with injected
  adapters, live progress reporting), worker scan adapters (injected probe/WASM, SHA-256 digests,
  capability staging, `stage_scan` calls), facts-only probe worker + pool
  (same provider stack plus raster image inspection, no output), separate
  rendition cache (64 MiB/256 entries, injected Rust eviction policy),
  transient job budgets (4 per kind,
  scoped cancellation), scan observation, rendition requests, lyrics documents
  + active-cue lookup, play-count and normalization observations.
- Owner client + live worker (`?libzci-profile=1` gated):  queue + catalog
  mutate + catalog_query + catalog_groups + bookmarks + image_sequence +
  lyrics + artwork + rendition + roots + begin_scan + cancel_scan +
  finish_scan + ingest + restore + attach/context/ack/output-error/close
  through one shared 32-request
  table (attach/context/ack/output-error/close are fire-and-forget), with
  validated outcomes/pages/rows throughout (queue/ingest/catalog outcomes,
  catalog pages, bookmarks, roots, plans, summaries, loads, sequences,
  lyric/artwork payloads) and
  snapshot → queue-facade (+ `access`/`scan` tracking) and catalog-page →
  catalog-facade routing; unified profile store composes facades + registry +
  client + `access`/`scan` readables + unified observation; worker protocol
  pins all channels including lifecycle; worker owns OPFS/SQLite `WebProfile`,
  capabilities, file map, staging, ingest append/select, and snapshot
  publication (transport open; scan/lyric/artwork/rendition execution live
  but file-evidence pending); `src/main.ts` spawns `default` only when
  flagged, emitting the worker chunks without changing default behavior.
- Profile ownership: fresh `izci-v1` namespaces (OPFS/channel/lock/IDB) with
  name validation, OPFS/SQLite pool layout + error mapping, capability
  registry + staging/GC, JSON/BigInt routing boundary, single-owner election
  protocol + budgets/timeouts (16 clients, 32 in-flight/pending, 64 cached
  results, 1 s tick, 3.5 s owner timeout, 30 s client/request timeouts),
  election client state machine (terms, 16-client sequencing, deduped
  execution, pending queue, tick liveness),
  access contract + UI-action mapping, transport guards.
- Explicit bridges: native-video + shell-Raf + playback-gap registry +
  mobile/Oda/window consumer contract.

Recent commits (this session, oldest first):

| Commit | Behavior |
| --- | --- |
| `7c618b52` | Pin Svelte core queue command boundary |
| `6be34c65` | Declare explicit video/Raf bridges |
| `7be634cc` | Source registry, catalog observation, owner-client wire |
| `93d9e6c9` | Catalog user-facts command boundary |
| `265c4d5b` | Svelte→core settings mapping |
| `015006d4` / `1e4da352` / `b8afeb29` | Owner catalog mutate/query/groups channels |
| `b08991ce` / `cdbeab07` | Catalog query/groups boundaries |
| `f989de3f` / `e569eca6` / `fd38adfc` / `afeda083` | Owner bookmarks/image/roots/scan channels |
| `9bb67768` | QueueLoad → playback resolution |
| `bb64b4e1` / `c8f716cf` | Bookmarks/image-sequence boundaries |
| `d2ca0c62` / `2a442f80` | Scan roots boundary + root command builders |
| `8660847f` / `421fc304` | Capability keys + ingest request boundary |
| `cc01e530` / `47cd1e8b` / `1d6ba791` | Play-count/normalization/lyrics boundaries |
| `b19934ef` | Queue observation carries catalog revision |
| `1f9c2349` / `e65e3d92` | Worker protocol + unified profile store |
| `8b224a4b` / `c7ee9f53` / `2247043a` | Durable ids + access contract/wiring |
| `c371c37c` / `40e40a15` | Scan observation boundary + wiring |
| `5f746b2c` | Rendition request boundary |
| `83b7c4e1` / `c2d2ca8c` | Profile namespaces + transport guards |
| `7cfe2907` / `4dc71e09` / `0afdffe4` | Worker lifecycle channels + owner ingest/restore |
| `afe27103` | Scan batch bounds |
| `39b24796` | Stub profile owner worker + spawn helper |
| `c2774b7f` / `42db93aa` / `b9dc2058` | Owner attach/context/ack/output-error/close |
| `a9e206a9` | Unified load validation + complete result checks |
| `f497bcfb` | Restore flow planning |
| `40401d71` | Unified profile observation |
| `5f25e20e` | Fold unified observation into profile store |
| `fdf1f0b5` | Wire durable revision-prefixed ids into owner client |
| `8f24c225` | Validate queue/catalog outcomes |
| `7022130c` | Add Svelte profile storage and capability seams |
| `94ed50fd` | Grow stub worker into live profile-only owner |
| `fd4c122c` | Wire first profile binding construction site |
| `bd8cf07c` | Pin single-owner election boundary |
| `bf7fe267` | Pin checkpoint scheduling boundary |
| `abbc1804` | Pin probe input boundary |
| `93dc5cd0` | Pin scan enumeration boundary |
| `d9acba16` | Pin scan staging splitter |
| `48f2d046` | Pin scan extension filter |
| `34744f51` | Compose scan run orchestration |
| `803b6b31` | Add catalog add command builder |
| `ddeac54f` | Pin transient job budget |
| `e8010e18` | Bridge scan runner to worker adapters |
| `62d88ceb` | Pin launch-scan ordering |
| `9c9e7105` | Pin election client state machine |
| `6ed039c0` | Add facts-only probe worker and pool |
| `16556f38` | Execute scans in the profile owner worker |
| `21b7bc5a` | Validate worker results in the owner client |
| `b37ea971` | Validate snapshot profiles in the owner client |
| `e41d7b1f` | Pin rendition cache boundary |
| `5234bd65` | Publish live scan progress observation |
| `1d7e0639` | Serve on-demand lyric jobs in the owner worker |
| `a0d695f8` | Serve on-demand artwork jobs in the owner worker |
| `49cacef4` | Serve cached rendition jobs in the owner worker |
| `1310749e` | Probe raster images in scans |
| `417523b7` | Roll back superseded scan staging |
| `6ebd0a29` | Recover orphaned capabilities on ingest failure |
| `2bac7d85` | Extract source-reference leaf to break import cycle |
| `54fdbbe4` | Align catalog remove batch with core MAX_BATCH |
| `0928c083` | Reject empty request revision prefixes |
| `7ca4f17a` | Pin engine normalization/play-count observation |
| `8e5c6384` | Compose transport sync decisions from engine observations |
| `b7a33747` | Split catalog add batches for picker Add flows |
| `8d922682` | Surface engine observation through playback mapping |
| `a2a0b353` | Compose document tick from restore and playback observation |
| `22e0e34b` | Wire election lock/channel transport for single owner |
| `485aad26` | Build catalog add inputs from probe facts |
| `b1fb57e` | Plan Ended queue advancement once per generation |
| `1642ee53` | Fold Ended advancement into document tick |
| `c0641db3` | Align ingest and decode file size caps with crude |
| `21c48da8` | Pin shared liveness payload for election snapshots |
| `38ab4a67` | Compose elected profile binding with single worker owner |
| `0c524c99` | Pin follower-to-owner forwarded request contract |
| `fdc725b8` | Execute forwarded follower requests on owner |
| `d740cbd8` | Switch flag-gated binding to elected single owner |
| `7bcc7904` | Intercept forwarded profile requests in owner channel |
| `d4cd8230` | Execute forwarded requests in elected owner |
| `b9464aa8` | Pin follower sending path over election channel |
| `b5dd1fb5` | Wire follower sending into elected binding |
| `c575db43` | Pin owner+follower forwarding round-trip |
| `1cc7fd43` | Pin document tick loop driver |
| `0bf9508b` | Pin queue-load playback adapter |
| `2bf144b7` | Pin document dispatch composer |
| `05250c72` | Pin queue selection identity map |
| `03b2f07a` | Pin ingest batch splitter |
| `255bbb09` | Pin manual navigation intent map |
| `227d6350` | Pin up-next queueing intent map |
| `3f74c1bf` | Pin queue order-edit intent map |
| `942a2fe3` | Pin settings change detector |
| `644f9032` | Pin append batch splitter |
| `958de5f1` | Pin remove batch splitter |
| `e279cba2` | Pin user-facts intent dispatcher |
| `9cfdf84a` | Pin managed-root intent dispatcher |
| `d72d51fb` | Pin catalog facade revision tests |
| `5f70199a` | Pin libzci boundary quality gate |

## Remaining work and caveats

1. **Evidence the live worker, then cut over and attach transport.** Scan
   execution is wired but has no real-file run yet: muted-Chromium
   `?libzci-profile=1` runs for ingest/restore/scans with real local files,
   OPFS reopen, owner loss/handoff, and installed/offline launch. Then cut
   persistence over (OPFS as truth), wire locks/channels onto the election
   boundary, and attach transport (`attach`/`context`, restore/
   materialization, checkpoints with play-count `syncPlayback`).
2. **Cut over persistence and file access.** OPFS profile as truth (Svelte
   IDBs become migration sources/read caches); real `File`/FSA/native access
   with one profile owner; staged scans reconciling only their root; orphan
   recovery. Fresh libzci state, no old-state conversion. Flip the
   `?libzci-profile=1` default only with real-file reopen evidence.
3. **Wire the remaining domain.** Metadata normalization at probe time,
   lyrics/artwork/image jobs + rendition cache + viewer navigation
   (`lyrics-document`, `image-sequence`), play-count/normalization sync from
   observations, transport wiring from resolved loads, groups/scan/bookmark
   execution, `Add` media builder (needs probe `Metadata`).
4. **Close explicit compatibility gaps before claiming parity:** ordinary-stream
   playback rate, Hively tempo/pitch/repeat, full core normalization/ReplayGain
   ownership, and any crossfade/prepared-source behavior not yet re-evidenced
   on the new backend. Video stays native `<video>` (M5 deferred); Raf stays
   shell-side (M4 deferred).
5. AVIF, broader HDR/color handling and formal image-decoder heap accounting
   remain post-MVP backlog. Full Raf parity/loadouts/gapless work, C ABI,
   izci-server adoption, physical Android/background and GNU/Linux stay
   post-MVP unless the user reprioritizes them.

## Last verification (2026-11-10 evidence round, full suite + Helium)

Windows x64 (docs-only evidence; no code, worker, transport, or default
behavior change):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 310 files / 1,768 tests passed.
- `npm run test:quality-tools`: 11 passed.
- `npm run build`: passed. PWA precache: 182 entries (19,575.98 KiB).
- `npm run quality:architecture`: exit 0.
- Fresh headless Helium smoke (production `dist/` preview, temporary port,
  `?libzci-profile=1`, fresh temp profile, muted): title `izci`, `Add files`
  renders, file-input accept covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`,
  `profile-owner.worker-*.js` requested with a live worker target, zero
  page/console errors.
- Manual headed-Helium run (throwaway profile, same URL): real local tracks
  from `C:\Users\Toz\Music` spanning ordinary streams, OpenMPT modules and
  Hively modules all played fine (load/play/pause/seek/resume through the
  Svelte `WebEngine` transport).
- Real local-file scan/ingest/restore/lyrics/artwork/rendition runs remain
  the gate.
- Older retained transport history (muted headless Chromium, production
  `dist/` preview): `tone.ahx`/`tone.hvl`/`tone.mod`/`44100-1.mp3`
  play/pause/seek/resume with no page/console errors; `snapshot.test.ts` +
  Hively inspection coverage.

Pure-seam results do not establish physical Android/background, GNU/Linux,
installed-PWA lifecycle, or long-duration ownership-loss behavior for the
adopted path; the live worker + real-file playback evidence remain the A2
gate.

## Local setup for continuation

From the repository root in PowerShell:

```powershell
$env:CARGO_HOME="$PWD/.local/desktop-toolchain/cargo"
$env:RUSTUP_HOME="$PWD/.local/desktop-toolchain/rustup"
$env:PATH="$env:CARGO_HOME/bin;$env:PATH"
. ./libzci/scripts/windows-toolchain.ps1
python libzci/scripts/build-browser-codecs.py
python libzci/scripts/build-browser-modules.py
python libzci/consumers/crude-pwa/scripts/build-wasm.py
npm run check
npm test
npm run build
```

The production shell imports generated browser assets from
`libzci/generated/`; those files are ignored and must be
built before a clean `npm run build`. Rust 1.98.1, Emscripten 4.0.10 and the
matching wasm-bindgen CLI are recorded in the implementation log and vendor
pins. Real local audio lives in `C:\Users\Toz\Music` (opus/flac plus the
`Mod` tracker folder) and generated fixtures under `.local/libzci/media/`
(`r3`/`r4`/`m1`/`m3`); there is no `izci-tests` folder — do not reference it.

## Authorized browser testing (standing user authorization, 2026-11-10)

The user explicitly authorized Helium browser evidence runs for the A2 gate,
so continuation sessions must not re-ask per the AGENTS.md build/runtime
rule before running them. Scope:

- Helium binary: `C:\Program Files\imput\Helium\Application\chrome.exe`
  (verified on disk; Ungoogled-Chromium fork, hence the `chrome.exe` name).
  Drive it headless via the crude-pwa Playwright 1.61.1 harness precedent
  (`executablePath` + `--mute-audio`, cf. `libzci/consumers/crude-pwa/test/
  *.mjs`), or via CDP for live inspection. Fall back to Playwright's bundled
  Chromium (`chromium-1234` in the local ms-playwright cache) only if Helium
  fails to launch headless.
- Build first (`npm run build`), serve `dist/` on a temporary port, stop the
  preview server afterward. Always use a fresh temporary browser profile so
  ordinary izci data/grants are preserved; installed/offline PWA checks run
  in the temp profile only.
- Allowed against the live page: `?libzci-profile=1` worker runs for
  ingest/restore/scans/OPFS reopen/owner loss/handoff/jobs, resolved-load
  playback (muted output still advances position/EOF), console/page-error
  collection, and OPFS/IDB inspection. Do not edit generated WASM or browser
  source while an evidence run is active.
- This authorization covers browser testing only. Rust/WASM rebuilds, native
  builds, and any other AGENTS.md-gated work still need their own explicit
  request.

Commit coherent A2 slices. Record actual browser interactions and measurements
in the implementation log; do not infer a closed milestone from typecheck or a
single short fixture.
