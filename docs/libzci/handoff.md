# Handoff — 2026-11-09 (A2 monster phase: everything into libzci)

## Goal (read this first)

A2 ends when the confirmed-baseline Svelte shell is just presentation over
libzci — no second queue/library/DSP/settings implementation. Then the next
consumer is a native program hooking straight into libzci with no Chromium in
sight. See [phases.md](phases.md#a2-monster-phase-everything-into-libzci) and
the [gate](validation.md#mvp-svelte-adoption-gate).

Subphases (logical, not a strict sequence — persistence foundation first):

- **A2a transport (done).** Ordinary streams + OpenMPT/Hively via `WebEngine`;
  Howler removed.
- **A2b music processing.** ReplayGain/R128, full Raf chain, master/mute,
  analysis taps in shared native/WASM DSP.
- **A2c library + persistence.** Queue/library/catalog, favorites/ratings,
  scans, OPFS-as-truth, real File/FSA/native/SAF access, one profile owner.
- **A2d details + counts.** Metadata, lyrics, artwork/renditions, image
  navigation, play counts.
- **A2e gapless + loadouts + settings.** Prepared-source overlap,
  fades/crossfades, loadout matching, persistent settings bundles.
- **A2f shell cutover.** Facade stores, window/mobile/Oda bindings, worker
  becomes the default.

## Checkout

- Workspace: `C:\Users\Toz\Projects\izci`, branch `libzci-codex`.
- Implementation commit: `8dd76ddb` (`Surface smoke-battery page errors plus core-loop stall detail (A2)`); finalize verification 2026-11-18: `check` 0/0, unit matrix 357 files / 2342 passed (environmental suite excluded; 358/2349 full), quality-tools 11, i18n/architecture/protocol clean, `build` 177 entries / 19689.56 KiB, Helium 13 sections PASS then `panel-queue-marks-current` 60 s timeout on the same Rust snapshot OOB (`main pageerror: memory access out of bounds` + owner-unavailable binding errors, surfaced by the new battery diagnostics). Previous frontier since `0490e019`: catalog richness to panel feeds (`dc542194`), superseded legacy module/Hively transports deleted (`363a1572`), core file versions (`5e8f3b48`), `check` gate repair (`ab0f69ec`), paged library refresh (`406d72e8`), chunked catalog adds (`177589d2`), handoff refresh (`e0898af`), OOB suspects narrowed (`672d7ec0`), read-path composition proof (`8955a0be`). See the [log](implementation-log.md) for evidence.
- Worktree: clean. No task-owned preview, browser, Cargo, or audio process
  should remain running (the pre-existing `:5199` preview + throwaway Helium
  window from the earlier manual run are not task-owned).
- R1–M3 are done; details are history in the
  [pre-monster-phase archive](../../archive/libzci/implementation-log-pre-monster-phase.md). Do not restart recovery work.

## Where we are

- Svelte transport runs in the production main window through one engine-link
  runtime (`src/lib/services/libzci/runtime.ts`, generated WASM in ignored
  `libzci/generated/`). PCM routes through the existing `audioBusService`;
  master/Raf/visualizer/Media Session stay explicit shell-side bridges for now.
  Video stays on the native `<video>` path.
- ~150 pure Svelte seams plus the live profile-only worker pin the
  queue/library adoption contract (queue, catalog, scans, jobs, ownership/
  election, bridges, scan-execution + details-query + catalog-browsing +
  entry-reads + output-level + settings-toggle intents plus the owner-call
  and owner-command executors that route them, the
  toggle→snapshot→row→command chain, the tick→dispatch→post chain, and
  the drop→split→post ingest + append + remove + add chains (every
  Svelte batch splitter now has a pinned posting consumer) plus the
  user-facts, managed-root, managed-folder lifecycle (add_root handle upload, remove, scan completion refresh), catalog Add
  from picker files (probe→normalize→add plus library/roots refresh), queue console (play/next/previous/remove/move/shuffle/queue-next/clear-queued) plus library facts (favorite/rate) plus library browser (search/collections/sort/paging/counts/remove) plus details reads (lyrics/artwork/rendition/bookmarks/image sequence, bookmark add/remove) plus groups rollups, queue order-edit (single remove + move + shuffle + replace-all),
  queue navigation, queue up-next (single + batch), output-level,
  settings-toggle, live settings/output actions (volume/mute/shuffle/repeat/restart/ReplayGain/threshold console) plus the
  legacy-to-core settings sync bridge (controller transport source for volume/mute, debounced posts), live
  transport position checkpoints (path-matched progress + seek jumps + unload finals, main realm only, headless-proven) plus explicit
  core navigation into the main transport (Play/Next/Previous from any realm materialize through the restore→adapter chain, ingest-selects stay silent) plus
  core Ended advance (legacy yields core-driven ids; loop/stop/advance owned per occurrence, repeat-one replays, exhaustion stops) plus
  removal unload (executed/in-flight occurrences vanishing from the queue unload idle-matched transport) plus
  failure policy (restore/build/load failures report through the transport error channel and stay, hung loads time out) plus
  reset follow (core position resets to ~zero seek idle-matched transport) plus forward follow (manual checkpoints away from zero seek it past threshold; echoes stay silent) plus failure visibility (load failures render in the banner and persist; share-nudges skip failed, stale engine loadings ignored) plus transport actions (pause/play/stop/seek resume core-driven tracks) plus queue order proofs (up-next single, clear-queued, shuffle preserves set+current, clear+reingest) plus step routing (PlayerControls Previous/Next route to core Previous/Next for core-driven tracks) plus Previous/Next proofs (inspector + PlayerControls move current between corrupt occurrences, stable error) plus Oda boot (shell renders via deeplink) plus prepared-source switching (next occurrence stages ahead of Ended; the executor commits it, restored positions bypass) plus Hively finite repeats (provider loops on both engines plus the shell seam; prepared bundles now receive module settings at creation) plus core normalization ownership for streams (worklet gain schedule + effective linear fallback; bus local gain stays unity; ReplayGain console edits forward mid-play) plus honored manual transitions on core-driven loads (fadeout drain / crossfade overlap through staged bundles, legacy-transition fallback, silent no-op falls through to a loud plain load) plus completed module playback-settings adoption (Hively interpolation sent on both engines, module loads carry the live ReplayGain console mode with mid-play forwarding) plus main queue panel shows and plays the core queue (flag-gated read feed with stable occurrence ids, double-click activation through core) plus main queue panel actions reach core (randomize/remove/play-next route fully core-driven selections; other actions pass through) plus main library panel shows the core catalog (flag-gated read feed with stable media ids) plus main library panel actions reach core (toggle-favorite/remove/rate route fully library-driven selections; other actions pass through) plus main favorites view shows core favorites (flag-gated read feed filtered to favorited entries) plus main favorites actions reach core (remove-favorite/rate route fully library-driven selections; other actions pass through) plus library panels show durations and play counts (duration/playCount flow into columns; blank when absent) plus library add-to-queue reaches core (appends own catalog sources; images skipped) plus library play-next reaches core (appends then queues new occurrences next) plus library replace-queue reaches core (clears live order then appends) plus core queue/library selection (click/toggle/range/setAll resolve against core rows) plus core favorites selection (favorites view resolves against core favorited rows),
  and the full tick→resolve→dispatch→post document cycle
  (`runDocumentTick`) plus the restore→plan launch/handoff execution
  (`runRestoreFlow`) intent→command→outcome paths; the worker now passes
  the validated bare group-by selector to core (double-encoding fixed);
  `test:quality-tools` boundary gate keeps seams tested and legacy stores
  out). All
  typechecked/unit-tested/built; the worker boots a live profile
  behind `?libzci-profile=1` (spawn → profile-init → ready →
  snapshot rev 0 witnessed live) — no default behavior change; the permanent `smoke:libzci-profile` battery drives the whole inspector plus the transport loop headless.
- Last evidence (2026-11-11 big session after the 233rd-242nd slices: check/matrix/quality/build green, Helium blocked on Rust snapshot OOB):
  `npm run check` 0/0, quality-tools 11 pass, i18n/architecture/protocol clean;
  full matrix verified green after the 242nd slice (360 files / 2352 passed, only the pre-existing environmental suite excluded).
  Eight behavior slices since the 232nd catalog-snapshot feed (233rd shell chrome follows the effective feed, 234th picker folder imports create core roots, 235th core lyrics, 236th core artwork, 237th core thumbnail covers, 238th queue rows carry catalog facts, 240th scan pill) plus the 239th shared-join consolidation all passed unit gates only; build proof done (178 entries, 19696.98 KiB); headless proof blocks on the Rust WebEngine snapshot OOB (see the log). No Rust or generated-WASM change. Core→legacy settings stays forward-only: the 195th-slice reverse attempt proved the options-forward bridge reverts inspector toggles (see the log), so settings cutover needs protocol/provenance work before any retry — keep new slices to single-realm work. Tests-only round note: full `npm test` shows 1 failed suite (`multiplayer-server-integration`, needs `go run` server, pre-existing environmental, unrelated); excluding it is green. Smoke sections are authored (`node --check` clean) but headless proof awaits a build/Helium round.
  Earlier: full-matrix consolidation plus metadata richness plus copy-filename x3 plus library activation plus queue favorite/rate plus shuffle-play plus core favorites selection plus core queue/library selection plus library replace-queue reaches core plus library play-next reaches core plus library add-to-queue reaches core plus library panels show durations and play counts plus main favorites actions reach core plus main favorites view shows core favorites plus main library panel actions reach core plus main library panel shows the core catalog plus main queue panel actions reach core plus main queue panel shows and plays the core queue plus completed module playback-settings adoption plus honored manual transitions on core-driven loads plus core normalization ownership for streams plus Hively finite repeats plus prepared-bundle settings fix, prepared-source switching plus rapid-nav stability,
  live restore on launch,
  election health (relay + tick),
  options-election inspector,
  flagged-observation facade,
  flagged-binding singleton,
  scan-batch edge matrix, playback-observation adoption
  note, source-reference edge matrix, typed engine-observation
  extraction, capability-keys edge matrix, transport-guard edge
  matrix, play-counts failure paths, normalization failure paths,
  profile-binding failure paths, rendition-cache load invariants,
  foundation lifecycle, hygiene audit, pagehide-teardown live
  evidence, two-document election live evidence, settings-persistence
  live evidence, OPFS-reopen re-evidence, rendition-cache live
  evidence, offline-launch re-evidence, console audit, play-count
  routing note, live-binding evidence, tooling notes, kind-groups
  probe, post-change sweep, ratings probe, wire-encoding contract,
  playback-stall localization, headless-playback boundary, shuffle
  model invariants, finish_scan contract, navigation probe,
  image-sequence probe, extended-gates sweep, reads probe,
  queue-mutation probe, replace-all composer, randomize composer,
  shared validator, artwork probe, lyrics probe, groups fix + live
  proof, restore-flow composer, scan-call probe, catalog-lifecycle
  probe, checkpoint/settings probe, tick-run composer, checkpoint
  posting, settings-sync posting, settings-toggle posting,
  output-level posting, queue up-next posting, queue navigation
  posting, queue order-edit posting, managed-root posting,
  user-facts posting, catalog-add posting, remove-batch posting,
  append-batch posting, transient-jobs probe, catalog/settings
  persistence, ingest-batch posting, document-post step,
  owner-command router, settings-toggle applier, owner-call
  executor, two-document handoff, ingest/restore +
  OPFS reopen, offline launch plus effective-feed context menus plus
  core-routed mutators and Oda lists plus keyboard Delete/Enter over the
  effective feed plus menu/mutator/keyboard consolidation plus navigation and
  details entry points for core rows plus chat sharing against the effective
  feed plus big build/test/Helium verification session plus smoke-battery
  timing fix plus core up-next panel plus effective selected items and details
  targets plus now-playing favorite/rate through core plus picker file adds
  reach core plus favorites-view playing row follows the flag plus
  selection/facts consolidation plus file-association launches through core
  plus main-window catalog snapshot feed plus shell chrome follows the
  effective feed plus picker folder imports create core roots plus core lyrics
  reach the lyrics tab plus core artwork reaches the artwork surfaces plus
  core covers reach the thumbnail cache plus queue rows carry catalog facts
  plus shared occurrence-to-media join plus full-matrix consolidation plus
  scan progress in the library panel plus scan cancel plus file-loadout fallback plus smoke dblclick fix plus big build/test/Helium session;
  headed Helium played real `C:\Users\Toz\Music` tracks across
  streams/OpenMPT/Hively. Still open: picker-granted folder proof with a real
  user gesture (the scan pipeline itself — staging, enumeration, probing,
  reconciliation, per-root attribution — is now evidenced headless).
- Open: persistence cutover (OPFS-as-truth flip), core DSP ownership,
  gapless/loadouts/settings bundles, shell default flip, Rust-gated commands
  (library membership, play-count reset, subsong occurrences, wire publication
  for sizes/bitrates/genre/source_revision), panel drop plus Options folder
  routing, scan cancel/rescan surfaces, renditions/bookmarks/image-viewer
  content, and Helium proof for the 233rd–242nd slices (matrix/build green, headless blocks on the Rust snapshot OOB;
  picker-granted folder gesture still wanted). Full commit list is in the log.

## Next (do in this order)

1. **Evidence the live worker (A2c foundation).** Content reads (lyrics/artwork/thumbnails/queue facts), shell chrome, picker files/folders, and scan progress are now wired main-realm through the flagged worker (see Last evidence). Remaining headed items: a picker-granted folder run with a real user gesture (no headless path for the native picker dialog), plus headless proof for the 233rd–242nd slices (blocked on the Rust snapshot OOB fix).
   OOB triage note (tests-only read, no runtime repro): the snapshot path
   itself is safe Rust — `Session` seeds a non-empty normalization program
   (`session.rs` default), `normalization_program()` never returns empty, and
   `WebEngine::snapshot`/`gain_schedule` only serialize. Suspects narrow to
   the audio render path (worklet renderer, decode worker, gain application)
   where the trap actually fires; needs the authorized rebuild + headless
   repro, not more code reading.
   Log commands + results; headed proof gates the default flip. Svelte-side
   verification is green without builds/Helium (`npm run check` 0/0 after
   the sqlite-wasm restore, full `npm test` 357 files green, quality-tools
   11/11): the next session can go straight to headed/Helium work.





2. **Cut over persistence and file access (A2c).** OPFS profile as truth
   (Svelte IDBs become migration sources/read caches); real `File`/FSA/native
   access with one profile owner; orphan recovery; fresh libzci state, no
   old-state conversion. Worker-side persistence it depends on is now
   evidenced (catalog roots + settings row stable across reopen); flip the
   flag default only with that reopen evidence in hand.
3. **Move music processing into core DSP (A2b).** RG/R128, full Raf chain,
   master/mute, analysis taps in shared native/WASM code; delete the second JS
   engine path instead of bridging around it. Keep the `auto-amp` video bypass
   and the existing `<video>` path.
4. **Wire details and counts (A2d).** Main-realm reads now cover lyrics/artwork/thumbnails/queue facts plus scan progress display (see Last evidence);
   remaining: rendition jobs + cache + viewer, play-count sync from engine
   observations, groups/bookmark execution, image navigation, panel drop plus
   Options folder routing, scan cancel/rescan surfaces, and Rust-side
   metadata richness (Svelte wire publication is closed: snapshot rows carry
   genre/year/track/disc/source_revision plus parsed size/mtime, feeds
   estimate bitrate and surface real file versions, loadout file keys match
   exactly — only Rust `Metadata` size/bitrate fields remain open).


5. **Close gapless + loadouts + settings (A2e).** Prepared/next-source overlap,
   fades/crossfades, failure policy, loadout context matching + persistent
   bundles. Then **cut over the shell (A2f)**: facade stores, up-next panel, keyboard wiring, details content, mobile/Oda/window
   bindings, worker on by default.
6. Explicit gaps to close before claiming parity: stream playback-rate, Hively
   tempo/pitch/repeat, full core normalization ownership.

Out of scope for A2: core video transport, C ABI, izci-server adoption, AVIF/
HDR, physical Android/background, GNU/Linux, disk-exhaustion, exhaustive perf.

## How to work

- Land coherent, reviewable slices (one behavior per commit); record commit,
  command, target, input, result, and limits in the implementation log. Never
  infer a closed subphase from typecheck or a single short fixture.
- Touch `src/lib/services/libzci/` seams and the profile owner worker; shrink
  Svelte stores toward facades. No dual writes, no legacy-store imports beside
  the worker (the boundary gate enforces this), no video rework.
- Preserve ordinary profiles/grants (temp browser profiles only); sound checks
  use muted/low output.

### Local setup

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

`libzci/generated/` is ignored — build it before a clean `npm run build`.
Rust 1.98.1, Emscripten 4.0.10, matching wasm-bindgen per the log. Real audio:
`C:\Users\Toz\Music` (opus/flac + `Mod` folder); generated fixtures in
`.local/libzci/media/`. There is no `izci-tests` folder.

### Browser testing (standing user authorization, 2026-11-10)

Helium runs for the A2 gate need no re-ask under AGENTS.md (browser scope
only; Rust/WASM/native rebuilds still need their own request):

- Binary `C:\Program Files\imput\Helium\Application\chrome.exe`
  (`executablePath` + `--mute-audio`, cf. `libzci/consumers/crude-pwa/test/
  *.mjs`); fall back to Playwright bundled Chromium only if Helium fails.
- Build first, serve `dist/` on a temp port, stop the server after. Fresh temp
  profile always; installed/offline checks in the temp profile only.
- Allowed: `?libzci-profile=1` ingest/restore/scans/OPFS reopen/owner
  loss/handoff/jobs, resolved-load playback (muted), console/page-error and
  OPFS/IDB inspection. Don't edit generated WASM or browser source mid-run.

### Editing (Windows CRLF working copy)

- Working-copy text files are CRLF. The file-edit tool cannot match
  multi-line spans: use single-line anchors, and verify every change
  with `git diff` as ground truth — the read tool occasionally serves
  stale views, and edit confirmations alone are not evidence.
- Scripted edits must preserve CRLF and no-BOM UTF-8, and re-verify
  anchor text immediately before use (earlier deletions shift later
  hand-computed indices). Review `git diff` before every commit; for
  the handoff in particular, never let the Earlier list drop or
  duplicate items.
