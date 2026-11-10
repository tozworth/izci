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
- Implementation commit: `2fa2f878` (`Record A2 artwork positive-path live
  evidence`); prior `008a6baf` recorded lyrics positive-path live evidence.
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
- ~129 pure Svelte seams plus the live profile-only worker pin the
  queue/library adoption contract (queue, catalog, scans, jobs, ownership/
  election, bridges, scan-execution + details-query + catalog-browsing +
  entry-reads + output-level + settings-toggle intents plus the owner-call
  and owner-command executors that route them, the
  toggle→snapshot→row→command chain, the tick→dispatch→post chain, and
  the drop→split→post ingest + append + remove + add chains (every
  Svelte batch splitter now has a pinned posting consumer) plus the
  user-facts, managed-root, queue order-edit, queue navigation, and
  queue up-next (single + batch), output-level, settings-toggle,
  settings-sync (dedupe→post), checkpoint (throttled + event-edge),
  and the full tick→resolve→dispatch→post document cycle
  (`runDocumentTick`) plus the restore→plan launch/handoff execution
  (`runRestoreFlow`) intent→command→outcome paths; the worker now passes
  the validated bare group-by selector to core (double-encoding fixed);
  `test:quality-tools` boundary gate keeps seams tested and legacy stores
  out). All
  typechecked/unit-tested/built, worker chunk emitted but
  flag-gated behind `?libzci-profile=1` — no default behavior change.
- Last evidence (2026-11-10 round, artwork positive-path live probe):
  `npm run check` 0/0, `npm test` 319 files / 1,864 pass,
  quality-tools 11 pass, `quality:architecture` exit 0, `build` passes
  (182 precache entries). Headless Helium re-smoke on production `dist/`
  with `?libzci-profile=1` (fresh temp profile, muted): title `izci`,
  `Add files` renders, file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, `profile-owner.worker-*.js`
  requested with one alive worker target, OPFS root holds `izci-v1`;
  zero page/console errors across three consecutive runs. Separately,
  headless Helium drove the production worker under a throwaway profile
  with an ffmpeg-built MP3 carrying the repo icon as APIC cover art:
  ingest `[1]`, `catalog add` (media 1), then the `artwork` job returns
  the 21,284 embedded cover bytes verbatim and the `rendition` job
  returns 18,547 PNG bytes at 256×256; zero worker/page/console errors.
  ARTWORK PASS on the first run — completing the transient-jobs matrix
  live alongside the lyrics positive-path probe. Earlier: lyrics probe,
  groups fix + live proof, restore-flow composer,
  scan-call probe, catalog-lifecycle probe, checkpoint/settings probe,
  tick-run composer, checkpoint posting,
  settings-sync posting,
  settings-toggle posting, output-level posting, queue up-next
  posting, queue navigation posting, queue order-edit posting,
  managed-root posting, user-facts posting, catalog-add posting,
  remove-batch posting,
  append-batch posting, transient-jobs
  probe, catalog/settings persistence, ingest-batch
  posting, document-post step, owner-command router, settings-toggle
  applier, owner-call executor, two-document handoff, ingest/restore +
  OPFS reopen, offline launch;
  headed Helium played real `C:\Users\Toz\Music` tracks across
  streams/OpenMPT/Hively. Still open: managed scans (genuine FSA
  handles).
- Open: managed scans, persistence cutover, music-processing ownership,
  gapless/loadouts, and the remaining domain/transport/window wiring
  (ingest/restore, OPFS reopen, offline launch, owner handoff, and
  catalog/settings persistence are evidenced). Full commit list is in the
  log; the frontier below is what matters.

## Next (do in this order)

1. **Evidence the live worker (A2c foundation).** Ingest/restore, OPFS
   reopen, offline launch, and owner handoff are now evidenced headless
   (see Last evidence). Still to evidence with muted Helium
   `?libzci-profile=1` runs: managed scans reconciling only their root
   (needs genuine FSA handles — the one item with no headless path).
   Log commands + results; this gates everything after it.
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
4. **Wire details and counts (A2d).** Probe-time normalization, lyrics/artwork/
   rendition jobs + cache + viewer, play-count sync from engine observations,
   groups/scan/bookmark execution, `Add` builder from probe `Metadata`. The
   lyric/artwork/rendition job paths are now evidenced headless (see Last
   evidence); viewer, cache behavior under load, counts sync, and shell
   wiring remain.
5. **Close gapless + loadouts + settings (A2e).** Prepared/next-source overlap,
   fades/crossfades, failure policy, loadout context matching + persistent
   bundles. Then **cut over the shell (A2f)**: facade stores, mobile/Oda/window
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
