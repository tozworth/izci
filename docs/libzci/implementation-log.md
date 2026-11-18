# libzci implementation log

Pre-monster-phase history (everything up to the 2026-11-10 verification / headed-Helium acceptance run, including A2 slices 1-119, the MVP rescope, M3/M2/M1, recovery, and Phase 0-2) now lives in [implementation-log-pre-monster-phase.md](../../archive/libzci/implementation-log-pre-monster-phase.md). This file keeps the A2 monster-phase continuation (120th slice onward).

## 2026-11-18: A2 finalize verification round — branch green, Helium one step further, still blocked on the Rust snapshot OOB

Status: **check/full-matrix/quality/build green; Helium 13 sections PASS, then `panel-queue-marks-current` 60 s timeout on the same `Session::snapshot` OOB (no product change beyond committed battery diagnostics)**. Finalize target for this round is branch-green + docs (no merge, no milestone-close claim): commit the pending smoke diagnostics, re-prove the gates on a clean tree, record fresh Helium evidence, push `libzci-codex`. A2 stays open.

- Battery (`scripts/smoke-libzci-profile.mjs`, committed as `8dd76ddb`): `errors`/`warnings` hoisted above context creation so early failures attach; `PAGEERRORS`/`WARNINGS` always print in `finally` (aborts no longer hide the engine evidence behind the wait timeout); the `core-loop` stall catch logs `main=<before>-><after>` page-clock plus `inspector-live` to separate relay/display stalls from a stuck transport. `node --check` clean.
- Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/` on a temp port):
- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 357 files / 2342 passed (stderr lines are expected test log noise, exit code 0; the excluded suite needs `go run` server, pre-existing environmental — full count is 358/2349).
- `npm run test:quality-tools`: 11 passed; `npm run i18n:validate`, `npm run quality:architecture`, `npm run multiplayer:protocol:check`: all exit 0.
- `npm run build`: passed in ~17 s (PWA precache 177 entries, 19689.56 KiB).
- `npm run smoke:libzci-profile` (single run): PASS boot / inspector / live / add-to-library / library-browse / library-remove / details / groups / queue-ingest / queue-ingest-more / panel-queue-lists-core / panel-queue-activate / queue-play (`current → #2`), then FAIL `battery@PASS queue-play (current → #2)`: `page.waitForFunction: Timeout 60000ms` at the workspace `panel-queue-marks-current` marker wait (inspector current advances to #2, the workspace `li.playing` marker never follows within 60 s). The new diagnostics surfaced `PAGEERRORS ["main pageerror: memory access out of bounds", "main console: libzci profile binding failed. Error: Owner unavailable ..." x2]` — the known Rust `WebEngine::snapshot` OOB still traps on main, then the owner binding drops. No `core-loop-stall` line: the failure lands before `core-loop`, consistent with the marker wait.
- Deliberate limits: one step further than the 11/11 big session (which failed *at* `queue-play`): `queue-play` now passes and the block moves to the next marker wait with the same OOB signature. The OOB still needs the authorized Rust/WASM rebuild + headless repro (audio-render-path suspects per `672d7ec0`); persistence cutover, core DSP ownership, gapless/loadouts bundles, shell default flip, and Rust-gated commands stay open. No A2-close claim: the [gate](validation.md#mvp-svelte-adoption-gate) still wants green Helium plus those subphases.

## 2026-11-11: A2 big build/test/Helium session after the 233rd–242nd slices (verification + battery fix, Helium blocked on Rust snapshot OOB)

Status: **check/full-matrix/quality/build green; Helium partially passes with one battery choreography fix, then blocks on a Rust WebEngine snapshot OOB (no product JS change)**. No persistence-default, Rust, or generated-WASM change (scripts + log only). Closes the build gap left by the ten tests-only slices since the 232nd catalog-snapshot feed (233rd shell chrome, 234th picker folder roots, 235th core lyrics, 236th core artwork, 237th core thumbnail covers, 238th queue facts, 239th shared join, 240th scan pill, 241st scan cancel, 242nd file-loadout fallback).

- Battery (`scripts/smoke-libzci-profile.mjs`): main comes to front before the workspace `dblclick` so background throttling cannot stall the actionability check (same guard the removal stop already uses), then the inspector returns to front for the console Play pair. `node --check` clean on the edited battery. With this fix `panel-queue-activate` passes consistently (2/2 runs after the fix vs 2 consecutive `dblclick: Timeout 15000ms` failures before it: element resolved but `waiting for elem` while backgrounded).
- Evidence on Windows x64 (Helium, muted, fresh temp profiles, production `dist/` on temp ports):
- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 360 files / 2352 passed (only exclusion is the pre-existing environmental `multiplayer-server-integration` suite needing `go run ./izci-server`; stderr lines are expected test log noise, exit code 0).
- `npm run test:quality-tools`: 11 passed (boundary gate holds). `npm run i18n:validate`, `npm run quality:architecture`, `npm run multiplayer:protocol:check`: all exit 0.
- `npm run build`: passed in ~12 s (PWA precache 178 entries, 19696.98 KiB).
- `npm run smoke:libzci-profile` (6 runs across ports 5246-5251, identical build): boot/inspector/live/add-to-library/library-browse/library-remove/details/groups/queue-ingest/queue-ingest-more/panel-queue-lists-core all pass; `panel-queue-activate` passes with the front fix above; the next step (`queue-play`: Play #1 then #2, wait for current `#2`) times out after 60 s (2/2 full runs after the fix; a minimal probe without the library browse/remove/details/groups steps passes the same wait within 30 s).
- Blocker (Rust, needs an authorized Rust/WASM rebuild — not attempted in this browser-scope session): the main page throws `RuntimeError: memory access out of bounds` from `libzci::session::Session::snapshot` via `Engine::snapshot` → `WebEngine::snapshot` → `webengine_snapshot` in `playback.worker` (stack captured headless, 2–3 occurrences per failing run, always after the workspace dblclick starts transport; zero errors before ingest/dblclick). The second Play click then takes ~12.6 s to dispatch and current never leaves `#1`, so the 60 s `queue-play` wait times out. An `add-to-library` 60 s timeout also flakes intermittently (2/5 runs, passes on retry with no code change — cold-WASM/startup timing, unrelated to the OOB).
- Deliberate limits: battery-only fix; no Svelte/Rust/WASM behavior change. Full-matrix proof for the 233rd–242nd slices is green; headless proof for scan cancel/pill, file-loadout fallback, queue facts, covers/artwork/lyrics, picker folder roots, shell chrome, and the catalog snapshot feed awaits the Rust snapshot fix plus a green `SMOKE PASS`. Up-next panel, details rendition/bookmarks/image-viewer content, persistence/file-access cutover, music DSP, gapless/loadouts bundles, and the shell default flip remain open.

## 2026-11-11: A2 two-hundred-forty-second slice — file loadouts follow core rows (tests-only, big slice)

Status: **implemented; check + focused matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (one matcher fallback plus unit coverage; matching semantics otherwise untouched). File-scoped loadouts key on `path:size:mtime`, but core rows carry `0/0` instead of versions — so every per-file loadout silently stopped applying behind the flag, with no fallback until the wire publishes source versions.

- `loadouts.ts` `matchesLoadoutFileKey`: exact versioned keys still win; otherwise an unknown `0/0` version on either side (core row or flag-on capture) matches on the normalized path alone, splitting stored keys from the right so drive letters and colon-bearing names survive. Versioned-vs-versioned precision is unchanged, empty paths never match.
- 5 new `loadouts.test.ts` tests (exact strictness, core-row fallback, core-captured fallback, drive-letter/colon parsing, empty-path rejection).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- src/lib/services/loadouts.test.ts`: 1 file / 22 passed (incl. the 5 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).

Deliberate limits: folder-scoped loadouts for picker-added core rows still miss (bare filenames carry no folder context — needs materialized paths or wire identity); tag/type loadouts already worked and are untouched; full versioned identity across realms wants `source_revision` on the wire (a later slice); headless proof (file loadout applies to the same track flag-on) awaits a build/Helium round.

## 2026-11-11: A2 two-hundred-forty-first slice — main-realm scan cancel (tests-only, big slice)

Status: **implemented; check + focused matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (import-controller callback plus shell token lifecycle plus panel cancel wiring; legacy default feed untouched). Since the 234th slice, picker-triggered scans run worker-side with main-realm progress (240th) but only the inspector could stop one. The picker now reports its scan token, the shell holds it while the live observation still shows that same root scanning, and the library header pill offers Cancel through the panel handlers.

- `import-controller.ts` accepts `onScanStarted` and reports `{ root, token }` after a successful `beginFlaggedScan` (silent on null-root, failure, legacy, and flag-off paths); `main-window-runtime.ts` wires it to `workspaceShell.noteScanToken`.
- `workspace-shell.ts` owns the token (`noteScanToken` validates and ignores read-only realms, `cancelScan` posts the token and clears it optimistically with warn-and-stay failure, staleness cleared when the observation leaves that root scanning, on binding loss, and after cancel); `libraryPanelProps.scanCancellable` gates the header button.
- `TrackListPanel`/`LibraryPanelHeader`/`WorkspaceTabContent` forward a new optional `cancelScan` panel action; `en.json` + `tr.json` gain `library.scan.cancel`.
- 6 new tests (callback report + silence, token lifecycle incl. root-mismatch/idle/detach/readOnly, cancel posts + clears, no-op without token/binding, handler routing).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- import-controller.test.ts workspace-shell.test.ts main-window-handlers.test.ts search.test.ts`: 4 files / 73 passed (incl. the 6 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds). `npm run i18n:validate`: clean.

Deliberate limits: inspector-initiated scans stay inspector-cancellable (no token crosses realms); a scan that finishes between note and click cancels nothing (worker rejects, warned); failure visibility for the cancel itself is warn-only; mobile has no pill; headless proof (start a folder scan from the picker, watch progress, cancel it from the library) awaits a build/Helium round.

## 2026-11-11: A2 two-hundred-fortieth slice — scan progress surfaces in the library panel (tests-only, small slice)

Status: **implemented; check + focused matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (one shell field plus label helper and header render; legacy default feed untouched). Since the 234th slice, picker folder imports trigger worker scans with zero main-realm visibility — files only trickle in via the catalog driver. The shell now carries the live scan observation on the library panel props and the header renders a status pill while a scan runs or has failed.

- `workspace-shell.ts` captures `observation.scan` alongside the feeds, clears it on binding loss, and exposes it as `libraryPanelProps.scanState` (`null` for read-only realms); new `getScanStatusLabel` in `track-list-panel/summaries.ts` maps scanning/failed to localized labels (idle/null stay hidden, mirroring the inspector label); `TrackListPanel` resolves and forwards it, `LibraryPanelHeader` renders a `role="status"` pill with matching row styling; `en.json` + `tr.json` gain the four `library.scan` keys.
- 5 new tests (2 shell plumbing: live/idle/detach/read-only; 3 label: hidden/scanning/failed incl. detail).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- workspace-shell.test.ts search.test.ts`: 2 files / 44 passed (incl. the 5 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds). `npm run i18n:validate`: clean.

Deliberate limits: pill is desktop-library only (mobile lists don't render the shared header); the render itself awaits headless proof with a build/Helium round; per-file counts in the label stay worker-detail-driven; cancel/rescan stay inspector-side until the drop/Options folder routing follows.

## 2026-11-11: A2 two-hundred-thirty-ninth slice — shared occurrence→media join plus full-matrix consolidation (tests-only verification)

Status: **implemented; full matrix passed, no behavior change (tests-only round)**. No persistence-default, Rust, or generated-WASM change. The 235th–237th content slices each grew their own copy of the occurrence→media join; this slice folds them into one tested choke point and consolidates the six-slice run (233rd–238th) with a full unit-matrix run instead of another behavior slice.

- New `resolveCoreMediaIdForTrackId` in `catalog-source.ts` (direct media parse, else occurrence join through the live rows; null for legacy/unmapped) with unit coverage; `lyrics.ts`, `stream-artwork.ts`, and `artwork-cache.ts` route through it (net −27 lines, identical behavior — all three focused suites stay green unchanged).
- Full matrix: 360 files / 2,336 passed; the only exclusion is the pre-existing environmental `multiplayer-server-integration` suite needing `go run ./izci-server`.

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 360 files / 2,336 passed (stderr lines are expected test log noise; exit code 0).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: seam coverage intact, no new cycles, no legacy-store imports).

Deliberate limits: no behavior change; the per-call-site doc comments stay (join contract now stated once on the shared helper); build/headless proof for the consolidated slices still awaits an authorized build/Helium round; the Rust-gated gaps (membership, play-count reset, subsongs, wire publication, persistence flip, DSP, gapless/loadouts, default flip) remain open.

## 2026-11-11: A2 two-hundred-thirty-eighth slice — queue rows carry catalog facts (tests-only, big slice)

Status: **implemented; check + focused matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (one feed join plus unit coverage; legacy default feed untouched). Behind the flag the queue table showed titles and durations while artist/album/rating/plays columns sat empty — the feed joined only durations even though the catalog publishes the rest. `toQueuePanelItems` now joins artist/album/rating/play-count/last-played by source key with the library feed's validity guards, so queue, up-next, and playing-track metadata all read the same joined facts.

- `queue-panel-feed.ts`: facts map beside the duration map; occurrence titles stay authoritative (only missing facts are added).
- 2 new `queue-panel-feed.test.ts` tests (full facts join incl. rating, missing-source fallback, invalid-value guards).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- queue-panel-feed.test.ts workspace-shell.test.ts upnext-panel-feed.test.ts catalog-source.test.ts`: 4 files / 53 passed (incl. the 2 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: seam test coverage intact, no legacy-store imports).

Deliberate limits: sizes/bitrates/genre stay empty (need wire publication — Rust side); queue favorite hearts stay join-driven per occurrence (the panel action path from the 227th slice); headless proof (queue columns populate for core rows with no inspector involved) awaits a build/Helium round.

## 2026-11-11: A2 two-hundred-thirty-seventh slice — core covers reach the thumbnail cache (tests-only, big slice)

Status: **implemented; check + focused matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (one thumbnail source branch plus unit coverage; legacy file path untouched). The last leg of the details-content trilogy after lyrics (235th) and full artwork (236th): every tile, album group, and multiplayer share renders through `getCachedArtworkThumbnail`, which read embedded files and showed placeholders for core rows.

- `artwork-cache.ts`: the source-acquisition step branches to `loadCoreArtworkSource` for flag-driven rows (media resolution shared with the artwork slice, cover bytes mapped through the new exported `coreArtworkToBlob`, misses recorded through the normal negative-cache path instead of the throwing file path) and reuses the proven fingerprint/asset-hash/WebP-render/IDB flow unchanged for everything else.
- 7 new `artwork-cache.test.ts` tests (media resolution incl. occurrence join, byte mapping, cache-layer routing for media and occurrence rows, miss without file touches, unmapped and flag-off skips).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- src/lib/services/artwork-cache.test.ts`: 1 file / 10 passed (incl. the 7 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: legacy service importing seams stays acyclic, no legacy-store imports in seams).

Deliberate limits: core rows keep the legacy flac/opus-only gate; covers cache under the stable track fingerprint, so a cover changed without a fingerprint change stays stale until the extraction version bumps (precise invalidation wants the unpublished `source_revision` on the wire — a later slice); render still needs a bitmap-capable realm, so unit runs pin routing/mapping and headless proof (tiles render for core rows with no inspector involved) awaits a build/Helium round.

## 2026-11-11: A2 two-hundred-thirty-sixth slice — core artwork reaches the artwork surfaces (tests-only, big slice)

Status: **implemented; check + focused matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (one `loadTrackArtwork` branch plus unit coverage; legacy file path untouched). The duet to the 235th lyrics slice: behind the flag every artwork surface (details art, player-bar art, backdrops, Media Session) read embedded files and showed nothing for core rows. The single choke point now serves core rows first.

- `stream-artwork.ts` `tryLoadCoreTrackArtwork`: library rows resolve their media id directly, queue rows join occurrence -> source key -> catalog media through the live observation; the flagged `queryArtwork` document maps to `LoadedStreamArtwork` (bytes to Blob URL, mime carried, dimensions unknown so `sizes` stays empty). Flag-driven rows never reach the throwing embedded-file path (a missing cover is null, not an error); legacy ids, flag-off, non-stream rows, unmapped occurrences, and empty payloads all keep the exact legacy path.
- 6 new `stream-artwork.test.ts` tests (media cover mapping, occurrence join, missing cover, empty payload, flag-off skip, non-stream legacy).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- src/lib/services/stream-artwork.test.ts`: 1 file / 16 passed (incl. the 6 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: legacy service importing seams stays acyclic, no legacy-store imports in seams).

Deliberate limits: no cover cache (matches the uncached legacy loader; callers already load once per track); dimensions unpublished so tile `sizes` stays empty; renditions/bookmarks/image navigation stay legacy-bound for their own slices; headless proof (artwork renders for core rows with no inspector involved) awaits a build/Helium round.

## 2026-11-11: A2 two-hundred-thirty-fifth slice — core lyrics reach the Lyrics tab (tests-only, big slice)

Status: **implemented; check + focused matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (one `loadTrackLyrics` branch plus unit coverage; legacy file path untouched). Behind the flag every Lyrics consumer (tab, availability automation, Now Playing theater) read legacy files and reported unavailable for core rows even when core owns the lyrics. The single choke point now serves core rows first.

- `lyrics.ts` `tryLoadCoreTrackLyrics`: library rows resolve their media id directly, queue rows join occurrence -> source key -> catalog media through the live observation; the flagged `queryLyrics` document maps to `LoadedLyrics` (core cue times to seconds, renderability gated by the shared helpers, `embedded-metadata` source). Legacy ids, missing bindings, unmapped occurrences, empty/unrenderable documents, and mid-flight binding loss all fall through to the exact legacy file path. Results ride the existing per-track cache, so all three consumers converge without extra queries.
- 6 new `lyrics.test.ts` tests (media mapping + cache, occurrence join, unmapped fallback, empty doc, unrenderable doc, flag-off skip).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- src/lib/services/lyrics.test.ts`: 1 file / 14 passed (incl. the 6 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: legacy service importing seams stays acyclic, no legacy-store imports in seams).

Deliberate limits: core cue offsets stay caller-side (matching the legacy parser, which also ignores LRC offsets); module rows stay lyrics-less on both paths; artwork/renditions/bookmarks stay legacy-bound (viewer plumbing needs its own slice plus Helium proof); panel drop folders and the Options folders UI stay legacy-bound per the 234th slice; headless proof (lyrics render for core rows with no inspector involved) awaits a build/Helium round.

## 2026-11-11: A2 two-hundred-thirty-fourth slice — picker folder imports create core roots (tests-only, big slice)

Status: **implemented; check + focused matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (one import-controller branch plus unit coverage; legacy default feed untouched). This slice cuts over the first main-realm folder intake: behind the flag, library-target folder picks stage the picked handle worker-side and start its managed scan instead of the legacy remember+read path, so enumeration, probing, and reconciliation run worker-side with stable ids and per-root attribution.

- `import-controller.ts` `openFolder`: when the target is `library` and a flagged binding is live, `addFlaggedRoot(handle)` then `beginFlaggedScan(outcome.root)` (warn-and-stay on post failure or a null-root outcome, mirroring the established core-action pattern); everything else keeps the exact legacy path — including queue-target folders, which stay one-shot reads since scans ingest into the library.
- 5 new `import-controller.test.ts` tests (root+scan routing with legacy skips, null-root no-scan, failure stays handled, queue-target legacy, flag-off legacy).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- src/lib/services/import-controller.test.ts`: 1 file / 10 passed (incl. the 5 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: no new seam, no legacy-store imports).

Deliberate limits: panel drag-drop folders and the Options folders UI stay legacy-bound (drops pair handles with separately-dispatched file batches, which need directory-aware routing before they can move); no scan progress UI in the main realm (the flagged scan observation already exists; surfaces follow); launch-rescan follows the persistence flip; queue-target folders stay manual one-shots; headless proof (pick a folder, root scans and reconciles into the core library) awaits a build/Helium round.

## 2026-11-11: A2 two-hundred-thirty-third slice — shell chrome follows the effective feed (tests-only, big slice)

Status: **implemented; check + focused matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (one pure presentation resolver plus App/runtime wiring; legacy default feed untouched). This slice closes the most visible flag-mode staleness left after the panel cutover: panels showed core rows while Now Playing, lyrics, artwork/details, video theater, chat now-playing, player-bar has-items/favorite, and Oda activation still resolved against the legacy mirrors.

- New `resolveEffectiveLivePlayingTrack` in `main-window-presentation.ts` (selected snapshot wins on id match, then shell queue, then shell library, else the transport track; null without a playing track); 3 new resolver tests.
- `App.svelte` derives `effectiveQueueItems` / `effectiveLibraryItems` / `effectiveFavoriteItems` from the shell panel props (core behind the flag, legacy-identical otherwise) and resolves `livePlayingTrack`, the chat now-playing link, `hasCollectionItems`, the player-bar favorite fallback, and both Oda activators against them. Play counts stay legacy-bound until a core play-count command exists (documented inline).
- `main-window-runtime.ts` artwork snapshot resolves against the shell panel props instead of the legacy stores, so displayed/details artwork read fresh catalog-joined metadata flag-on.

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- src/lib/services/main-window-presentation.test.ts`: 1 file / 17 passed (incl. the 3 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: no new seam, no legacy-store imports).

Deliberate limits: shell `sync` inputs and host-state publishing stay legacy-fed (shell merges core internally; host catalog remains legacy until the multiplayer cutover); legacy `upNext` prune stays legacy-bound (core up-next is separate); restoration/video-pending lookups stay legacy-bound (transport-adjacent, needs its own slice); toolbar shuffle/repeat keep flowing through the legacy-to-core settings sync bridge; core-to-legacy settings stays forward-only per the 195th-slice race; headless proof (Now Playing/lyrics/artwork/chat/Oda follow core rows with no inspector involved) awaits a build/Helium round.

## 2026-11-11: A2 two-hundred-thirty-second slice — main window feeds its own catalog snapshot (tests-only, big slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (shell feed driver plus unit coverage; legacy default feed untouched). Audit finding: nothing in the main realm ever issued a catalog query — only the inspector queries from its own realm — so behind the flag the main library/favorites panels, now-playing facts, playing highlight, and catalog-joined appends were all starved (the unit suites inject snapshots directly, which hid it). The shell now keeps its own snapshot fed.

- `workspace-shell.ts` edge-triggered refresh: when the live queue `catalogRevision` moves past the loaded catalog page (or nothing is loaded yet), it issues one bounded `library` page (`sort title`, `limit 500`, the max page); the owner client pushes the result into the shared facade, so every catalog-dependent feed reconciles from observation. At most one query per revision plus one settle re-check for mid-flight mutations; failures warn and retry on the next revision; read-only (multiplayer client) realms never query; binding loss resets the tracker.
- 6 new shell tests (bounded query shape, no steady-state refire, refire on revision move, feed convergence when the page lands, no-query without snapshot/binding, read-only gating, failure warn + retry).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- workspace-shell workspace-shell-library workspace-shell-favorites workspace-collections catalog-source catalog-media-wait main-window-handlers main-window-presentation`: 8 files / 111 passed (incl. the 6 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: no new seam, no legacy-store imports).

Deliberate limits: single 500-row first page only (larger libraries page later; search/sort/group stay client-side over the loaded page); ephemeral queue sources still have no catalog rows (facts stay null); toolbar shuffle/repeat keep flowing through the legacy-to-core settings sync bridge; core-to-legacy settings stays forward-only per the 195th-slice race; headless proof (main library/favorites populate and follow mutations with no inspector involved) awaits a build/Helium round.

## 2026-11-11: A2 two-hundred-thirty-first slice — file-association launches play through core (tests-only, big slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (one small shared seam plus transport/mutator wiring; legacy default feed untouched). Behind the flag, OS/PWA file-association launches went to the legacy queue — invisible in the core panels with split-brain transport follow-ups — the same gap round 228 closed for picker adds.

- New `catalog-media-wait.ts` (`waitForCatalogMedia`: bounded observation wait for a catalog snapshot containing added media ids; immediate-hit, subscription-hit, timeout, and no-binding paths) extracted from the picker flow, which now reuses it; 4 new seam tests.
- `playback-commands.ts` `importLaunchedFiles` routes through `importLaunchedFilesCore` while flagged: worker probe+add, `replace` clears the live core queue first (clear before append, proven by call order), new entries appended as occurrences once the snapshot lands, first appended occurrence started with the video theater pre-arm preserved for visual launches; images-only launches still open the viewer; probe failures report through the transport error channel and stay.
- 4 new launch-import tests (add+play with source assertion, replace-clears-first ordering, image-only viewer routing, failure visibility) plus test-harness tightening (typed owner-channel doubles); the legacy launch suite passes unchanged, covering the unflagged path.

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- playback-commands playback-commands-core catalog-media-wait workspace-collections workspace-shell`: 5 files / 84 passed (incl. the 8 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: new seam tested, no legacy-store imports).

Deliberate limits: launch-picked files land in the library too (manual-add side effect, same as picker adds); launched tracks do not take core selection (playing marker only, consistent with queue activation); ephemeral re-picks duplicate; toolbar shuffle/repeat keep flowing through the legacy-to-core settings sync bridge; core-to-legacy settings stays forward-only per the 195th-slice race; headless proof (launch files, land in core panels/queue) awaits a build/Helium round.

## 2026-11-11: A2 two-hundred-thirtieth slice — full-matrix consolidation after five speedrun slices (tests-only verification)

Status: **implemented; full matrix passed, no behavior change (tests-only round)**. No persistence-default, Rust, or generated-WASM change; no Svelte behavior change. This slice consolidates the five preceding speedrun slices (225th up-next panel, 226th effective selected items, 227th now-playing favorite/rate, 228th picker file adds, 229th favorites-view playing row) with a full unit-matrix run plus the static gates instead of another behavior slice.

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 359 files / 2,293 passed; the only exclusion is the pre-existing environmental suite needing `go run ./cmd/izci-server` (unrelated, fails without the Go server).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- `npm run quality:architecture`: exit 0. `npm run i18n:validate`: exit 0.
- The stderr lines in the run are expected test log noise; exit code 0.

Deliberate limits: no behavior change; build/headless proof for the five slices still awaits an authorized build/Helium round; up-next selection stays panel-local; toolbar shuffle/repeat keep flowing through the legacy-to-core settings sync bridge; core-to-legacy settings stays forward-only per the 195th-slice race; the Rust-gated gaps from the 229th slice (membership command, play-count reset, subsong occurrences, wire publication, materialization, persistence flip, DSP, gapless/loadouts, default flip) remain open.

## 2026-11-11: A2 two-hundred-twenty-ninth slice — favorites-view playing row follows the core occurrence (tests-only, small slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (one join field plus shell presentation wiring; legacy default feed untouched). Behind the flag the favorites view never marked the now-playing row: `favoritePlayingId` resolved through an identity join against the empty legacy favorites, and cross-realm identities cannot match anyway (materialized tracks are file-identity, panel rows are path-identity).

- `playingFactsForOccurrence` now also returns the joined catalog `media` id (2 join expectations updated); `workspace-shell.ts` owns `playingCoreFavoriteItemId` (`libzci-media-<media>` when the playing occurrence maps to a favorited catalog row, else null) and the library props prefer it over the legacy `favoritePlayingId` input — flag-off identical, since the shell props mirror the legacy stores there and the resolver gates on a live non-read-only binding.
- 4 new shell tests (favorited maps to the panel id and wins over the legacy input; unfavorited/unmapped/legacy/read-only fall back; live favorite flips and binding loss flow through).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- catalog-source workspace-shell workspace-shell-library workspace-shell-favorites workspace-collections`: 5 files / 74 passed (incl. the 4 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: extended join tested, no legacy-store imports in seams).

Deliberate limits: small slice by design — the panel action surface is now fully core-routed for everything the core protocol supports. What remains needs Rust or browser proof, not Svelte: queue `toggle-library` needs a library-membership command (re-`add` would corrupt `source_revision` and lossy-rewrite metadata), `reset-play-count` has no core command, `separate-subsongs` has no subsong occurrences, sizes/bitrates/genre need wire publication, file content for core rows needs materialization, plus persistence flip, core DSP, gapless/loadouts, and the shell default flip. Headless proof (playing row highlights in favorites) awaits a build/Helium round.

## 2026-11-11: A2 two-hundred-twenty-eighth slice — picker file adds reach core (tests-only, big slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (shared-mutator routing plus new unit coverage; legacy default feed untouched). Behind the flag, picker/drag-drop file adds went to the legacy stores, so the core panels never showed them: `handleAddFiles` now routes genuine `File` batches through the `add_files` owner channel (the proven inspector flow) and mirrors the legacy select-or-focus afterwards.

- Queue target: non-image files are catalog-added, then appended as occurrences once the live snapshot carries the new media (bounded 5 s snapshot wait; late snapshots just focus, with the files already in the library); the first appended occurrence is selected when nothing is selected, like legacy. Queue-target images still open the viewer and never queue.
- Library target: all files (images included, like legacy) are catalog-added; the first added entry is selected when nothing is selected.
- Picked files become library members either way (manual-add semantics, like the inspector flow); folder drops keep the legacy managed-folder path until the roots cutover; batch probe failures warn and stay handled.
- 5 new routing tests (library select/focus, queue append+select, image viewer routing, legacy fallback without a binding) plus test-harness tightening (typed owner-channel doubles, URL stub).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- catalog-source workspace-collections workspace-shell workspace-shell-library workspace-shell-favorites main-window-handlers`: 6 files / 83 passed (incl. the 5 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: no new seam, no legacy-store imports).

Deliberate limits: queue-target picks land in the library too (manual-add side effect); ephemeral re-picks duplicate (no handles at this choke point — capabilities stay a later slice); unknown-file batch failures reject the whole batch (worker conservatism, warned); up-next selection stays panel-local; toolbar shuffle/repeat keep flowing through the legacy-to-core settings sync bridge; core-to-legacy settings stays forward-only per the 195th-slice race; headless proof (pick files, land in core panels/queue) awaits a build/Helium round.

## 2026-11-11: A2 two-hundred-twenty-seventh slice — now-playing favorite/rate follow the core occurrence (tests-only, big slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (one pure catalog join plus shared-mutator and shell/App wiring; legacy default feed untouched). This slice closes the now-playing wrong-realm write behind the flag: for a core-driven playing track the player-bar heart checked the empty legacy favorites (always empty) and toggling wrote a duplicate legacy favorite, leaving the core facts untouched.

- New `playingFactsForOccurrence(queueRows, catalogRows, occurrence)` in `catalog-source.ts` (occurrence -> source key -> catalog media join; null unless exactly one catalog row maps); 2 new join tests.
- `workspace-collections.ts` `toggleFavoriteTracks`/`rateTracks` partition core-occurrence tracks out first: the core subset favorites per the live catalog state (all-favorited clears, otherwise favorites, mirroring the queue panel dispatcher) and rates per joined media; the remainder keeps the exact legacy identity behavior, and mixed selections split across both realms instead of no-oping or dual-writing; 5 new routing tests.
- `workspace-shell.ts` owns `playingCoreFacts` (`{ favorite, rating } | null`, resolved from retained raw snapshot rows against the `playingTrackId` input; null when the flag is off, read-only, legacy/unmapped playing tracks, or after binding loss); `App.svelte` prefers it for the player-bar `favorite`/`rating` with the legacy join as fallback; 4 new shell tests.

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- catalog-source workspace-collections workspace-shell workspace-shell-library workspace-shell-favorites`: 5 files / 65 passed (incl. the 11 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: new join tested, no legacy-store imports in seams).

Deliberate limits: the `favoritePlayingId` identity join stays legacy (play-state highlight, unchanged); rating display for unmapped playing tracks stays legacy; up-next selection stays panel-local; toolbar shuffle/repeat keep flowing through the legacy-to-core settings sync bridge; core-to-legacy settings stays forward-only per the 195th-slice race; headless proof (heart follows core, toggle/rate land in core) awaits a build/Helium round.

## 2026-11-11: A2 two-hundred-twenty-sixth slice — selected items and details targets follow the effective feed (tests-only, big slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (one pure presentation resolver plus `App.svelte` derivations; legacy default feed untouched). This slice closes the most visible selection-presentation breakage after the panel cutover: clicking a core queue/library/favorites row updated panel selection, but Track Details, details artwork, the mobile details view, and go-to-library targets kept resolving the selected item against the empty legacy stores, so they showed stale content behind the flag.

- New `resolveEffectiveSelectedItem(items, selectedIds, isCoreId, fallback)` in `main-window-presentation.ts` (pure, beside the client resolvers): a fully core-driven selection resolves the first id against the shell-served panel props; mixed/legacy/empty selections keep the legacy fallback untouched (flag-off identical by construction — the shell props mirror the legacy stores there); a fully core-driven selection with no matching row resolves to null instead of leaking a stale legacy item; 3 new tests.
- `App.svelte` resolves `selectedTrackItem`/`selectedLibraryItem`/`selectedFavoriteItem` through it (occurrence predicate for queue, media predicate for library/favorites; multiplayer client branches untouched), so details/artwork/mobile/mini-player selection all follow core rows.
- `detailsLibraryTargets` resolves against the shell library props items (core catalog behind the flag, the same reference otherwise).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- main-window-presentation workspace-shell workspace-shell-library workspace-shell-favorites main-window-handlers artwork-presentation main-window-selection`: 7 files / 81 passed (incl. the 3 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: no new libzci seam, no legacy-store imports).

Deliberate limits: playing-track paths untouched (transport-owned, already core-driven); the `favoritePlayingId` identity join stays legacy (play-state, not selection); up-next selection stays panel-local; toolbar shuffle/repeat keep flowing through the legacy-to-core settings sync bridge; core-to-legacy settings stays forward-only per the 195th-slice race; headless proof (details follows core selection) awaits a build/Helium round.

## 2026-11-11: A2 two-hundred-twenty-fifth slice — Up Next panel shows the core queued order and acts through core (tests-only, big slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams + two new libzci seams + panel/handler/shell wiring; legacy default feed untouched). This slice closes the most visible flag-mode breakage left after the panel read/action cutover: Up Next was always empty behind the flag (legacy up-next store resolved against legacy queue ids), and its remove/clear/activate touched only legacy state.

- New `upnext-panel-feed.ts` (`toUpNextPanelItems`): maps the live core `upNext` occurrence order to display items through the queue panel mapping (stable occurrence ids, durations joined from the catalog), dropping queued ids with no live row; 2 feed tests.
- New `upnext-panel-actions.ts`: `tryCoreUpNextContextAction` (single `remove-from-up-next` via clear + re-add of the surviving live order — core has no single-remove), `tryCoreUpNextClear` (`clear_up_next`), `tryCoreUpNextActivate` (drop from the queued list when present, then play); other up-next row actions (favorite/rate/copy) route via the existing queue dispatcher tried next by the handler; 4 action tests.
- `workspace-shell.ts` owns `upNextItems` (null when the flag is off/readOnly/unpublished, else the core order); `App.svelte` prefers it over the legacy resolution.
- `UpNextPanel.svelte` dispatches `clear` instead of touching the legacy store (presentation only); `WorkspaceTabContent` forwards it; `main-window-handlers.ts` tries core activate/context/clear first, then the queue dispatcher, then legacy.
- 4 new handler routing tests (core-first remove, queue-dispatcher fall-through, core-first clear + legacy fallback, core activate without legacy touch).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- upnext-panel-feed upnext-panel-actions main-window-handlers workspace-shell workspace-shell-library workspace-shell-favorites`: 6 files / 59 passed (incl. the 10 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: new seams tested, no legacy-store imports).

Deliberate limits: up-next selection stays panel-local (no core selection wiring); presentational actions (details/lyrics/navigation) stay legacy-bound for core rows; images never queue; queue `toggle-library`/`separate-subsongs` stay legacy-bound; toolbar shuffle/repeat stay legacy-forwarded; core-to-legacy settings stays forward-only per the 195th-slice race; headless proof (panel shows core order, remove/clear/activate) awaits a build/Helium round.

## 2026-11-11: A2 smoke-battery timing fix — pause before shuffle, full green re-run (scripts only)

Status: **implemented; full matrix + SMOKE PASS (no product change)**. No persistence-default, Rust, generated-WASM, or Svelte change (scripts + log only). Fixes the deterministic `transport-pause` failure from the big session above: the 2 s post-shuffle wait crossed Ended on the 2.5 s `lyrics` fixtures, flipping Pause back to Play before the click.

- Battery (`scripts/smoke-libzci-profile.mjs`): `transport-pause` now runs immediately after `core-advance-playing` (while the track is provably playing), the workspace `Randomize` shuffle runs while paused (order-only, executor silent — time frozen, no Ended race), and a new `transport-resume` step replays and re-proves Pause before the checkpoint/restart/seek sequence continues on playing transport as before.
- Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/` on temp port, no rebuild): `npm run smoke:libzci-profile` SMOKE PASS first try — all sections green including `transport-pause`, `panel-queue-shuffle`, `transport-resume`, `queue-checkpoint`, `queue-restart`, `queue-seek-forward`, queue order proofs, settings, `transport-loop`, Hively repeat, failure policy/banner, `prep-stability`, `panel-queue-remove`, `oda-boot`, and `console` zero page/console errors. `npm run check` 0/0, `npm test -- --exclude multiplayer-server-integration` 357 files / 2,260 passed, `test:quality-tools` 11 passed. `node --check` clean on the edited battery.

Deliberate limits: battery-only fix; the 2.5 s-fixture Ended race note from the 193rd slice still applies to any future playing-while-waiting choreography; up-next panel, details/lyrics content, persistence/file-access cutover, music DSP, gapless/loadouts, and the shell default flip remain open.

## 2026-11-11: A2 big build/test/Helium session after the 219th–224th speedrun (verification only, no behavior change)

Status: **implemented; check/full-matrix/quality/build passed, Helium partially passed with one deterministic battery timing failure (no code change)**. No persistence-default, Rust, or generated-WASM change; no Svelte behavior change (verification round only — scratch probes deleted after the run). This session closes the build/Helium gap left by the six tests-only slices since the 218th full-matrix consolidation (219th effective-feed menus, 220th core-routed mutators + Oda, 221st keyboard Delete/Enter, 222nd consolidation, 223rd navigation/details entry points, 224th chat sharing).

Evidence on Windows x64 (Helium, muted, fresh temp profiles, production `dist/` on temp ports):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 357 files / 2,260 passed (only exclusion is the pre-existing environmental `multiplayer-server-integration` suite needing `go run ./cmd/izci-server`; stderr lines are expected test log noise, exit code 0).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- `npm run quality:architecture`: exit 0. `npm run i18n:validate`: exit 0.
- `npm run build`: passed in ~11 s (PWA precache 178 entries, 19,684.78 KiB; count differs from the 182-entry reports in older slices — chunking only, no src change).
- `npm run smoke:libzci-profile` (2 consecutive runs, identical result): 21 sections PASS through `panel-queue-shuffle` (boot, inspector, live, add-to-library, library-browse, library-remove, details, groups, queue-ingest, queue-ingest-more, panel-queue-lists-core, panel-queue-activate, queue-play, panel-queue-marks-current, core-loop, queue-remove-stop, transport-quiet, queue-replay, core-advance, core-advance-playing, panel-queue-shuffle with preserved set+current), then deterministic FAIL at the next step: `transport-pause` — `Pause playback` button missing after the 2 s post-shuffle wait (15 s locator timeout). Fixtures are 2.5 s (`lyrics.mp3`/`lyrics.ogg` duration 2.500136 s via ffprobe): after `core-advance-playing` Live 0s → 1.2s only ~1.3 s remain, so the 2 s shuffle wait crosses Ended, transport stops, and Pause becomes Play. Same Ended-vs-short-fixture race the 193rd slice deferred Previous/Next proof for — not a regression from the 219th–224th slices (Svelte seams only, no transport/timing change). Full battery needs longer-fixture choreography or a pause-before-shuffle guard before it can go green again.
- Offline probe (scratch script, deleted after the run): online boot PASS, manifest `200` + `name: izci` + `display: standalone` + 2 icons PASS, service-worker controlled `true`, offline reload renders `izci` + `Add files` PASS with zero page/console errors up to the reload. Worker liveness already proven by the 21 passing smoke sections above.

Deliberate limits: no behavior change; smoke battery stays red at `transport-pause` until the fixture-choreography fix; up-next panel, details/lyrics content, persistence/file-access cutover, music DSP, gapless/loadouts, and the shell default flip remain open.

## 2026-11-11: A2 two-hundred-twenty-fourth slice — chat sharing resolves against the effective feed (tests-only, small slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change; no new tests (flag-off resolves the identical fallback refs; the helper it feeds is pinned elsewhere). Multiplayer hosts behind the flag silently dropped core rows from Send-to-chat (legacy lookup miss); the lookup now reads the shell-served panel props like Delete/Enter already do.

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- main-window-handlers.test.ts workspace-actions.test.ts workspace-collections.test.ts freeplay-ui-actions.test.ts`: 4 files / 21 passed.
- No `scripts/smoke-libzci-profile.mjs` change this round (chat headless sections await a build/Helium round).

Deliberate limits: multiplayer-only path (single-player menus hide it); up-next panel stays legacy-fed; details/lyrics content stays legacy-fed; core-to-legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-twenty-third slice — navigation and details entry points pinned for core rows (tests-only, small slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change; no production change at all. This slice pins the round-9 side effect the speedrun left implicit: with menus resolving against the effective feed, `go-to-library` (artist from library, format from queue) and `track-details` now reach `showLibraryGroup`/`showTrackDetails` for core rows instead of dying on empty legacy lookups.

- 3 new tests in `workspace-collections.test.ts` (library artist-group navigation, queue format-group navigation via path identity, details opening for core rows); the production path needed no changes.
- Verified the remaining fall-throughs stay safe: unrouted mutating actions for core rows are unoffered by the menus (219th) and unreachable elsewhere, so no wrong-realm write exists.

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- workspace-collections.test.ts`: 1 file / 7 passed (incl. the 3 new entry-point tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- No `scripts/smoke-libzci-profile.mjs` change this round (navigation headless sections await a build/Helium round).

Deliberate limits: details/lyrics panel content stays legacy-fed (entry opening is pinned; content is presentation over legacy state); up-next panel stays legacy-fed; core-to-legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-twenty-second slice — full-matrix consolidation after menu/mutator/keyboard slices (tests-only verification)

Status: **implemented; full matrix passed, no behavior change (tests-only round)**. No persistence-default, Rust, or generated-WASM change; no Svelte behavior change. This slice consolidates the 219th–221st speedrun slices (effective-feed menus, core-routed mutators + Oda lists, keyboard Delete/Enter) with a full unit-matrix run instead of another behavior slice.

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 357 files / 2,257 passed (only exclusion is the pre-existing environmental suite needing `go run ./cmd/izci-server`).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- The stderr lines in the run are expected test log noise (PWA update/offline paths, checkpoint/transport skips); exit code 0.

Deliberate limits: no behavior change; build/headless proof for the consolidated slices still awaits an authorized build/Helium round; up-next panel, details/lyrics content, persistence/file-access cutover, music DSP, gapless/loadouts, and the shell default flip remain open.

## 2026-11-11: A2 two-hundred-twenty-first slice — keyboard Delete/Enter follow the effective feed (tests-only, big slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte wiring only; zero new tests — the flag-off path resolves the identical refs, and every core target below is pinned by its own suite). This slice closes the round-10 gap it named: Delete passed empty legacy ids (early return before the core-routed mutators), and Enter resolved no selected track, so keyboard users were locked out of flag mode.

- `main-window-runtime.ts` shortcut state now resolves against the shell-served panel props (live core rows/selection behind the flag, legacy fallback otherwise): selection ids plus first-selected queue/library items. Flag-off resolves the same refs as before by construction.
- The shortcut library activator tries the catalog activation helper first (covers library/favorites Enter); queue Enter already reached the core-capable queue activation. Delete flows into the round-10 core-routed mutators with real ids.
- Verified by typecheck plus the 74-test affected matrix (collections, playback, handlers, actions, shell, selection) with zero regressions; boundary gate holds.

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- workspace-collections.test.ts playback-commands.test.ts playback-commands-core.test.ts main-window-handlers.test.ts workspace-actions.test.ts workspace-shell.test.ts main-window-selection.test.ts`: 7 files / 74 passed.
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- No `scripts/smoke-libzci-profile.mjs` change this round (keyboard headless sections await a build/Helium round — real key focus cannot be proven unit-only).

Deliberate limits: no new unit tests (runtime has no harness; building one for two wiring lines is anti-sparing — the helpers they call are pinned, and the fallback refs are identical); up-next panel stays legacy-fed; details/lyrics content stays legacy-fed; core-to-legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-twentieth slice — Oda and keyboard Delete work in flag mode via core-routed mutators (tests-only, big slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams + shared mutators + one playback entry point + two Oda prop wires; legacy default feed untouched). This slice unblocks two flag-mode dead ends at once: Oda's queue remove/reorder and keyboard Delete now post through core instead of no-oping against the empty legacy stores.

- `workspace-collections.ts` `removeTrackItems`/`removeLibraryItems`/`moveQueueTrack` and the favorites `remove-favorite` branch route fully core-driven ids through the flagged queue/catalog first (core owns removal-unload; reorder resolves against the live core order with boundary no-ops); mixed/legacy/unknown and missing bindings keep the exact legacy path.
- `playback-commands.ts` `activateLibraryTrack` tries the catalog activation helper first, so Oda library activation (which falls through to it after the legacy lookup misses) appends and starts instead of staying silent; queue activation already routed core.
- `App.svelte` passes the shell-served panel props (core-aware, legacy-identical fallback in every mode) as Oda's queue/library lists instead of the legacy-empty collections.
- 5 new tests: 4 in the new `workspace-collections.test.ts` (core remove queue/library/favorites + reorder, legacy fall-through, no legacy unload) + 1 playback-core library-activation routing test.

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- workspace-collections.test.ts playback-commands-core.test.ts playback-commands.test.ts main-window-handlers.test.ts`: 4 files / 44 passed (incl. the 5 new tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- No `scripts/smoke-libzci-profile.mjs` change this round (Oda/keyboard headless sections await a build/Helium round).

Deliberate limits: keyboard Enter still reads legacy selection (shortcut state wiring stays legacy-bound); up-next panel stays legacy-fed (no core single-remove command); details/lyrics content stays legacy-fed; Oda favorites edge cases follow the library path; core-to-legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-nineteenth slice — context menus resolve against the effective panel feed (tests-only, big slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams + menu builders only; legacy default feed untouched). This slice unlocks the previous five: menus previously resolved tracks from the empty legacy collections behind the flag, so conditional actions (ratings, multi-select replace-queue, group shuffle-play, go-to-library) never appeared for core rows even though their dispatchers already routed core.

- `main-window-runtime.ts` workspace-collections `getState` now reads the shell-served panel props (which prefer the live core rows/selection and fall back to the legacy collections), so menu building, guards, and fall-throughs all see the effective feed. Flag-off identical by construction (same fallback refs).
- `workspace-actions.ts` hides actions with no core route for fully core-driven selections (`toggle-library` in queue, `reset-play-count` in library) instead of offering a legacy no-op or wrong-realm write; everything else now resolves and stays offered. Separate-subsongs needs no exclusion (the queue feed carries no subsong-count metadata, so it never appears for core rows).
- 2 new builder tests (full core-routed menu incl. ratings/replace-queue; exclusions with legacy controls unchanged).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- workspace-actions.test.ts main-window-handlers.test.ts workspace-shell.test.ts workspace-shell-library.test.ts workspace-shell-favorites.test.ts`: 5 files / 53 passed (incl. the 2 new menu tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: no new cycles from the builder prefix imports).
- No `scripts/smoke-libzci-profile.mjs` change this round (menu headless sections await a build/Helium round).

Deliberate limits: keyboard Delete/Enter still read legacy selection (runtime shortcut wiring stays legacy-bound); up-next panel stays legacy-fed; details/lyrics content stays legacy-fed; images copy paths but never queue; core-to-legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-eighteenth slice — full-matrix consolidation after five speedrun slices (tests-only verification)

Status: **implemented; full matrix passed, no behavior change (tests-only round)**. No persistence-default, Rust, or generated-WASM change; no Svelte behavior change. This slice consolidates the five preceding speedrun slices (shuffle-play, queue favorite/rate, library activation, copy-filename, metadata richness) with a full unit-matrix run instead of another behavior slice.

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 356 files / 2,250 passed; the only excluded suite is the pre-existing environmental `multiplayer-server-integration` failure (needs `go run ./cmd/izci-server`, unrelated).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: every libzci seam tested, no legacy store imports).
- The stderr lines in the run are expected test log noise (PWA update/offline paths, checkpoint/transport skips); exit code 0.

Deliberate limits: no behavior change; build/headless proof for the five slices still awaits an authorized build/Helium round; up-next panel, keyboard Delete/Enter wiring, details/lyrics content, toolbar direct-core, persistence/file-access cutover, music-processing DSP, gapless/loadouts, and the shell default flip remain open.

## 2026-11-11: A2 two-hundred-seventeenth slice — core metadata richness: last-played plus queue durations (tests-only, big slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice fills the visibly empty columns behind the flag: Library/favorites rows now carry core last-played into the Last played column, and Queue rows now carry core durations joined by source key into the Duration column.

- `catalog-snapshot.ts` carries `lastPlayedMs` from `facts.last_played_ms` (optional until callers adopt it; existing snapshot/facade expectations updated).
- `library-panel-feed.ts` maps `lastPlayedMs` to `metadata.lastPlayed` (omitted when absent; favorites inherits the mapping) with 1 new feed test.
- `queue-panel-feed.ts` takes the live catalog rows and joins durations by source key (absent without a catalog snapshot; unknown/missing stay blank) with 1 new feed test; `workspace-shell.ts` passes the live catalog into the queue feed.
- No handler change; existing shell suites (40 tests) green unchanged.

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- catalog-snapshot.test.ts catalog-facade.test.ts library-panel-feed.test.ts queue-panel-feed.test.ts`: 4 files / 22 passed (incl. the 2 new metadata tests).
- `npm test -- workspace-shell.test.ts workspace-shell-library.test.ts workspace-shell-favorites.test.ts`: 3 files / 40 passed.
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- No `scripts/smoke-libzci-profile.mjs` change this round (metadata headless sections await a build/Helium round).

Deliberate limits: sizes/bitrates/file-size/year still read empty (core publishes none); images carry paths/durations like audio but never queue; toolbar shuffle/repeat stay legacy-forwarded; up-next panel stays legacy-fed; details/lyrics content stays legacy-fed; core-to-legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-sixteenth slice — copy-filename reaches core in queue/library/favorites (tests-only, big slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice fixes the same silent breakage in all three panels at once: behind the flag, `copy-filename` now copies the live core display paths in selection order instead of resolving against the empty legacy collections and copying nothing.

- `queue-panel-actions.ts` joins occurrences to live queue display paths; `library-panel-actions.ts` and `favorites-panel-actions.ts` join media ids to live catalog display paths (images copy too, mirroring the legacy filename copy). Failures warn and stay handled.
- No handler change (all three dispatchers already run first).
- 3 new dispatcher tests (ordered copy per panel + unknown fall-through), clipboard stubbed per test.

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- src/lib/services/libzci/queue-panel-actions.test.ts src/lib/services/libzci/library-panel-actions.test.ts src/lib/services/libzci/favorites-panel-actions.test.ts`: 3 files / 47 passed (incl. the 3 new copy tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- No `scripts/smoke-libzci-profile.mjs` change this round (copy headless sections await a build/Helium round).

Deliberate limits: `track-details`/`track-lyrics`/`go-to-library` stay legacy-bound (panels open; content stays legacy-fed); images copy paths but never queue; queue `toggle-library`/`separate-subsongs` stay legacy-bound; toolbar shuffle/repeat stay legacy-forwarded; up-next panel stays legacy-fed; core-to-legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-fifteenth slice — library/favorites double-click activation reaches core (tests-only, big slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice fixes the most visible flag-mode breakage after the queue-building cutover: double-click/Enter on Library and favorites rows now appends the entry's own catalog source and starts the new occurrence instead of resolving against the empty legacy library and staying silent.

- New `tryCoreLibraryActivate` in `library-panel-actions.ts` (single media id gate, live catalog lookup, images fall through, append-then-play chained, failures warn and stay handled; covers the favorites view too since it shares the `libzci-media-*` ids and the library dispatcher runs first).
- `main-window-handlers.ts` library `activate` tries the core activation before the legacy `activateLibraryPanelTrack`; no App.svelte change.
- 2 new dispatcher tests (ordered append/play + image/unknown/legacy fall-through). Handler routing covered by the one-line gate + typecheck (existing 9 handler tests green).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- src/lib/services/libzci/library-panel-actions.test.ts src/lib/services/main-window-handlers.test.ts`: 2 files / 31 passed (incl. the 2 new activation tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- No `scripts/smoke-libzci-profile.mjs` change this round (activation headless sections await a build/Helium round).

Deliberate limits: images fall through (viewer-owned URLs stay legacy for now); no selection jump after activation; queue `toggle-library`/`separate-subsongs`/details/lyrics/copy stay legacy-bound; toolbar shuffle/repeat stay legacy-forwarded; up-next panel stays legacy-fed; core-to-legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-fourteenth slice — queue favorite/rate reaches core via source-key join (tests-only, big slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice continues the A2f shell cutover with single-realm means: behind the flag, Queue tab `toggle-favorite` and `rate:*` now post through the flagged catalog instead of falling into the empty legacy queue.

- New `mediaIdsForOccurrences` pure join in `catalog-source.ts` (occurrence -> source key -> media, selection order preserved; unknown/null sources or missing catalog rows fall through) with 2 mapper tests.
- `queue-panel-actions.ts` routes `toggle-favorite` (live catalog favorite state decides the target, mirroring the library dispatcher) and `rate:*` (parsed value, clear included) per joined media in selection order; failures warn and stay handled. 2 new dispatcher tests (toggle polarity + ordered rate).
- No handler change (the queue dispatcher already runs first).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- src/lib/services/libzci/catalog-source.test.ts src/lib/services/libzci/queue-panel-actions.test.ts`: 2 files / 16 passed (incl. the 4 new join/action tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- No `scripts/smoke-libzci-profile.mjs` change this round (favorite/rate headless sections await a build/Helium round).

Deliberate limits: queue `toggle-library`/`separate-subsongs`/details/lyrics/copy stay legacy-bound (no core membership command for the former; presentation for the rest); images never queue; toolbar shuffle/repeat stay legacy-forwarded; up-next panel stays legacy-fed; core-to-legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-thirteenth slice — library/favorites shuffle-play reaches core (tests-only, big slice)

Status: **implemented; targeted matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice closes the A2f library queue-building cutover with single-realm means: behind the flag, Library and favorites `shuffle-play` now clears the live core queue, appends the entries' own catalog sources, shuffles the new occurrences and starts a random one instead of falling into the empty legacy queue.

- `library-panel-actions.ts` and `favorites-panel-actions.ts` route `shuffle-play` (live queue order for the clear, live catalog lookup for sources, images skipped, nothing-appendable falls through, clear-then-append-then-shuffle-then-play chained in order, failures warn and stay handled; random pick via `Math.random`, shuffle flag itself stays legacy-forwarded per the 195th-slice race). 2 new library tests (ordered clear/append/shuffle/play + fall-through) + 1 new favorites test (ordered clear/shuffle/play).
- No handler change (both dispatchers already run first; the library dispatcher also claims the favorites view, mirrored for symmetry like `replace-queue`).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- src/lib/services/libzci/library-panel-actions.test.ts src/lib/services/libzci/favorites-panel-actions.test.ts`: 2 files / 33 passed (incl. the 3 new shuffle-play tests).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- `npm run quality:architecture`: exit 0.
- No `scripts/smoke-libzci-profile.mjs` change this round (shuffle-play headless sections await a build/Helium round).

Deliberate limits: shuffle flag stays legacy-forwarded (core-to-legacy settings stays forward-only per the 195th-slice race, so the order shuffle + random start carries the experience for one pass); no selection jump after shuffle-play; images never queue; toolbar shuffle/repeat stay legacy-forwarded; up-next panel stays legacy-fed; details/lyrics/copy/navigation/`reset-play-count` stay legacy-bound.

## 2026-11-11: A2 two-hundred-twelfth slice — core favorites selection follows the core feed (tests-only)

Status: **implemented; unit matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice finishes the A2f panel-selection cutover with single-realm means: behind the flag, the favorites view resolves click/toggle/range/Ctrl+A/programmatic sets against live core favorited rows instead of collapsing into the empty legacy favorites selection.

- `workspace-shell.ts` owns session-local core favorites selection (`selectFavoriteTrack`/`setFavoriteSelection`/`selectAllFavoriteTracks` via the shared resolve/normalize/select-all helpers; props `favoriteSelectedIds`/`favoriteSelectionAnchorId` follow the feed; binding loss resets; read-only/multiplayer keeps the legacy path).
- `main-window-selection.ts` favorites branches (select/set/select-all) delegate to the shell when its `isCoreFavoritesActive()` gate holds; queue/library/library-select-all paths untouched. `main-window-runtime.ts` wires the four new selection deps.
- 4 new shell favorites-selection tests + 6 new window-selection controller tests (core delegate, legacy fallback, multiplayer remote, queue path untouched).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 356 files / 2,236 passed (incl. the 10 new favorites-selection tests); full `npm test`: 356 passed + 1 failed suite (`multiplayer-server-integration.test.ts`, `server did not become healthy` — needs `go run ./cmd/izci-server`, unrelated, pre-existing environmental).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: the window-selection controller lives outside `libzci/`, so no new seam).
- `npm run quality:architecture`: exit 0.
- No `scripts/smoke-libzci-profile.mjs` change this round (selection headless sections await a build/Helium round).

Deliberate limits: keyboard shortcuts and the details panel still read legacy collections; no selection persistence for core mode; `shuffle-play` stays legacy-bound; core→legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-eleventh slice — core queue/library selection follows the core feed (tests-only)

Status: **implemented; unit matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice continues the A2f shell cutover with single-realm means: behind the flag, clicking, toggle/range-selecting, Ctrl+A and programmatic set in the Queue/Library tabs now resolve against the live core rows instead of collapsing into the empty legacy selection (the legacy stores normalize unknown ids away, so core clicks previously never stuck).

- `workspace-shell.ts` owns session-local core selection per collection while its feed is live (click/toggle/range via `resolveSelectSelection`, set via `normalizeSelection`, all via `buildSelectAllSelection`; cross-collection clears, the both-selected guard, props `selectedIds`/`selectionAnchorId`, and binding-loss reset all follow the effective feed; read-only/multiplayer keeps the legacy path byte-identical). Favorites-view selection stays legacy-bound (its entry points bypass the shell) as a documented follow-up.
- 7 new queue-selection tests + 5 new library-selection tests (select without touching legacy stores, toggle/range/setAll, normalization, cross-clear, read-only legacy path, binding-close fallback).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 355 files / 2,226 passed (incl. the 12 new selection tests); full `npm test`: 355 passed + 1 failed suite (`multiplayer-server-integration.test.ts`, `server did not become healthy` — needs `go run ./cmd/izci-server`, unrelated, pre-existing environmental).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- `npm run quality:architecture`: exit 0.
- No `scripts/smoke-libzci-profile.mjs` change this round (selection headless sections await a build/Helium round).

Deliberate limits: favorites-view selection stays legacy-bound; keyboard shortcuts operating on legacy selection state and the details panel still read legacy collections; no selection persistence for core mode (resets on binding loss); `shuffle-play` stays legacy-bound; core→legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-tenth slice — library replace-queue reaches core (tests-only)

Status: **implemented; unit matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice continues the A2f library queue-building cutover with single-realm means: behind the flag, Library and favorites `replace-queue` now clears the live core queue and appends the entries' own catalog sources instead of falling into the empty legacy queue.

- `library-panel-actions.ts` and `favorites-panel-actions.ts` route `replace-queue` (live queue order for the clear, live catalog lookup for sources, images skipped, missing queue snapshot or nothing-appendable falls through, clear-then-append chained in order, failures warn and stay handled) with 3 new library tests and 2 new favorites tests. No handler change (both dispatchers already run first).
- Transport note: replacing the queue from under core-driven playback unloads to idle through the 196th-slice removal-unload path (headless-proven there); the new rows sit idle for an explicit play, mirroring the legacy unload-then-select shape minus the legacy selection jump.
- No `scripts/smoke-libzci-profile.mjs` change this round (replace headless sections await a build/Helium round).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 355 files / 2,214 passed (incl. the 5 new replace-queue tests); full `npm test`: 355 passed + 1 failed suite (`multiplayer-server-integration.test.ts`, `server did not become healthy` — needs `go run ./cmd/izci-server`, unrelated, pre-existing environmental).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- `npm run quality:architecture`: exit 0.

Deliberate limits: `shuffle-play` stays legacy-bound (needs shuffle + autoplay plus Helium proof); no selection jump after replace (panel shows new rows via observation); images never queue; toolbar shuffle/repeat stay legacy-forwarded; core→legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-ninth slice — library play-next reaches core (tests-only)

Status: **implemented; unit matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice continues the A2f library queue-building cutover with single-realm means: behind the flag, Library and favorites `play-next` now appends the entries' own catalog sources and queues the new occurrences next instead of falling into the empty legacy queue.

- `library-panel-actions.ts` and `favorites-panel-actions.ts` route `play-next` (live catalog lookup, images skipped, nothing-appendable falls through, append-then-queue-next chained per selection order — empty appends skip the queue-next post; failures warn and stay handled) with 4 new library tests and 2 new favorites tests. No handler change (both dispatchers already run first; the round-208 wiring covers the new id).
- Type fix along the way: the new `append` channel mocks resolve typed `CoreProfileOutcome[]` instead of `never[]`.

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 355 files / 2,209 passed (incl. the 6 new play-next tests); full `npm test`: 355 passed + 1 failed suite (`multiplayer-server-integration.test.ts`, `server did not become healthy` — needs `go run ./cmd/izci-server`, unrelated, pre-existing environmental).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- `npm run quality:architecture`: exit 0.
- No `scripts/smoke-libzci-profile.mjs` change this round (play-next headless sections await a build/Helium round).

Deliberate limits: `replace-queue`/`shuffle-play` stay legacy-bound (need remove-all/shuffle flows plus Helium proof); no selection jump after append (panel shows new rows via observation); images never queue; toolbar shuffle/repeat stay legacy-forwarded; core→legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-eighth slice — library add-to-queue reaches core (tests-only)

Status: **implemented; unit matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice starts the A2f library queue-building cutover with single-realm means: behind the flag, Library and favorites `add-to-queue` now appends the entries' own catalog sources to the core queue instead of falling into the empty legacy queue.

- `catalog-snapshot.ts` `CatalogSnapshotRow` gains `sourceKey`/`sourceKind`/`locator` (the entry's own source reference for appends) with facade/snapshot/test-helper updates.
- New `catalog-source.ts` pure mapper (`catalogSourceForRow` validates and reuses the entry source verbatim — mirroring the crude `Append to Queue` button — plus `catalogAppendSources` joining selections in order while skipping images and unknowns) with 5 tests.
- `append-batch.ts` gains sources-level `splitSourceAppendBatches`/`postSourceAppendBatches` (keys travel verbatim, no prefix restaging; count-capped, sequential, failure propagates after landed batches) with 5 tests; `flagged-queue.ts` gains `appendFlaggedSources` with 1 test.
- `library-panel-actions.ts` and `favorites-panel-actions.ts` route `add-to-queue` (live catalog lookup, images skipped, nothing-appendable falls through, failures warn and stay handled) with 2 new tests each plus 1 new handler routing test; `replace-queue`/`shuffle-play`/`play-next` stay legacy-bound (need remove-all/up_next flows plus Helium proof).
- No `scripts/smoke-libzci-profile.mjs` change this round (append headless sections await a build/Helium round).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 355 files / 2,203 passed (incl. the 16 new queue-building tests: 5 mapper + 5 batch + 1 flagged-append + 2 library + 2 favorites + 1 handler); full `npm test`: 355 passed + 1 failed suite (`multiplayer-server-integration.test.ts`, `server did not become healthy` — needs `go run ./cmd/izci-server`, unrelated, pre-existing environmental).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- `npm run quality:architecture`: exit 0.

Deliberate limits: `replace-queue`/`shuffle-play`/`play-next` from library/favorites stay legacy-bound; no selection jump after append (panel shows new rows via observation); images never queue; toolbar shuffle/repeat stay legacy-forwarded; core→legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-seventh slice — library panels show durations and play counts (tests-only)

Status: **implemented; unit matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice deepens the A2f library read cutover with single-realm means: behind the flag, Library and favorites rows now carry core durations and play counts into the duration/plays columns instead of reading empty.

- `catalog-snapshot.ts` `CatalogSnapshotRow` gains `durationSeconds` (core `duration_seconds` probe value, `null` when absent) with facade/snapshot expectation updates.
- `library-panel-feed.ts` maps `durationSeconds` → `metadata.duration` and `playCount` → `metadata.playCount` (both omitted when empty so unplayed/untimed rows keep rendering blank like legacy); favorites inherit the mapping automatically. Doc limits updated (sizes/bitrates/last-played/file-size still empty). 1 new feed test (empty-facts blanking) plus updated mapping expectations.
- No shell, handler, or smoke-script change (the feed is already wired; columns pick the new metadata up with no further wiring).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 354 files / 2,187 passed (incl. the 1 new facts test); full `npm test`: 354 passed + 1 failed suite (`multiplayer-server-integration.test.ts`, `server did not become healthy` — needs `go run ./cmd/izci-server`, unrelated, pre-existing environmental).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- `npm run quality:architecture`: exit 0.
- No `scripts/smoke-libzci-profile.mjs` change this round (facts render inline; headless proof awaits a build/Helium round).

Deliberate limits: sizes/bitrates/last-played/file-size/year still read empty (snapshot drops them); library/favorites queue-building actions stay legacy-bound (need source refs); toolbar shuffle/repeat stay legacy-forwarded; core→legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-sixth slice — main favorites actions reach core (tests-only)

Status: **implemented; unit matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice continues the A2f shell cutover with single-realm means: behind the flag, the favorites view context actions `remove-favorite` and `rate:*` now post through the flagged catalog when every selected id is library-driven, instead of falling into the empty legacy favorites.

- New `favorites-panel-actions.ts` narrow dispatcher (`remove-favorite` unfavorites every selected media in order, `rate:*` applies the parsed value (clear included) per media; bare `rate` and every other action pass through; no binding passes through; failures warn and stay handled) with 6 tests. `rate:*` in the favorites view is in practice already claimed by the library dispatcher tried first (identical core call); this module owns `remove-favorite` today.
- `main-window-handlers.ts` tries the core favorites dispatcher after the library dispatcher and before the legacy collections path (send-to-chat and multiplayer/freeplay keep their existing order after both core gates) with 2 new handler routing tests (8 total in the file).
- No `scripts/smoke-libzci-profile.mjs` change this round (favorites headless sections await a build/Helium round).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 354 files / 2,186 passed (incl. the 8 new favorites-action tests: 6 dispatcher + 2 handler routing); full `npm test`: 354 passed + 1 failed suite (`multiplayer-server-integration.test.ts`, `server did not become healthy` — needs `go run ./cmd/izci-server`, unrelated, pre-existing environmental).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- `npm run quality:architecture`: exit 0.

Deliberate limits: favorites `add-to-queue`/`replace-queue`/`play-next` stay legacy-bound (need source refs); `track-details`/`go-to-library`/`copy-filename` stay legacy-bound; durations/play-counts/last-played/year/bitrate/file-size columns read empty; library queue-building actions stay legacy-bound; toolbar shuffle/repeat stay legacy-forwarded; core→legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-fifth slice — main favorites view shows core favorites (tests-only)

Status: **implemented; unit matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice continues the A2f shell cutover with single-realm means: behind the flag, the Library tab favorites view renders the live core favorited catalog instead of the empty legacy favorites, while selection/actions stay legacy-bound until the favorites actions slice follows.

- `library-panel-feed.ts` gains `toFavoritesPanelItems` (same skeletal mapping restricted to `inLibrary` + `favorite` rows; non-library favorites never surface) with 1 test.
- `workspace-shell.ts` subscribes the flagged observation and prefers the core feed for `libraryPanelProps.favoriteItems` (multiplayer clients keep their remote feed through the existing `readOnly` gate; no snapshot yet or binding loss falls back to legacy; empty core favorites show empty, never legacy) with 5 tests in the new `workspace-shell-favorites.test.ts` (legacy-off, core-filtered, live-update, empty-stays-empty, read-only, binding-close).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 353 files / 2,178 passed (incl. the 6 new favorites tests: 1 feed + 5 shell); full `npm test`: 353 passed + 1 failed suite (`multiplayer-server-integration.test.ts`, `server did not become healthy` — needs `go run ./cmd/izci-server`, unrelated, pre-existing environmental).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- `npm run quality:architecture`: exit 0.
- No `scripts/smoke-libzci-profile.mjs` change this round (favorites headless sections await a build/Helium round).

Deliberate limits: favorites selection/actions (remove-favorite/add-to-queue/ratings) stay legacy-bound; durations/play-counts/last-played/year/bitrate/file-size columns read empty; library queue-building actions stay legacy-bound (need source refs); toolbar shuffle/repeat stay legacy-forwarded; core→legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-fourth slice — main library panel actions reach core (tests-only)

Status: **implemented; unit matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice continues the A2f shell cutover with single-realm means: behind the flag, the main-window Library tab context actions `toggle-favorite`, `remove` and `rate:*` now post through the flagged catalog when every selected id is library-driven, instead of falling into the empty legacy library.

- `library-panel-feed.ts` gains `parseCoreMediaId`/`parseCoreMediaIds` (strict fully-library-driven selection gate: mixed/legacy/empty pass through) with 1 test.
- New `library-panel-actions.ts` narrow dispatcher (`toggle-favorite` flips per the live catalog state — all-favorited clears, otherwise favorites — `remove` posts one selection-ordered batch, `rate:*` applies the parsed value (clear included) to every selected media in order; bare `rate` and every other action pass through; no catalog snapshot or binding passes through; failures warn and stay handled) with 9 tests.
- `main-window-handlers.ts` prefers the core library dispatcher before the legacy collections path (send-to-chat and multiplayer/freeplay keep their existing order after the core gate) with 3 new handler routing tests (6 total in the file).
- No `scripts/smoke-libzci-profile.mjs` change this round (library headless sections await a build/Helium round).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 352 files / 2,172 passed (incl. the 13 new library-action tests: 1 feed gate + 9 dispatcher + 3 handler routing); full `npm test`: 352 passed + 1 failed suite (`multiplayer-server-integration.test.ts`, `server did not become healthy` — needs `go run ./cmd/izci-server`, unrelated, pre-existing environmental).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- `npm run quality:architecture`: exit 0.

Deliberate limits: library `add-to-queue`/`replace-queue`/`shuffle-play`/`play-next` stay legacy-bound (they need source references the snapshot does not carry yet); `track-details`/`track-lyrics`/`copy-filename`/`go-to-library`/`reset-play-count` stay legacy-bound; durations/play-counts/last-played/year/bitrate/file-size columns read empty; favorites panel stays legacy-fed; toolbar shuffle/repeat stay legacy-forwarded; core→legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-third slice — main library panel shows the core catalog (tests-only)

Status: **implemented; unit matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice continues the A2f shell cutover with single-realm means: behind the flag, the main-window Library tab renders the live core catalog (part 1: read) instead of the empty legacy library, while selection/grouping/search/DnD/context actions stay legacy-bound until the actions slice follows.

- `catalog-snapshot.ts` `CatalogSnapshotRow` gains `displayPath` (canonical source path, falling back to the title fallback) with facade/snapshot expectation updates.
- New `library-panel-feed.ts` pure mapper (in-library rows only to skeletal display `TrackItem`s with stable `libzci-media-<id>` ids, centrally inferred extensions, authoritative core kinds `audio→stream`/`module`/`video`/`image`, canonical display paths for folder/format columns and search, artist/album metadata and half-star ratings; sizes/durations/play-counts/last-played read zero/empty until the facade owns richer facts) with 4 tests.
- `workspace-shell.ts` subscribes the flagged observation and prefers the core feed for `libraryPanelProps.items` (multiplayer clients keep their remote feed through the existing `readOnly` gate; no snapshot yet or binding loss falls back to legacy; an empty core library shows empty, never legacy) with 6 tests in the new `workspace-shell-library.test.ts` (legacy-off, core-on, non-library filter, empty-stays-empty, read-only, binding-close).

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 351 files / 2,159 passed (incl. the 10 new library-panel tests: 4 feed + 6 shell); full `npm test`: 351 passed + 1 failed suite (`multiplayer-server-integration.test.ts`, `server did not become healthy` — needs `go run ./cmd/izci-server`, unrelated, pre-existing environmental).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- `npm run quality:architecture`: exit 0 (re-verified this round via the same reporter; no new violations).
- No `scripts/smoke-libzci-profile.mjs` change this round (library headless sections await a build/Helium round).

Deliberate limits: library selection/grouping/search/sort/paging/counts/DnD/context actions (favorite/rate/add/remove) stay legacy-bound; durations/play-counts/last-played/year/bitrate/file-size columns read empty; favorites panel stays legacy-fed; toolbar shuffle/repeat stay legacy-forwarded; core→legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-second slice — main queue panel actions reach core (tests-only)

Status: **implemented; unit matrix passed, build/headless pending (tests-only round)**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice continues the A2f shell cutover with single-realm means: behind the flag, the main-window Queue tab context actions `randomize-queue`, `remove` and `play-next` now post through the flagged queue when every selected id is core-driven, instead of falling into the empty legacy queue.

- `queue-panel-feed.ts` gains `parseCoreOccurrenceIds` (strict fully-core selection gate: mixed/legacy/empty pass through) with 1 test.
- New `queue-panel-actions.ts` narrow dispatcher (`randomize-queue` shuffles over the live observation order, `remove` posts per occurrence in selection order, `play-next` posts one order-preserving batch; every other action passes through; no binding passes through; failures warn and stay handled) with 7 tests.
- `main-window-handlers.ts` prefers the core dispatcher before the legacy collections path (send-to-chat and multiplayer/freeplay keep their existing order after the core gate) with 3 handler routing tests.
- Battery: new `panel-queue-shuffle` (workspace Randomize preserves set+current) and `panel-queue-remove` (workspace Remove drops the non-current row, current holds) sections authored in `smoke:libzci-profile` (`node --check` clean) but **not run this round** per the tests-only constraint.

Evidence on Windows x64 (tests-only, no build, no Helium):

- `npm run check`: 0 errors, 0 warnings.
- `npm test -- --exclude src/lib/services/multiplayer-server-integration.test.ts`: 349 files / 2,149 passed (incl. the 11 new panel-action tests: 1 feed gate + 7 dispatcher + 3 handler routing); full `npm test`: 349 passed + 1 failed suite (`multiplayer-server-integration.test.ts`, `server did not become healthy` in `beforeAll` — needs `go run ./cmd/izci-server`, unrelated to this slice, pre-existing environmental).
- `npm run test:quality-tools`: 11 passed (boundary gate holds: every libzci seam tested, no legacy store imports).
- `npm run quality:architecture`: exit 0.
- `node --check scripts/smoke-libzci-profile.mjs`: clean.

Deliberate limits: toolbar shuffle/repeat stay legacy (they already forward to core via the legacy-to-core settings bridge; direct core writes would dual-write); details/lyrics/copy/favorites/ratings/library/separate-subsongs stay legacy-bound until later slices; up-next panel and Library stay legacy-fed; selection/search/DnD stay legacy-bound (core ids already flow as strings). Core-to-legacy settings stays forward-only per the 195th-slice race.

## 2026-11-11: A2 two-hundred-first slice — main queue panel shows and plays the core queue

Status: **implemented; full matrix + headless panel evidence passed**. No persistence-default, Rust, or generated-WASM change (Svelte seams only; legacy default feed untouched). This slice starts the A2f shell cutover with single-realm means: behind the flag, the main-window Queue tab renders the live core queue (part 1: read + activate) instead of the empty legacy queue, while selection/search/DnD/context actions stay legacy-bound until the actions slice follows.

- New `queue-panel-feed.ts` pure mapper (joined core rows to skeletal display `TrackItem`s with stable `libzci-occurrence-<id>` ids shared with the transport adapter, centrally inferred extension/kind with a `stream` fallback that fails loudly through the failure policy, canonical display path; sizes/durations read zero until the facade owns richer facts) with 4 tests. New `parseCoreDrivenTrackId` on the id-owning adapter with 1 test (strict positive integers, no leading zeros).
- `workspace-shell.ts` subscribes the flagged observation and prefers the core feed for `queuePanelProps.items` (multiplayer clients keep their remote feed through the existing `readOnly` gate; no snapshot yet or binding loss falls back to legacy; an empty core queue shows empty, never legacy) with 5 tests. `playingId` already arrives core-correct through the controller track, so the marker follows with no extra wiring.
- `playback-commands.ts` `activateQueueTrack` routes core ids to `playFlaggedOccurrence` (failures report visibly, never throw out of the UI dispatch; flag off keeps the silent legacy miss) with 3 tests in the mocking core suite.
- Battery: new `panel-queue-lists-core` (tab lists 3 core rows), `panel-queue-activate` (double-click plays #1 with zero legacy touches), `panel-queue-marks-current` (marker follows the advance to #2) sections; the activate choreography reuses the existing paired-click convergence, so downstream sections are unaffected.
- Deliberate limits: remove/move/shuffle/clear/queue-next/context actions on main-panel rows stay legacy-bound (documented papel cuts for the actions slice); up-next panel and Library stay legacy-fed.
- Round note: one full-battery run stalled at the pre-existing `queue-checkpoint` Live wait after all three new sections had passed; a fresh-port re-run went SMOKE PASS with zero code changes.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5431; Rust 1.98.1/MSVC + Emscripten 4.0.10 per the recipes):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 348 files / 2,145 passed (incl. the 13 new panel-slice tests); `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (178 precache entries, 19,673.56 KiB).
- `npm run smoke:libzci-profile`: SMOKE PASS — all round-8 sections plus `panel-queue-lists-core`, `panel-queue-activate`, `panel-queue-marks-current`, and a clean console.

## 2026-11-11: A2 two-hundredth slice — complete module playback-settings adoption

Status: **implemented; full matrix + headless module transport evidence passed**. No persistence-default, Rust, or generated-WASM change (Svelte + pure seam only; both providers already accept every control sent here). This slice forwards the last unforwarded playback knobs so every user-facing setting now reaches the engine except the documented DSP gaps (stream playback-rate, Hively tempo/pitch, stereo separation/pan): Hively modules finally receive the interpolation filter (both providers advertise the control and accept it — the shell seam just never sent it), and module loads carry the live ReplayGain console mode instead of hardcoded `off` (tagless modules resolve to unity via the missing-gain path, so no audible default changes; tagged modules follow settings like streams).

- New `module-controls.ts` pure command planner (interpolation first, then the engine branch; infinite repeats map to 16 loops with a caller-warned flag; non-finite repeats collapse to single-play; OpenMPT-only ramping/speed/pitch) with 6 tests (engine matrix, infinite/non-finite/clamped repeats, skipped non-finite factors, provider-default steady state). `module-player.ts` applies settings through it (warning latches and rejection tolerance unchanged), sends the stored ReplayGain mode/preamp at load, and forwards later console edits mid-play via the worker `replay-gain` request (mirroring the stream player).
- `player-controller.ts` forwards the console mode/preamp to module bundles on every volume application (load-time and edit-time share one payload builder, so they cannot drift). Characterization suite gains the `setReplayGain` mock plus a module-forwarding test (load-time + edit-time values) and pins the stream preamp plumbing end to end.
- Deliberate limits: Hively tempo/pitch/ramping stay unadopted (no provider control exists); stereo separation/pan stays a warned gap on both engines; master/mute/Raf stay shell-side.
- Round note: three headless runs stalled at scattered pre-hively steps (advance twice, checkpoint once) plus three scratch probes stalled at three different steps — while this slice's production diff is provably inert on the streams-only path (no module link ever exists there; the new statements are store-only writes to fields only module loads read). Same verdict as the 198th round: environmental flake on this machine right now (leaked task-owned preview servers were found and reaped mid-round; zombie Helium processes from 10.11 predate the session). A fourth fresh-port run went SMOKE PASS with zero code changes, including the Hively sections that exercise the new interpolation command and module RG load payload headless.
- Post-commit verification addendum (same build, no code changes): four further headless runs stalled (advance three times, checkpoint once) across fresh ports, plus scattered scratch-probe stalls — then a base-tree isolation battery with the slice code temporarily reverted went SMOKE PASS first try, and the restored slice build went SMOKE PASS (temp port 5429) with zero code changes. The flake verdict stands: both trees pass and stall interchangeably, and no code path in this slice executes on the streams-only battery path. Server processes were verified reaped after each run.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5425; Rust 1.98.1/MSVC + Emscripten 4.0.10 per the recipes):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 347 files / 2,132 passed (incl. the 6 new planner tests and the module-forwarding characterization test); `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (178 precache entries, 19,672.66 KiB).
- `npm run smoke:libzci-profile`: SMOKE PASS — all round-8 sections (incl. `hively-repeat-duration`/`hively-repeat-live` with the interpolation command sent on every module load, failure banner/stays, `prep-stability`, `oda-boot`), and a clean console.

## 2026-11-11: A2 hundred-ninety-ninth slice — core-driven transport honors configured transitions

Status: **implemented; full matrix + headless fade-armed transport evidence passed**. No persistence-default, Rust, or generated-WASM change (Svelte executor + tests only; the fade machinery — `transitionTo`/`commitPrepared` overlap/`fadeOut` — is untouched legacy code with its own characterization suite). This slice starts the A2e fades work with single-realm means: zero-position core navigation loads now fade exactly like manual legacy track changes instead of hard-cutting, while restores and seeks never fade.

- Executor (`core-transport-playback.ts`): new `resolveCoreTransitionPolicy` (pure; mirrors the legacy `resolveEffectiveTransitionMode` + `resolveManualTransitionDurationSeconds` over the same playback settings, crossfade-without-gapless degrading to fadeout) plus `defaultCoreTransitionPolicy` reading the live store. Zero-position executes resolve the policy: crossfade overlaps through the staged bundle (`commitPrepared` with the manual duration), fadeout drains the outgoing bundle first (skipping the drain with nothing playing) then commits at full gain, and unstaged loads delegate to the full legacy `transitionTo` (which prepares itself). A transition whose internal prepare silently no-ops (e.g. an undecodable file — `transitionTo` resolves void) falls through to the plain load path so failures stay loud and transport never keeps stale content past a navigation. New deps (`transitionPolicyOf`, `transitionToTransport`, `fadeOutTransport`, `delayMs`; `commitPrepared` gains the fade arg) default to the live controller/settings; main-realm wiring unchanged.
- Why the fall-through matters (found fade-proving this slice): the first armed-battery run stalled at `failure-bar-previous` — the silent no-op left the previous good track on transport while core held the corrupt occurrence, so the facade's restart-vs-step policy restarted instead of stepping and the marker never moved. Falling through to the plain load leaves the failed track in error on transport (legacy-identical end state) and the bar steps move again. 13 new executor tests (policy matrix, crossfade commit/unstaged routing, fadeout drain + first-play skip + supersede-during-drain, throw vs silent-no-op failure paths, restore bypass, none-mode hard cut, commit-throw fallback); two existing commit expectations gain the explicit `0` fade arg.
- Deliberate limits: default settings (`none` / 0% manual) behave byte-identically to prior rounds; true end-of-track pre-End overlap timing stays future work; master/mute/Raf stay shell-side.
- Round note: the armed run before the fall-through fix failed deterministically at the bar steps above (product bug, kept as evidence); one later fresh-port run flaked early at the pre-existing `add-to-library` wait with zero code changes, then the re-run went SMOKE PASS.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5417; Rust 1.98.1/MSVC + Emscripten 4.0.10 per the recipes):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 346 files / 2,125 passed (incl. the 13 new transition tests); `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (178 precache entries, 19,672.37 KiB).
- `npm run smoke:libzci-profile` with manual crossfades armed run-wide via a temporary init-script tweak (crossfade, 1 s fade, 50% manual → 0.5 s overlap; tweak reverted after): SMOKE PASS — every core-driven advance/navigation/failure-bar section converges through the fade path, both Hively repeat sections hold, and a clean console. Unit policy matrix plus the default-config fast path (identical statements at fade 0) cover the unarmed configuration.

## 2026-11-11: A2 hundred-ninety-eighth slice — core normalization owns Svelte stream ReplayGain

Status: **implemented; full matrix + headless transport evidence passed**. No persistence-default, Rust, or generated-WASM change (Svelte + `scripts/`-adjacent pure seam only; the `gain_schedule`/`renderer_gain_*` bindings and audio WASM already shipped for the crude). This slice starts the A2b music-processing cutover with single-realm means: the production Svelte transport now programs the shared session's normalization program into the worklet and carries its effective linear fallback, and the shell-side bus ReplayGain double is gone.

- Worker (`playback.worker.ts`): `sendSettings` now sends the snapshot's effective `normalization.linear` (unity fallback on absent/out-of-range) instead of fixed `1`, and programs `web.gain_schedule()` behind the crude's `${generation}/${revision}` key (`gainProgramKey`; malformed schedules stay best-effort so transport never blocks on gain). New `replay-gain` request applies console edits mid-play via `web.replay_gain()` and drops the key so the next sync reprograms without a generation change.
- Worklet (`playback.worklet.ts`): new `gain-schedule` branch mirrors the crude output worklet (`begin`/`point`/`commit` with the 1..1024-point bound; invalid schedules fail the link loudly instead of playing half-gained). No process-path change.
- Stream player (`stream-player.ts`): `setVolume` stores mode/preamp for future loads, pins the bus local gain to unity, and forwards the same payload the load path sends (both built by the new `buildStreamReplayGainSettings`, so load-time and edit-time settings cannot drift; stray preamps clamp to the `-12..12` dB console domain instead of throwing the transport path). The per-track metadata argument stays for signature stability — core resolves tags from provider comments/points at open time. `protocol.ts` gains `WorkerReplayGainRequest`.
- New `normalization-program.ts` pure seam (parse/validate `gain_schedule` payloads, wrap worklet messages, read the linear fallback, build the worker payload) with 6 tests (multi-point order, full malformed matrix, fallback unity, payload shape + clamp). `compat-bridges.ts` drops the resolved ReplayGain gap entry.
- Audibility note: fixtures without gain tags resolve to unity on both paths (verified by reasoning over `resolve` + the store clamp, not by ear), so this slice changes ownership, not loudness — the headless transport loop passing with the schedule armed is the regression proof. Chained multi-link Opus schedules now ride the per-frame program instead of a single static bus gain.
- Deliberate limits: master/mute/Raf stay shell-side (architecture unchanged); module ReplayGain stays mode-off as before; stream playback-rate, Hively tempo/pitch and stereo separation stay pinned gaps.
- Round note: two consecutive full-battery runs stalled at the pre-existing `queue-checkpoint` Live wait (same worker-warmup/port-reuse flake family as prior rounds — base tree went SMOKE PASS on a fresh port in between, and a bisect probe replicating the exact battery choreography passed on the slice build); a third fresh-port run went SMOKE PASS with zero code changes.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5414; Rust 1.98.1/MSVC + Emscripten 4.0.10 per the recipes):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 346 files / 2,112 passed (incl. the 6 new normalization-program tests); `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (178 precache entries, 19,670.96 KiB).
- `npm run smoke:libzci-profile`: SMOKE PASS — all round-8 sections (incl. `transport-loop`, both Hively repeat sections, failure banner/stays, `prep-stability`, `oda-boot`) with the gain schedule armed on every load, and a clean console.

## 2026-11-11: A2 hundred-ninety-seventh slice — Hively finite repeats end to end

Status: **implemented; native matrix + full Svelte matrix + headless repeat evidence passed**. No persistence-default change and no Rust WASM rebuild (the browser engine decodes modules in m1, not in `libzci-web`). This slice closes the explicit Hively-repeat parity gap on both module paths plus the shell seam: AHX/HVL repeat counts now loop audibly under `?libzci-profile=1`, while tempo/pitch factors and ramping stay legacy-worklet behavior.

- C (`hively_context`): new `lz_hively_restart_tune` re-initializes live playback at the current subsong without touching the duration probe, mutes (wrapper-level, `InitSubsong`-safe), or interpolation — the same cheap primitive backward seeks already use. Ships in both the MSVC and Emscripten archives via the existing module-deps recipes.
- Native Rust (`hively.rs`): `LoopLimit(n)` control with `loop_limit` capability advertised; totals scale as single × (limit+1) with the OpenMPT 12 h unbounded cap; decode fills across loop boundaries via restart (position keeps counting); seeks map into loop index + intra-loop offset; explicit subsong changes reset the loop count but keep the setting; clearing the limit mid-play shrinks back to one pass. The no-loop path is a verbatim single-pass body, so default rendering is bit-identical. 5 new tests (exact triple-render frame counts on blank AHX+HVL, out-of-range rejection, loop seeks, mid-play clear, subsong reselect).
- Browser m1 (`modules_browser.cpp`): `loops` control for Hively with retained single total and scaled totals, position-derived loop tracking in the read fill-loop, and loop-base-aware seeks (identity without repeats). Capability flags flipped in `browser-providers.ts` and both Svelte workers (`playback.worker.ts`, `scan-probe.worker.ts`); the crude Repeat-limit button and the caps gate light up with no further changes.
- Shell seam (`libzci/module-player.ts`): Hively now sends the shared finite/infinite→16 loops mapping instead of the not-adopted warning; the compat-bridges repeat gap entry is removed (tempo/pitch stays).
- Prepared-bundle settings fix (found headless-proving this slice): bundles born after boot — every prepared bundle — never received module settings, so a prepared-then-committed module played provider defaults (silently dropping the repeat). `createBundle` now applies the live module row at creation, mirroring the existing stream/video rate calls; this also fixes legacy crossfades into modules. Pinned by a characterization test.
- Battery: `hively-ingest` / `hively-play` (paired settled Play clicks landing on the fresh AHX row), `hively-repeat-duration` (transport shows the doubled `00:03`), `hively-repeat-live` (player clock renders past the 1.92 s single end). The clock — not inspector Live — proves looped audio because checkpoint-sync stays silent by design while the legacy queue holds a different track.
- Deliberate limits: Hively tempo/pitch/ramping untouched (need mixer surgery, separate design); the crude m1.mjs gate is not extended (its harness is independently broken in this checkout — stale `src/generated` copy plus a vite fs.allow failure — and needs the debug CLI; the m1 C++ here is proven by the Svelte battery instead); the crude-native "no repeat control" label text is left alone; loop-boundary joins reuse the seek-grade restart primitive (continuous advance proven, click-level join measurement not claimed).

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5391; Rust 1.98.1/MSVC + Emscripten 4.0.10 per the recipes):

- `cargo test -p libzci-codecs --features modules`: green (9 Hively tests incl. the 5 new ones); `cargo fmt --check` clean; new code clippy-clean (the `-D warnings` failures are pre-existing lints in untouched `libzci` files under this newer clippy).
- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 345 files / 2,105 passed (incl. the new controller creation-settings test); `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (178 precache entries, 19,670.03 KiB).
- `npm run smoke:libzci-profile`: SMOKE PASS — all earlier sections plus `hively-ingest`, `hively-play (current → #6)`, `hively-repeat-duration`, `hively-repeat-live`, and a clean console.
- Round notes: two self-inflicted probe failures before the green run — (1) asserting the legacy slash time format while the player bar separates with a space (the feature had already worked), (2) back-to-back Play clicks without settling (the second is swallowed by the inspector `queueWorking` guard; the battery section settles each click). A scratch m1-level probe also proved totals double exactly (92160 → 184320 → 92160) before the shell sections were written; scratch files deleted.

## 2026-11-11: A2 hundred-ninety-sixth slice — core-driven transport prepares the next occurrence

Status: **implemented; full matrix + headless prepared-source evidence passed**. No persistence-default, Rust, or generated-WASM change (Svelte + `scripts/` only; navigation/removal/position/failure/pause/step paths untouched — the commit handoff reuses their behavior). This slice starts the A2e prepared-source work with single-realm means: while the transport holds core-driven content, the next core occurrence stages into the prepared bundle ahead of `Ended`, and the executor commits it instead of paying a full reload cycle.

- Queue snapshot rows carry their core source reference (`source`, null for unknown keys; the validated input already had it — the view just dropped it). Expectation updates in the snapshot and facade suites; no producer logic changed.
- New `src/lib/services/core-transport-prep.ts` (main realm only, beside the executor): follows the core observation and, while transport holds a core-driven track, prepares the next occurrence — first live up-next entry, else the linear successor, wrapping only on repeat-all (repeat-one and exhausted tails prepare nothing). Files resolve through the existing `CoreSourceRegistry` (unavailable → warn-and-skip; the advance falls back to the load path with its failure policy), kinds infer from the display path (unclassified/images skip), and one preparation runs per queue key (revision + order + current + up-next + repeat) so checkpoint publishes reuse the ready bundle and failures retry only after a real queue change. Rapid navigations supersede through `prepareNext` replacement; the ingest-share nudge retries once foreign files land. 12 tests (resolution matrix + pipeline + nudge + stop).
- Executor (`core-transport-playback.ts`): zero-position loads commit a ready prepared bundle for the incoming occurrence id and skip the reload; restored positions bypass (prepared bundles start at zero) and commit failures fall back to the load path. 4 new tests (commit-takes-precedence, position bypass, false/throw fallback). No controller changes (`prepareNext`/`commitPrepared`/`hasPreparedTrack` already covered it).
- Battery: new `prep-stability` section (rapid Previous/Next/Previous across two corrupt occurrences with preparation armed — converges on the last selection, error banner holds, no `Ended` race by construction). Every earlier advance section ran with preparation armed, so the commit path executed in production on each `core-advance`.
- Deliberate limits: this is prepared-bundle switching, not sample-accurate core gapless (stays future work — no join measurement is claimed); the differential commit-vs-load timing is not asserted headless (both paths converge to the same outcome; units pin the logic). Removal/clear of a prepared occurrence needs no invalidation (stale bundles are unreachable behind the id gate and replaced on next prepare, matching legacy behavior).

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5365):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 345 files / 2,105 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (178 precache entries, 19,669.08 KiB).
- `npm run smoke:libzci-profile`: SMOKE PASS — all round-8 sections plus `prep-stability (rapid Previous/Next/Previous converges at #6, error holds)`, and a clean console.
- Play-count negative result (same round, scratch probe since deleted): the legacy play-count tracker cannot accrue core-driven plays pre-cutover — seeded threshold 1 s, real transport motion (`Live 0s → 1.9s`), yet library counts stay 0 across warm replays. The tracker matches by identity against the *legacy* library, which is empty in flag mode (inspector adds land in the core catalog), so nothing ever matches; transport-link engine snapshots do carry `play_counts`, but there is no core command to post them to. Play-count sync stays blocked on the A2c library cutover — no hack was built.
- Round note: green first try with zero retries — no flakes this round.

## 2026-11-11: A2 hundred-ninety-fifth slice attempt — core→legacy settings sync parked on a multi-realm write race (reverted)

Status: **proven-negative; fully reverted to the 194th-slice tree**. No code change ships: the reverse bridge (`core-settings-sync.ts`, 18 unit tests), the `queueStore.setRepeatMode` setter, the `liveLegacySettingsSources` export, the `main.ts` wiring, and four battery reverse sections were all built, unit-proven, and headless-proven in isolation — then the full battery exposed a genuine architectural race, traced to root cause with bridge instrumentation, and the slice was reverted instead of shipped. No persistence-default, Rust, or generated-WASM change at any point.

- Symptom: in full-battery context (catalog entries + core queue rows + transport history), the inspector `Toggle shuffle` post resolves with no error and `queueWorking` clears, yet the `Shuffle on` fact never renders (60 s timeout, zero page/console errors on both documents). The same toggle on the same binary passes on a pristine profile (minimal probe: inspector fact flips and the main shuffle button follows).
- Trace (temporary main-realm bridge logging, since removed): main observed the toggled row `{"shuffle":true,...,"volume":1,...}`, then ~200 ms later observed a revert row `{"shuffle":false,...,"volume":0.85,...}` — the stale legacy mix. Mechanism: main's reverse apply writes legacy stores → `playbackSettings` (and friends) broadcast cross-window → the options realm's *forward* bridge (`legacy-settings-sync`, still wired in options) fires on the sync arrival and posts a full-row mix built from stale options-legacy (`shuffle:false`, volume `0.85`) → the worker applies posts in arrival order, so the stale post reverts the toggle. Every post is valid, so nothing errors; the user's toggle silently vanishes.
- Verdict: dual full-row last-writer-wins writers (main-forward + options-forward + inspector-direct) plus laggy cross-window sync cannot support a write-through reverse bridge. Salvage variants were worked through and rejected: touched-field-only reverse still leaves the main-forward echo regressing boot-diverged fields; delta-posts with base-at-schedule still lose to slow-relay arrival order; single-realm echo markers cannot cover options-side staleness; muting options-forward regresses options edits. A sound reverse needs per-field recency (post base revisions in the worker protocol) or edit provenance in the stores, or per-component facades that post intents directly instead of full rows — all beyond one slice. Related product wart found along the way: fresh-profile rest state diverges (core `volume:1` vs legacy `0.85`, core ReplayGain `off` vs legacy `track`), so any naive reverse would also audibly yank volume/ReplayGain on the first unrelated core edit.
- Constraint for the A2f shell cutover: keep settings convergence to the forward direction (legacy→core, one writer per realm with dedupe) plus inspector-direct posts until the protocol/provenance work lands. Single-realm transport-adjacent work (no cross-realm writes) is unaffected — that is where the next slices should stay.
- Round note: five consecutive full-context toggle stalls (three battery runs at `add-to-library`/`core-advance`/`settings-shuffle` plus the pre-existing flake family, then four failing minimal probes) against one passing probe on identical code preceded the instrumented run that proved the race — flake-chasing without the bridge trace would have wasted the round. The `queueStore.setRepeatMode` setter stays a good idea for whoever needs deterministic repeat writes next; it was reverted with the rest to keep the tree clean.

## 2026-11-10: A2 hundred-ninety-fourth slice — PlayerControls step works for core-driven, inspector Previous/Next and Oda boot proven headless

Status: **implemented; full matrix + headless step/order/Oda evidence passed**. No persistence-default, Rust, or generated-WASM change (Svelte + `scripts/` only; removal/position/failure/pause paths untouched). This slice closes the shell-cutover step gap and proves the remaining queue-console navigation plus Oda boot headless.

- Transport facade (`playback-commands.ts`): `stepTrack` routes to core Previous/Next when the controller holds a core-driven track — even when stale legacy queue state still thinks something is playing (e.g. after the transport switched to core-driven via executor materialization while legacy `playingTrack` lingered). Previous carries live transport time so core applies its own restart-vs-step policy; Next is position-free. `pause`/`play`/`stop`/`seek` fallbacks reordered to prefer transport truth the same way (fixes the round-3 pause proof racing legacy state). `playback-commands-core.test.ts` grows to 7 tests (adds both step directions plus stale-legacy-wins-core regression).
- Battery: `failure-previous`/`failure-next` (inspector Previous/Next move current between two corrupt occurrences while transport holds error — stable, no Ended race), `failure-bar-previous`/`failure-bar-next` (PlayerControls Previous/Next do the same via the facade — proves the fix headless), and `oda-boot` (Oda shell renders via deeplink on the same profile). Corrupt-ingest now stages two probes so the pair exists.
- Round note: one fresh-port run flaked at pre-existing `add-to-library`; a second went green first try with zero code changes. Two earlier diagnostic runs confirmed the bug (PlayerControls step silently did nothing for core-driven when legacy state lingered) and the fix (marker now moves).

## 2026-11-10: A2 hundred-ninety-third slice — transport actions work for core-driven playback, queue order-only proofs headless

Status: **implemented; full matrix + headless pause/order evidence passed**. No persistence-default, Rust, or generated-WASM change (Svelte + `scripts/` only; navigation/removal/position/failure paths untouched). This slice closes two shell-cutover gaps: PlayerControls can now pause/play/stop/seek core-driven transport (previously silently ignored without a legacy playing track), and the remaining queue-console order actions are proven headless with current-stability guards.

- Transport facade (`playback-commands.ts`): `pause`/`stop`/`seek` fall back to `playerController` when legacy has nothing playing but the controller holds a core-driven track (`isCoreDrivenTrackId`); `play` resumes paused core-driven transport instead of starting the legacy queue. New `playback-commands-core.test.ts` pins all four fallbacks plus the neither-legacy-nor-core no-op (4 tests).
- Battery: `transport-pause` (main Pause freezes core-driven playback, Play appears) plus `queue-queue-next` (Up next shows staged id, current holds), `queue-clear-queued` (Up next gone, current holds), `queue-shuffle` (occurrence set and current preserved through order randomize), `queue-clear` (queue emptied) and `queue-reingest` (2 occurrences restored for the settings/transport/failure sections below). Previous/Next navigation proof deferred: proving it headless with 2 s fixtures races Ended auto-advance (needs stop-after or a longer-fixture choreography — see the log).
- Round note: three fresh-port runs flaked at pre-existing steps (`add-to-library`, `queue-ingest-more`, `queue-replay`/`core-advance`) before reaching the new sections; a fourth went green first try with zero code changes. Two earlier attempts also proved Previous works (`current #2 → #1`) but Next consistently timed out while transport played 2 s fixtures — the auto-advance race above, not a product regression in Next itself (unit navigation maps still pass).

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5311):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 344 files / 2,086 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (178 precache entries, 19,666.43 KiB).
- `npm run smoke:libzci-profile`: SMOKE PASS — all round-8 sections plus `transport-pause`, `queue-queue-next`, `queue-clear-queued`, `queue-shuffle`, `queue-clear`, `queue-reingest`, and a clean console.

## 2026-11-10: A2 hundred-ninety-second slice — transport failures stay visible in the banner

Status: **implemented; full matrix + headless banner evidence passed**. No persistence-default, Rust, or generated-WASM change (Svelte + `scripts/` only; navigation/removal/position paths untouched). This slice closes the transport error-visibility gap left open since the failure-policy slice: load failures now render in the main `aside.error-banner` and persist while the failed current holds, instead of being cleared by a second loading.

- Root cause (two layers, both Svelte-side — the earlier "pre-existing App-level" note was wrong). (1) Executor: after a restore/build/load failure, `lastExecuted` stayed unset, so a later ingest-share `recheck` re-executed the same doomed occurrence; the retry's fresh loading publish cleared the just-reported error before it ever rendered. (2) Players: after a failed stream/module load, the shared engine link kept emitting loading snapshots that overwrote the reported error (no staleness guard — the module player already carried a load token for patterns/restores, the stream player carried none).
- Executor (`core-transport-playback.ts`): a `failed` set marks occurrences that reported; `execute` clears it on explicit navigation (user asked again), `recheck` skips failed occurrences (share-nudges retry only missing files, never doomed loads), removals/rebinds clear it. 2 new tests (no retry on share-nudge; retry on explicit navigation away and back).
- Players (`libzci/stream-player.ts`, `libzci/module-player.ts`): a `#lastState` gate ignores engine loading ticks while in error; explicit new loads (which publish loading directly) and non-loading engine states (playing/paused/ended recovery) still flow. No new player unit tests (engine-link mocking lives in the battery); existing suites still pass.
- Battery: new `failure-banner` (assert `aside.error-banner` renders after the corrupt load reports) and `failure-banner-stays` (assert it persists while the failed current holds — fails before this slice, passes after) sections. The earlier console-warning assertions stay as the reporting-path proof.
- Deliberately out of scope: profile `sync_playback` (Rust-side).

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5285):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 343 files / 2,082 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (178 precache entries, 19,666.14 KiB).
- `npm run smoke:libzci-profile`: SMOKE PASS — all round-7 sections plus `queue-restart`, `queue-seek-forward`, `failure-banner (banner renders on load failure)` and `failure-banner-stays (banner persists while failed current holds)`, and a clean console.
- Round note: one fresh-port run flaked at the pre-existing `queue-checkpoint` Live wait (same worker-warmup/port-reuse flakiness as the prior round); a second fresh-port re-run went green first try with zero code changes. Minimal headless probes (since deleted) confirmed the bug pre-fix (status stuck at loading/null with the report warning fired but no banner) and the publish-trace post-fix (error reported through the runtime forward, banner renders).

## 2026-11-10: A2 hundred-ninety-first slice — core position intents drive transport both directions

Status: **implemented; full matrix + headless forward-seek evidence passed**. No persistence-default, Rust, or generated-WASM change (Svelte + `scripts/` only; navigation/removal/failure paths untouched). This slice closes the last checkpoint-direction gap from the reset slice: manual core checkpoints away from zero now seek the core-driven transport there, while checkpoint-sync echoes stay silent so the two directions converge instead of fighting.

- Executor: same-occurrence forward jumps on the executed occurrence with the core-driven track still on transport seek it there only when they move live transport beyond `CORE_TRANSPORT_FOLLOW_THRESHOLD_SECONDS` (0.75 s). Resets keep their absolute 0.5 s gate; echoes land within threshold of live transport and stay silent; tiny nudges within threshold stay transport-local by design. 3 new tests (seeks on manual forward jumps; silence on echoes, tiny nudges, moved-on transport, and null transport position) plus 2 expectation updates (reset echo now pins live transport).
- Battery: new `queue-seek-forward` section (checkpoint the ended zeroed track to one, assert main at `00:01` — stable ended-at-one, so no race by construction, mirroring the restart proof).
- Deliberately out of scope: profile `sync_playback` (Rust-side), the error-banner render gap (pre-existing App-level, unchanged).

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5255):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 343 files / 2,080 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (178 precache entries, 19,665.81 KiB).
- `npm run smoke:libzci-profile`: SMOKE PASS — all round-6 sections plus `queue-restart (transport back at 00:00)` and `queue-seek-forward (transport forward to 00:01)`, and a clean console.
- Round note: two earlier runs on the default port flaked at unrelated pre-existing steps (`queue-checkpoint` Live wait, then `add-to-library`); a fresh-port re-run went green first try with zero code changes — pre-existing worker-warmup/port-reuse flakiness, not a product regression (see the log).

## 2026-11-10: A2 hundred-ninetieth slice — core position resets restart the transport

Status: **implemented; full matrix + headless restart evidence passed**. No persistence-default, Rust, or generated-WASM change (Svelte + `scripts/` only; success paths untouched). This slice closes the last executor follow-through gap from the removal slice: a core position reset to ~zero on the executed occurrence (Previous-policy restarts, manual checkpoints to zero, restore-at-zero) now seeks the core-driven transport there, while forward jumps stay transport-local so the two checkpoint directions cannot fight.

- Executor: the baseline tracks queue position; a strict core decrease to under `CORE_TRANSPORT_RESET_SECONDS` (0.5 s) on the executed occurrence with the core-driven track still on transport seeks it there. Smooth checkpoint-sync motion never decreases, fresh loads sit at zero, occurrence changes take the navigation path, and null currents skip — each pinned by tests (seeks on the reset edge; silence on rises, stable zeros, moved-on transport, null current, and navigation-takes-precedence).
- Battery: new `queue-restart` section (checkpoint the ended advanced track to zero, assert main back at `00:00` — stable ended-at-zero, so no race by construction; also covers the Previous-restart rule, which shares the reset signature but cannot trigger on 2 s fixtures at the default 3 s threshold).
- Deliberately out of scope: forward position jumps (transport-local; future work with longer fixtures), profile `sync_playback` (Rust-side), the error-banner render gap (pre-existing App-level, unchanged).

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5248):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 343 files / 2,077 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (178 precache entries, 19,665.30 KiB).
- `npm run smoke:libzci-profile`: SMOKE PASS — all round-5 sections plus `queue-restart (transport back at 00:00)`, and a clean console.

## 2026-11-10: A2 hundred-eighty-ninth slice — core transport failure policy

Status: **implemented; full matrix + headless failure evidence passed**. No persistence-default, Rust, or generated-WASM change (Svelte + `scripts/` only; success paths byte-identical — only failure handling changed). This slice closes the transport feature's error UX: executor restore/build/load failures (including hung loads) now report on the transport instead of stalling silently, and nothing advances or unloads past a failure.

- New `src/lib/utils/async.ts` `withTimeout` (race with a clearing timer; late settlement stays handled so it never surfaces as unhandled rejection), with 5 tests.
- Executor: every failure path reports `Could not play occurrence #N: <detail>` through an injected `reportTransportError` (default `playerController.reportError`, mirroring legacy playTrack) and stays — no auto-advance past bad files, no unload of a still-current occurrence; later navigation or share-nudges retry. Loads race a 30 s budget (`loadTimeoutMs`, injectable) so a hung engine link reports instead of wedging the tail forever. 3 new tests (restore/load/timeout reporting plus retry-after-failure).
- Ended bridge: advance posts race the same 30 s budget warn-and-release (no report — the transport sits ended honestly and a report would loop against re-armed Ended snapshots). 1 new test.
- Battery: new `failure-ingest` / `failure-play` / `failure-report` / `failure-stays` sections (ingest text bytes as `.mp3`, play the last row, assert the marker moved, the load-failure report fired, and the marker holds 5 s later). The engine rejects the file fast (`No provider claimed this File`); a hang would take the same path through the timeout.
- Two findings kept for the record. (1) The error banner (`aside.error-banner`) never renders for these failures — verified down to the status store (which does carry the errors through the runtime forward) and on the pure legacy path with no flag involved, so it is a pre-existing App-level issue, not a transport/flag regression; the battery asserts the reporting path firing instead. (2) One battery run stalled early on worker warmup under a leaked preview server from earlier runs; reaped and green on re-run — `taskkill` cleanup of shell-spawned `npx` trees stays unreliable, so verify ports before heavy runs.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5248):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 343 files / 2,075 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (178 precache entries, 19,664.97 KiB).
- `npm run smoke:libzci-profile`: SMOKE PASS — all round-4 sections plus `failure-ingest`, `failure-play (current → #4)`, `failure-report (load failure reported, nothing advances)`, `failure-stays (current holds at #4)`, and a clean console.

## 2026-11-10: A2 hundred-eighty-eighth slice — core-driven transport unloads on removal

Status: **implemented; full matrix + headless play-through evidence passed**. No persistence-default, Rust, or generated-WASM change (Svelte + `scripts/` only; legacy-only playback untouched — the unload path only fires for core-driven transport content). This slice completes the membership story: ingest-selects stay silent, navigation plays, and now removal of the played occurrence stops the transport instead of leaving stale audio (or a stale pending load) behind.

- `core-transport-playback.ts` tracks the queued occurrence set in its baseline: when queued ids disappear and the executed (or in-flight) occurrence is among them while the transport still holds its core-driven track, it invalidates the flight (`wanted = null`, so the controller's operation sequence also aborts a mid-flight load) and unloads — mirroring legacy removal of the playing track. Removals that leave transport on other content stay silent. 5 new tests (unload on executed-removal, silence on non-playing removal and moved-on transport, in-flight drop, clear-all unload).
- Battery: new `queue-remove-stop` + `transport-quiet` + `queue-replay` sections (remove the playing row, assert marker-gone and a stable main transport, re-play row one so the later advance asserts movement from a known row). Two battery-only defects found proving them: the `~ ul.library-rows` locator also matches the library/groups lists (the first Remove click removed a library entry — now scoped to the current row), and the advance baseline must pin the replayed row (a post-loop capture races the 2s fixtures).
- Round lesson (environmental, kept for the record): this slice's battery proof needed four runs. The mechanism was never at fault — a scratch probe unloaded instantly on the first try — but 2s fixtures plus headless relay timing make main-side assertions racy (an advance can complete between baseline capture and click; a stale view can miss the unload window). The committed choreography removes the current row right after motion proves it on transport, replays row one, and only then asserts the advance. Also reaped eight leaked `vite preview` trees from earlier runs (their `taskkill` cleanup is unreliable for shell-spawned `npx`); the pre-existing `:5199` preview was caught in that cleanup and restarted as an equivalent.
- Known limits (open): previous-restart seek follow (same-occurrence position resets stay transport-local), profile `sync_playback` (Rust-side).

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5248):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 342 files / 2,067 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (178 precache entries, 19,664.42 KiB).
- `npm run smoke:libzci-profile`: SMOKE PASS — `queue-play (current → #2)`, `core-loop`, `queue-remove-stop`, `transport-quiet (main transport stable at 00:00 00:00)`, `queue-replay (current → #1)`, `core-advance (current #1 → #2)`, checkpoint/move/settings, the legacy loop, and a clean console.

## 2026-11-10: A2 hundred-eighty-seventh slice — core owns the Ended advance

Status: **implemented; full matrix + headless play-through evidence passed**. No persistence-default, Rust, or generated-WASM change (Svelte + `scripts/` only; legacy-only playback is byte-identical — the yield keys on the new core-driven id form). This slice closes the advance half of the transport loop: a core-driven queue now plays through end to end headless with zero legacy touches.

- Legacy `handleTrackEnded` yields core-driven Ended outcomes while the flag is live: tracks the executor materialized (`libzci-occurrence-*`, now a shared `CORE_DRIVEN_TRACK_ID_PREFIX` + `isCoreDrivenTrackId` helper in the track adapter) skip the legacy resolve-next path — which falls through to the first legacy track for unknown ids and would hijack playback into the wrong queue. Stop-after/loop/advance for these tracks belong to the new bridge; every other Ended path is untouched.
- New `src/lib/services/core-ended-advance.ts` (main realm only): on transport `ended` for a core-driven track with the flag live, A-B loop wraps and stop-after-current pauses at zero with the flag cleared (both mirroring legacy, both unit-pinned), otherwise a single `next(ended:true)` advances the core queue once per occurrence behind the checkpoint display-path match gate. Repeat-one replays via seek + play (the executor stays silent on unchanged occurrences); an exhausted queue is a silent no-op that leaves transport ended; the guard re-arms off-`ended`. 8 tests.
- Battery: new `core-advance` section plus deterministic play choreography (second ingest up front, paired Play clicks settling on row two, advance baseline pinned at the play assertion). The first version of the section timed out after 90s and the failure analysis is worth keeping: with ~2s fixtures the whole play-through (play → end → advance → replay → end → stop) completes in ~5s, so a baseline captured after the fact waits on an advance that already happened. No product bug — the same run's inspector showed the advanced marker with a frozen end-of-queue position.
- Headless limits found while proving this (pre-existing, outside this slice): cold-start first-play stalls at `00:00` with the legacy queue emptying ~15s later (reproduced with and without the flag — a legacy warmup/eject path that deserves its own debugging session), and headless audio stalls pre-`Ended` on cold pipelines (the warm battery play-through reaches `Ended` fine).

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5248):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 342 files / 2,062 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (178 precache entries, 19,663.99 KiB).
- `npm run smoke:libzci-profile`: SMOKE PASS — `queue-play (current → #2)`, `core-loop (Live 0s → 1.4s)`, `core-advance (current #2 → #3)`, then checkpoint/move/settings, the legacy loop, and a clean console.

## 2026-11-10: A2 hundred-eighty-sixth slice — core navigation plays on the main transport

Status: **implemented; full matrix + headless loop evidence passed**. No persistence-default, Rust, or generated-WASM change (Svelte + `scripts/` only; old stores stay the truth, legacy behavior unchanged when the flag is off). This slice closes the play half of the transport loop: the inspector queue is now a working remote control — explicit core Play/Next/Previous materializes into audible main-window transport, and its checkpoints flow back into the core load.

- New `src/lib/services/core-transport-playback.ts` (main realm only, beside the checkpoint bridge): follows the core current occurrence and, on navigation-only changes (current moves with the row count unchanged — Play/Next/Previous plus repeat-all wraps), executes the pinned restore→adapter chain (`runRestoreFlow`, then `buildTrackItemForPlayback` into `playerController.load` with autoplay) from any realm. Deliberate gates, all unit-pinned: no boot blast (subscribe baselines), ingest auto-select/removal/clear stay silent (membership changes never hijack or stop transport), unresolvable plans and restore failures warn-and-skip, overlapping navigations serialize with supersede-drop. 6 tests.
- New `src/lib/services/ingest-share.ts` (main realm listener): successful core ingests broadcast `{request, files}` over a `BroadcastChannel`, and foreign batches register into the local `CoreSourceRegistry` under the deterministic worker keys plus nudge the executor recheck (covers snapshots that arrive before the files). Best-effort and validated (request/file bounds, malformed warn-and-skip, idempotent by key). 4 tests. Wired in `main.ts`; the inspector Ingest input shares after success.
- Seams: the `play` restore plan now carries `displayPath`/`extension`/`kind` (already computed, previously dropped — the executor needs them for the track adapter), and the ingest result exposes its worker `request` id for key derivation. Expectation updates in `restore-flow`, `ingest-sources`, `document-tick`, and `flagged-restore` suites; no producer logic changed.
- Battery: new `core-loop` section proves the half with zero legacy interaction (inspector Play → `Live 0s` → `1.9s` on real muted playback before any file input or playback button is touched); the legacy `transport-loop` still proves the checkpoint half after it.
- Known limits (documented in code, open A2f work): removal of the core-driven track does not stop transport, previous-restart on the same occurrence does not seek, and profile `sync_playback` still needs same-instance engine access (Rust-side follow-up, needs its own rebuild request).

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5248):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 341 files / 2,053 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (178 precache entries, 19,662.57 KiB).
- `npm run smoke:libzci-profile`: SMOKE PASS — all round-1 sections plus `core-loop (Live 0s → 1.9s)` with no legacy touches, then the legacy loop and a clean console.
- Probe notes: two dependent suites (`document-tick`, `flagged-restore`) asserted the old plan shape and were updated in the same slice; the first full-matrix run caught them, clean on re-run with no other changes.

## 2026-11-10: A2 hundred-eighty-fifth slice — permanent headless smoke battery

Status: **implemented; build + headless battery evidence passed**. No transport, persistence-default, or audio change (new `scripts/` gate only; no `src/`, Rust, or generated-WASM changes, so the check/test/quality matrix is unaffected — see evidence). This slice retires the throwaway scratch probes: one `npm run smoke:libzci-profile` now drives the whole flag-gated inspector plus the full transport→core loop headless.

- New `scripts/smoke-libzci-profile.mjs` (plus the `smoke:libzci-profile` script in `package.json`): boots production `dist/` on a temp port with `?libzci-profile=1` (fresh temp profile, muted, autoplay-gesture lifted) and asserts boot, all six inspector consoles, a snapshot-readiness gate, catalog add (2 files) + search/sort/remove, details bookmarks, the artists group rollup, queue ingest/play/manual-checkpoint/single-move, settings shuffle/volume, the legacy-playback→core `Live` loop, and zero page/console errors across both documents.
- Three real defects found while proving the battery itself: space-form CLI flags parsed as `PORT=1` (equals-form only), the snapshot-readiness race (the role publishes before the first queue/catalog facades arrive, so an immediate post lands in the error state — now gated on `rev \d+`), and empty-state waits matching the `.row-empty` placeholder (`Queue is empty` passed the ingest wait instantly — both queue waits and the groups wait are now scoped to `li:not(.row-empty)`).
- Replaces the interrupted-round WIP (untracked, syntactically broken: a smashed Details line plus a duplicated add/remove block, completed here).

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5248):

- `node --check scripts/smoke-libzci-profile.mjs`: clean.
- `npm run build` passes (177 precache entries, 19,658.10 KiB).
- `npm run smoke:libzci-profile`: SMOKE PASS — boot, inspector, live, add-to-library, library-browse, library-remove, details, groups, queue-ingest (1 occurrence), queue-play (current), queue-checkpoint (Live 1s), queue-move (head pair flips), settings-shuffle (on), settings-volume (0.5), transport-loop (`Live 0s` → `1.9s` on real muted playback), console clean.
- No `src/` changes, so `npm run check` / `npm test` / quality gates are unaffected by this slice (last full matrix: 339 files / 2,043 passed on the 184th slice).

## 2026-11-10: A2 hundred-eighty-fourth slice — checkpoint path fallback plus headless full-loop proof

Status: **implemented; full matrix + headless full-loop evidence passed**. No transport, persistence-default, or audio change (one gate fix in the existing observer; old stores stay the truth). This slice unblocks transport verification headless: the same scratch run that proves the checkpoint loop also proves real files play headless (muted) when the autoplay gesture requirement is lifted.

- The path-match gate now uses the canonical display identity (`track.path ?? track.name`), matching the queue reference builder: plain picked files carry no folder path, so every real file failed the gate and nothing ever posted. 1 new unit test (name fallback when path is missing).
- Headless evidence (scratch Helium scripts, deleted after; server reaped): with `--autoplay-policy=no-user-gesture-required`, AudioContext runs headless at 48 kHz, a picked Opus file ingests into the legacy queue, and clicking its row plus Play advances the timeline to end-of-track (`00:00/00:00` → `00:02/00:02`) with zero worker-spawn or page/console errors. Full loop on the same profile: the same fixture ingested into core (`Added 1`), core Play plus legacy Play on the matching file, then the inspector `Live:` readout moves `0s` → `1.9s` — the first end-to-end transport→core position proof, live in a browser. SMOKE PASS. This supersedes the round-143 stall note for the autoplay-gated part of the boundary (materialization itself was never the blocker here).
- Probe note: the first full-loop attempt held at `0s`, which exposed the path bug above (plain picks have `path: undefined`); fixed and re-proven in the same round.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5247):

- `npm run check`: 0 errors, 0 warnings; `npm run i18n:validate` passes.
- `npm test`: 339 files / 2,043 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (177 precache entries, 19,658.10 KiB).
- Headless Helium full-loop probe: LOOP PASS (real playback advances headless, core position follows `0s` → `1.9s`, zero page/console errors).

## 2026-11-10: A2 hundred-eighty-third slice — checkpoint event edges (seek jumps, unload finals)

Status: **implemented; full matrix + headless edge evidence passed**. No transport, persistence-default, or audio change (same flag-gated observer, same queue channel; the Ended advance stays with legacy). This slice completes the checkpoint half of the transport loop: seeks no longer wait out the throttle, and unloads no longer drop the tail position.

- `transport-checkpoint-sync.ts` gains same-track seek-jump bypasses (>5 s jumps post at once) and one-shot unload/track-switch finals (last known position posts when the core current still matches it, then is forgotten; diverged finals stay silent). 3 new tests (bypass, unload final + one-shot silence, switch final + divergence silence). No entry-point, UI, or i18n changes.
- Headless evidence (scratch Helium script, deleted after; server reaped): ingest 2 fixtures, `Live: 0s` holds across 6 s idle with zero page/console errors — the gate stays silent with no transport, as designed; the post path (progress, bypass, finals) is unit-proven. SMOKE PASS with the same headless limit as the 181st slice (no audio → no motion; headed proof of live movement remains open).
- Full-matrix note: one unrelated network-sensitive integration test failed under parallel load; green on the clean re-run with no code changed.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5245):

- `npm run check`: 0 errors, 0 warnings; `npm run i18n:validate` passes.
- `npm test`: 339 files / 2,042 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (177 precache entries, 19,658.10 KiB).
- Headless Helium checkpoint-edge probe: EDGE PASS (silent when idle, zero page/console errors).

## 2026-11-10: A2 hundred-eighty-second slice — queue reorder completes the queue command set

Status: **implemented; full matrix + headless reorder evidence passed**. No transport, persistence-default, or audio change (one experiment-scoped order action over the existing queue channel; old stores stay the truth). This slice wires the last unwired queue command: single-occurrence `move` now has a live caller, so every `QueueCommand` kind has a pinned posting path.

- `flagged-queue.ts` gains `moveFlaggedOccurrence(occurrence, index)` through the pinned order-edit composer (plus a doc-line fix), with off-reject and post-shape/rejection tests. The inspector queue rows gain Up/Down buttons (index-aware, clamped at the ends) with 2 new `en`/`tr` strings (parity kept, askew untouched). No new seam (existing composer + channel); boundary gate green.
- Headless evidence (scratch Helium script, deleted after; server reaped): ingest 3 fixtures → queue order `[1,2,3]`; the first row's `Move down` flips it live to `[2,1,3]`; zero page/console errors. SMOKE PASS.
- Probe note: the round opened with a corrupted-file scare during a scripted multi-line splice (anchor drift under mixed line endings); restored from git and redid the edits with the single-line edit tool, which preserves the CRLF working copy — verified byte-level afterwards.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5244):

- `npm run check`: 0 errors, 0 warnings; `npm run i18n:validate` passes.
- `npm test`: 339 files / 2,039 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (177 precache entries, 19,657.81 KiB).
- Headless Helium reorder probe: MOVE PASS (order flips live, zero page/console errors).
## 2026-11-10: A2 hundred-eighty-first slice — live transport position syncs into the core queue load


Status: **implemented; full matrix + headless checkpoint evidence passed**. No transport, persistence-default, or audio change (additive flag-gated observer over the existing queue `checkpoint` channel; the Ended advance stays with the legacy controller and no legacy behavior changes when the flag is off). This slice starts the A2f transport cutover: the main-window transport now reports its timeline into the durable core position.

- `queue-snapshot.ts` rows carry `displayPath` (core source path, else the source key) with mapper + facade expectation updates. New `src/lib/services/transport-checkpoint-sync.ts` (outside `libzci/` on purpose): subscribes the player-controller transport snapshot + current track, and while a flagged binding is live posts throttled (2 s, trailing-edge) `checkpoint` commands through `executeOwnerCommand`. Safety gates, all unit-pinned: transport must be `playing`/`paused` on a real track, the core current row's display path must equal the legacy track path (diverged queues stay silent instead of corrupting restore positions), positions must be finite, failures warn-and-skip, stop drops a pending push. 7 tests (off-noop, idle/missing skip, divergence skip, post+throttle, coalescing, subsong passthrough, invalid skip, pending-drop). Wired once in the main realm (options has no transport). The inspector queue console shows a live `Live: Ns` readout.
- Headless evidence (scratch Helium script, deleted after; server reaped): main `?libzci-profile=1` boots, inspector ingests 2 fixtures (`Added 2`), the `Live:` readout renders `0s` and holds `0s` across 6 s idle with zero page/console errors — the gate stays silent with no playing transport, as designed. The post path itself is unit-proven (matched post, throttle windows, trailing coalescing, divergent-queue refusal). SMOKE PASS with the honest headless limit noted: audio cannot advance headless (pre-existing shell materialization boundary), so live position movement awaits headed proof. Probe note: the first attempt timed out on the ingest settle (environmental flake family), clean on re-run.
- Full-matrix note: one run showed 7 failures in an unrelated network-sensitive integration test under parallel load (the boundary gate included); everything passes on the clean re-run with no code changed (338→339 files as the new suites landed).

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5243):

- `npm run check`: 0 errors, 0 warnings; `npm run i18n:validate` passes.
- `npm test`: 339 files / 2,038 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (177 precache entries, 19,656.96 KiB).
- Headless Helium checkpoint probe: GATE PASS (wiring live, silent when idle, zero page/console errors).
## 2026-11-10: A2 hundred-eightieth slice — harden the legacy settings bridge (controller transport source + debounce)

Status: **implemented; full matrix + headless bridge evidence passed**. No transport, persistence-default, or audio change (same flag-gated bridge, same channels; legacy behavior unchanged when the flag is off). This slice completes the 179th-slice bridge: mute now syncs, and slider drags no longer post per tick.

- `legacy-settings-sync.ts` now reads volume/mute from the single player-controller transport snapshot (the effective UI state — this also wires legacy mute, which has no persisted store, replacing the core-mute carry-through) and trailing-edge debounces pushes (default 200 ms, injectable): rapid edits coalesce into one post while discrete toggles land within the same bound; stop drops a pending push. 7 tests on faked sources/bindings (read, off-noop, no-boot-push, post+dedupe+stop, mute carry, coalescing, pending-drop, invalid skip). No entry-point or UI changes.
- Headless evidence (scratch Helium script, deleted after; server reaped): main `?libzci-profile=1` boots, inspector Settings console reads `Shuffle off`; the main window's legacy `Enable shuffle` flips the core row live to `Shuffle on`, and the legacy `Mute` button flips it to `Mute on`; zero page/console errors. SMOKE PASS. Probe note: the first full-matrix run showed 5 timeout failures under machine load (transform 123 s vs the usual ~39 s); the boundary gate included — all green on the clean re-run (338 files / 2,031 passed), so no code changed for it.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5242):

- `npm run check`: 0 errors, 0 warnings; `npm run i18n:validate` passes.
- `npm test`: 338 files / 2,031 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (177 precache entries, 19,655.50 KiB).
- Headless Helium bridge probe: BRIDGE PASS (legacy shuffle + mute → core row live, zero page/console errors).
## 2026-11-10: A2 hundred-seventy-ninth slice — legacy settings edits sync into the live core row

Status: **implemented; full matrix + headless cutover evidence passed**. No transport, persistence-default, or audio change (additive flag-gated bridge over the existing settings-sync path; legacy behavior unchanged when the flag is off). This slice starts the A2f shell cutover for settings: the legacy editors stay the live UI while the core row becomes their durable projection.

- New `src/lib/services/legacy-settings-sync.ts` (outside `libzci/` on purpose — the boundary gate keeps legacy store imports out of the seams): `readLegacySettingsSnapshot` folds `queueStore` shuffle/repeat, `playbackSettings` restart/ReplayGain, `playerVolume`, and the `metadataSettings` threshold into a Svelte snapshot (mute carries the live core value through; rate stays shell-side), and `startLegacySettingsSync` subscribes all five sources, primes the `SettingsSync` deduper without posting (no boot push, no handoff clobber), serializes posts, and skips invalid snapshots with a warning. Wired once per realm in `src/main.ts` and `src/options/main.ts` right after the realm binding. 6 tests on faked sources/bindings (read, off-noop, no-boot-push, post+dedupe+stop, mute carry, invalid skip).
- Headless evidence (scratch Helium script, deleted after; server reaped): main `?libzci-profile=1` boots, inspector Settings console reads `Shuffle off`; clicking the main window's legacy `Enable shuffle` flips the core row live to `Shuffle on`; zero page/console errors. SMOKE PASS. Probe notes: the first preview launch died silently (re-launched as a tracked job); the scratch `waitForFunction` arg needed its arrow parameter fixed before the passing run.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5241):

- `npm run check`: 0 errors, 0 warnings; `npm run i18n:validate` passes.
- `npm test`: 338 files / 2,030 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (177 precache entries, 19,655.50 KiB — chunk graph reshaped by the shared settings seams, total size steady).
- Headless Helium cutover probe: SYNC PASS (legacy edit → core row live, zero page/console errors).
## 2026-11-10: A2 hundred-seventy-eighth slice — inspector library browser plus settings completion

Status: **implemented; full matrix + headless library-browser evidence passed**. No transport, persistence-default, or audio change (experiment-scoped reads/writes over the existing catalog-query, catalog-remove, and settings-row channels; old stores stay the truth). This slice completes the inspector consoles the settings slice left open.

- `flagged-settings.ts` gains `setFlaggedReplayGain(mode, preampDb)` and `setFlaggedPlayCountThreshold(seconds)` through a shared full-row poster (live row cloned, untouched fields carried through) with a new round-trip test plus off/unpublished/rejection cases. New `flagged-catalog-remove.ts` (`removeFlaggedMedia` via the pinned remove-batch splitter) with 3 tests. The catalog auto-query now runs the live search/collection/sort/direction/offset state (5-row pages); library rows show play counts and carry per-row Remove.
- The Settings console shows live ReplayGain (mode + preamp) and play-count threshold with set actions; the Library section gains search + collection/sort/direction controls, totals, pagination, and per-row Remove. 21 new `en`/`tr` strings (parity kept, askew untouched). Two libzci seams added, each with its test; boundary gate green.
- Headless evidence (scratch Helium script, deleted after; server reaped): add `lyrics.mp3` + `artwork.png` (`Added 2 of 2`); search narrows the Library to 1 entry; `Set ReplayGain` shows `album (-4 dB)` and `Set threshold` shows `45s`; removing one entry returns the total to 1; zero page/console errors. SMOKE PASS. Probe note: the scratch script's number-input indices were off by one (volume precedes preamp), fixed before the passing run.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5233):

- `npm run check`: 0 errors, 0 warnings; `npm run i18n:validate` passes.
- `npm test`: 337 files / 2,024 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (183 precache entries, 19,658.37 KiB).
- Headless Helium library-browser probe: LIBRARY PASS (search/remove/ReplayGain/threshold live, zero page/console errors).

## 2026-11-10: A2 hundred-seventy-seventh slice — stage picker files as catalog entries (add_files channel)

Status: **implemented; full matrix + headless add-to-library evidence passed**. No transport, persistence-default, or audio change (one worker channel plus experiment-scoped add action over the existing catalog path; old stores stay the truth). This slice closes the ingest-to-library loop: picker files become catalog entries without a managed scan.

- New 'add-files-request.ts' (upload validation: 1..256 genuine Files ≤1 GiB, empty-or-parallel file handles, verifyUnknown flag) with 3 tests. 'profile-protocol.ts' gains the 'add_files' channel (envelope 21→22) with validation + catalog-outcome result cases; 'owner-client.ts' gains 'addFiles(files, handles?, verifyUnknown?)' with a channel-shape test; 'forwarded-request.ts' forwards 'add_files' with round-trip + rejection tests. New 'catalog-add-files.ts' pins the worker-side probe → normalize → 'MediaInput' mapping (staged keys for handle-backed restorable sources, ephemeral keys otherwise, unknown-extension skip when verification is off, audio/module/image kinds) with 5 tests on faked deps. The owner worker handles 'add_files': wasm + pooled probing, core 'add' command, ephemeral filing for restores, handle completion, orphan recovery. New 'flagged-catalog-add.ts' ('addFlaggedFiles') with 4 tests on a validating fake.
- The inspector gains an Add to library section (file input, verify-unknown toggle, added-count result, library/roots refresh on success) with 4 new 'en'/'tr' strings (parity kept, askew untouched). Three libzci seams added, each with its test; boundary gate green.
- Headless evidence (scratch Helium script, deleted after; server reaped): main '?libzci-profile=1' boots (title 'izci', 'Add files'); the inspector Add to library section adds 'lyrics.mp3' + 'artwork.png' ('Added 2 of 2') and the Library section lists both entries (audio title 'M1 marked tone', image title 'artwork'); zero page/console errors. SMOKE PASS. Probe note: the options navigation hit the known 'net::ERR_ABORTED' background-throttle flake once (retry passed); the first assertion read file names but rows render normalized metadata titles, so the proof asserts row counts + the result label instead.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production 'dist/', temp port 5232):

- 'npm run check': 0 errors, 0 warnings; 'npm run i18n:validate' passes.
- 'npm test': 336 files / 2,020 passed; 'npm run test:quality-tools': 11 passed; 'npm run quality:architecture' exit 0.
- 'npm run build' passes (183 precache entries, 19,648.48 KiB).
- Headless Helium add-files probe: ADD PASS (probe → normalize → add → library rows, zero page/console errors).

## 2026-11-10: A2 hundred-seventy-sixth slice — core settings surface plus live settings console

Status: **implemented; full matrix + headless settings-toggle evidence passed**. No transport, persistence-default, or audio change (experiment-scoped settings observation plus inspector actions over the existing queue-channel paths; old stores stay the truth). This slice makes the durable core settings row visible and operable live.

- 'queue-snapshot.ts' now carries the validated core settings row ('settings?: CoreQueueSettings' optional for backward compatibility; 'view.settings' is the row or 'null'), with 'validateCoreQueueSettings' reusing the 'coreQueueSettingsForInput' bounds. 'settings-mapping.ts' gains the reverse 'coreSettingsToSvelte' mapper (Previous-restart sentinel '600' = disabled, unknown repeats fall back to 'off') so live toggles carry volume/mute/ReplayGain/play-count through unchanged. New 'flagged-settings.ts' ('setFlaggedVolume' / 'setFlaggedMute' / 'toggleFlaggedMute' via 'output-level-map', 'toggleFlaggedShuffle' / 'cycleFlaggedRepeat' / 'toggleFlaggedRestart' via 'settings-toggle-map' against the live row) with 5 tests on faked bindings; 'queue-snapshot'/'settings-mapping' suites gain settings round-trip and rejection cases (3 + 2 new tests).
- The inspector gains a Settings console (live Shuffle/Repeat/Volume/Mute/Restart-on-Previous rows, volume set plus mute/shuffle/repeat/restart actions, unpublished empty state) with 12 new 'en'/'tr' strings (parity kept, askew untouched). One libzci seam added, with its test; boundary gate green.
- Headless evidence (scratch Helium script, deleted after; server reaped): main '?libzci-profile=1' boots (title 'izci', 'Add files'); 'options.html?view=experimental&libzci-profile=1' renders the Settings console with live 'Shuffle off, Repeat off, Volume 1, Mute off, Restart on'; 'Toggle shuffle' flips 'off' to 'on' via the 'settings' queue-channel command; zero page/console errors. SMOKE PASS.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production 'dist/', temp port 5231):

- 'npm run check': 0 errors, 0 warnings; 'npm run i18n:validate' passes.
- 'npm test': 333 files / 2,005 passed; 'npm run test:quality-tools': 11 passed; 'npm run quality:architecture' exit 0.
- 'npm run build' passes (183 precache entries, 19,641.65 KiB).
- Headless Helium settings probe: SETTINGS PASS (live rows read, shuffle toggle flips, zero page/console errors).

## 2026-11-10: A2 hundred-seventy-fifth slice — checkpoint positions and queue clearing

Status: **implemented; full matrix + headless position-durability evidence passed**. No transport, persistence-default, or audio change (experiment-scoped commands over existing channels; old stores stay the truth). This slice makes core queue positions durable and observable.

- `flagged-queue.ts` gains `reportFlaggedPosition(positionSeconds, subsong?)` (event-edge checkpoint through `checkpoint-schedule.ts`) and `clearFlaggedQueueAll(order)` (remove-all replacement through the order-edit composer) with tests pinning shapes, validation rejections, and the empty-clear no-post path. The restore plan already carried `positionSeconds`; the inspector restore row now renders it (`Play {name} from {position}s`), and the queue console gains a checkpoint control plus a Clear queue button.
- Headless evidence (scratch Helium script, deleted after; server reaped): worker-direct leg ingested 2 generated WAVs, played occurrence 1, checkpointed 0.5 s — `restore` returned occurrence 1 at 0.5 s, and after terminating + reopening the worker on the same profile it still returned occurrence 1 at 0.5 s (OPFS/SQLite durability). UI leg on the app profile ingested 2 fixtures, played #1, checkpointed 1 s (`Play … from 1s` in the restore row), cleared the queue, and the empty queue persisted across reload. Zero page/console errors. Probe note: ephemeral ingests cannot restore after reload (registry gone → grant-and-retry), so durability was proved on the worker leg; the first-load evaluate-context loss from round 6 recurred once and the fresh-profile retry passed again.
- This is persistence-cutover groundwork: the core load now carries a durable reported position that the shell can read back after any restart.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5228):

- `npm run check`: 0 errors, 0 warnings; `npm run i18n:validate` passes.
- `npm test`: 332 files / 1,995 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (183 precache entries, 19,632.55 KiB).
- Headless Helium checkpoint probe: POSITION PASS (checkpoint → restore → reopen → same occurrence/position) + CLEAR PASS (empty persists), zero page/console errors.

## 2026-11-10: A2 hundred-seventy-fourth slice — groups rollups plus up-next queueing in the inspector

Status: **implemented; full matrix + headless groups/up-next evidence passed**. No transport, persistence-default, or audio change (experiment-scoped reads/writes over existing channels; old stores stay the truth). This slice wires the last catalog-browsing and queue intents with live callers.

- `flagged-queue.ts` gains `queueFlaggedNext` / `queueFlaggedNextBatch` / `clearFlaggedQueue` through the up-next composer (one `up_next` per occurrence, `clear_up_next` for the list); new `flagged-browse.ts` owns `queryFlaggedGroups(by, query)` through the catalog-browse composer. Tests pin off-reject, channel shapes, vacuous-batch rejection, group-by validation, and query validation (7 new tests across both files).
- The inspector gains a Groups section (artist/album/genre/kind rollups over `all`, empty-key fallback, empty/loading/error states) and up-next controls (per-row Queue next, live Up-next list with Clear queued). 9 new `en`/`tr` strings (parity green, askew untouched).
- Headless evidence (scratch Helium script, deleted after; server reaped): worker-direct OPFS scan of the m3 fixtures proved kind rollups `audio:1 image:1` (total 2) plus the empty-artist rollup, and the UI on the app profile queued `#2` (`Up next: #2`), Next moved `(current)` to #2 while consuming the queued entry, with nothing left to clear. Zero page/console errors. Probe note: the app page can drop the evaluate context around SW-takeover timing, so Part 1 retries once on a fresh throwaway profile (first attempt hit a destroyed context with no recorded navigation; the retry passed).

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5227):

- `npm run check`: 0 errors, 0 warnings; `npm run i18n:validate` passes.
- `npm test`: 332 files / 1,994 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (183 precache entries, 19,629.59 KiB).
- Headless Helium groups/up-next probe: GROUPS PASS (kind attribution, empty-artist rollup) + UPNEXT PASS (queue, consume-on-next, clear path, zero page/console errors).

## 2026-11-10: A2 hundred-seventy-third slice — details reads end to end in the inspector

Status: **implemented; full matrix + headless details evidence passed**. No transport, persistence-default, or audio change (experiment-scoped reads/writes over existing channels; old stores stay the truth). This slice wires the A2d details shell and proves every read.

- New `flagged-details.ts` (`queryFlaggedLyrics` / `queryFlaggedArtwork` / `queryFlaggedRendition(media, kind, maxEdge)` via the details-query composer, `queryFlaggedBookmarks` / `queryFlaggedImageSequence` via the entry-reads composer, `addFlaggedBookmark` / `removeFlaggedBookmark` completing the user-facts poster) with 4 tests on channel fakes. The last "not wired" read maps now have live callers.
- The inspector gains a Details section (media-ID input plus per-library-row shortcut; lyrics lines, artwork and rendition images via caller-owned object URLs, bookmark list with add form and remove buttons, image-sequence count) with 15 new `en`/`tr` strings (parity green, askew untouched). Library rows carry media kind so renditions pick the `image`/`artwork` path.
- Headless details evidence via the m3 artwork fixtures scanned from OPFS (throwaway profile, scratch Helium script, deleted after; server reaped): scan `2 added`; lyrics first line `with art`; artwork `image/png` type 3 with all 153,161 bytes equal to the source PNG; rendition 256 → 256×256 and image rendition 128 → 128×128; bookmark add → queried back (`chorus` @ 1.5 s) → removed → empty; image sequence `[png]`. Zero page/console errors.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/`, temp port 5226):

- `npm run check`: 0 errors, 0 warnings; `npm run i18n:validate` passes.
- `npm test`: 331 files / 1,991 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (183 precache entries, 19,624.82 KiB).
- Headless Helium details probe: DETAILS PASS (scan, lyrics, artwork bytes, both renditions, bookmark lifecycle, sequence, zero page/console errors).

## 2026-11-10: A2 hundred-seventy-second slice — scan probe handoff fix plus headless managed-scan evidence

Status: **implemented; full matrix + headless scan evidence passed**. No transport, persistence-default, or audio change (one worker message field, one pool guard, one regression test; old stores stay the truth). This slice closes the A2c scan-execution gap headless.

- Root cause found by the OPFS probe: every managed scan died in `runScan` on `facts.kind` of `undefined`. The pool (`scan-probe.ts`) resolves `probe-complete` from `message.probe`, but the real worker (`scan-probe.worker.ts`) posted the facts under `facts` (copied from the crude, whose consumer reads `m.facts`) — so each probe "succeeded" with `undefined` and the run crashed downstream. The unit test mocked children with the pool's expected shape, so the mismatch never surfaced. Fix: the worker posts `probe` (one line, matching the pool + tests; crude untouched), and the pool now rejects fact-less/wrong-kind completions with `decoder-failure` instead of resolving `undefined` — the contract fails fast at the pool instead of deep in the run. Regression test pins all three malformed shapes.
- Headless managed-scan evidence via OPFS-sourced genuine FSA handles (throwaway profile, scratch Helium script, deleted after; server reaped): OPFS directory handles satisfy the worker duck-type (`kind`, `name`, `isSameEntry`); `add_root` ×2 → roots [1, 2]; scan A → `Scan complete: 2 media, 2 added, 0 removed` with per-root rows `probe-a/tone-a.wav`, `probe-a/tone-b.wav`; scan B → `1 media, 1 added`, `all` total 3, `library` total 3 (scans populate Library membership); rescan A → `2 media, 0 added, 0 removed`, total still 3 — idempotent reconciliation that only touches its own root. Zero page/console errors. The "no headless path" item now has one: picker UX remains headed-only, but staging→enumeration→probe→normalize→reconcile→catalog is evidenced without it.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/` rebuilt with the fix, temp port 5225):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 330 files / 1,987 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (183 precache entries, 19,614.75 KiB).
- Headless Helium scan probe: SCAN PASS (add ×2, scan A/B with per-root attribution, rescan idempotent, `library` 3, zero page/console errors).

## 2026-11-10: A2 hundred-seventy-first slice — queue console plus library facts in the inspector

Status: **implemented; full matrix + Helium UI-click smoke passed**. No transport, persistence-default, or audio change (experiment-scoped actions over the existing intent→command→outcome paths; old stores stay the truth). This slice does not close A2.

- Queue and user facts are now operable from the live profile: new `flagged-queue.ts` (`playFlaggedOccurrence` / `nextFlaggedTrack` / `previousFlaggedTrack(position)` through the navigation composer, `removeFlaggedOccurrence` plus `shuffleFlaggedQueue(order, random?)` through the order-edit composer, `favoriteFlaggedMedia` / `rateFlaggedMedia` through the user-facts poster) with 4 tests on channel fakes (off-reject, queue-channel shapes incl. manual-`next(ended:false)`, vacuous-shuffle no-post plus move composer, catalog-channel favorite/rate/clear with core step mapping). Three more "not wired" maps now have live callers.
- The inspector gains a Queue console (live rows with per-occurrence Play/Remove, global Previous/Next/Shuffle, current marker, empty state, one busy gate) and per-library-row Favorite toggles plus a half-star rating select (reusing `toSvelteRating`, refreshing the section after each facts post). 12 new `en`/`tr` strings (parity green, askew untouched). Queue rows render from the live observation so worker snapshots update them with no manual refresh.
- Full `npm test` / `build` plus a headless Helium UI-click smoke on temp port 5224 (scratch script via the crude-pwa harness, deleted after; server reaped): ingested `stereo.opus` + `44100-1.flac` through the inspector file input (`Added 2`, `2 items`), Play pinned `(current)` on #1, Next moved it to #2, Shuffle kept both, Remove dropped to `1 items`, reload kept `1 items` (OPFS persistence), zero page/console errors throughout. SMOKE PASS.

## 2026-11-10: A2 hundred-seventieth slice — managed-folder lifecycle and scan-to-library refresh

Status: **implemented; full matrix + Helium headless smoke passed**. No transport, persistence-default, or audio change (experiment-scoped folder/scan actions plus inspector refresh; old stores stay the truth). This slice does not close A2.

- Managed-folder lifecycle is now complete in the inspector: new `removeFlaggedRoot(rootId)` posts the pinned `removeRoot` intent through `postRootCommand` (3 more tests: off-reject, catalog-channel post, invalid-id rejection before posting), and each root row gains a Remove button with per-row busy state.
- Scan completion refreshes the visible state: the inspector tracks the previous scan state and, on any `scanning` → terminal transition, resets the catalog and roots sections to `idle` so they re-query (library rows + roots list update without reload); the kept cancel token clears and teardown resets while off. Previously the library section loaded once and stayed stale after a scan finished.
- Boundary fix found by the full suite: the new Add-folder button called `window.showDirectoryPicker` directly, tripping the platform-ownership gate (`src/platform/boundaries.test.ts`). Folder picking now goes through the `$platform` filesystem (`filesystem.supportsFolderPicker()` / `filesystem.pickFolder()`), matching `import-controller.ts`; picker AbortErrors reset to idle instead of erroring, and no picker API text remains outside the platform boundary.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/` on temp port 5223):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 329 files / 1,982 passed; `npm run test:quality-tools`: 11 passed; `npm run quality:architecture` exit 0.
- `npm run build` passes (183 precache entries, 19,605.33 KiB); new `Managed folders` / `removingFolder` / `add_root` strings confirmed in the bundle (2/2/3 chunks).
- Headless Helium smoke (scratch script via the crude-pwa harness, deleted after; temp server reaped): main `?libzci-profile=1` boots — title `izci`, `Add files` renders, hidden file-input accept covers `opus`/`mod`, the `profile-owner.worker-*.js` chunk is requested once, OPFS root holds `izci-v1`, zero page/console errors; `options.html?view=experimental&libzci-profile=1` renders the Managed folders section with the Add folder button, zero page/console errors. SMOKE PASS. (First attempt hit `net::ERR_ABORTED` on the options navigation with default `load` waiting; `domcontentloaded` + `polling: 1000` function waits fixed it — same background-throttle family as the noted popup flakes.)

## 2026-11-10: A2 hundred-sixty-ninth slice — managed-root folder upload (add_root channel)

Status: **implemented; focused verification passed, full matrix + Helium deferred**. No transport, persistence-default, or audio change (one handle-carrying worker channel plus experiment-scoped folder/scan actions; old stores stay the truth). This slice does not close A2.

- Audited the managed-scan gap: JSON `catalog` `root` commands pin reusable references but give a Svelte document no way to move a genuine `FileSystemDirectoryHandle` into the worker-owned `SvelteCapabilities` registry, so managed folders with real handles were un-addable from the shell (handoff Next item 1). The crude avoids this by staging the picked directory worker-side before issuing the core `root` command.
- New `add-root-request.ts` (handle duck-type, settings normalization, staged `root` command builder) with 4 tests; `profile-protocol.ts` gains the `add_root` channel (handle + settings validation, catalog-outcome result) with a new test block; `owner-client.ts` gains `addRoot(handle, settings)` posting `{type:'add_root', handle, settings, request}` with validation and a new test; `forwarded-request.ts` forwards `add_root` (followers can add from the owner document) with round-trip + rejection tests; `profile-owner.worker.ts` handles `add_root` (stage under `${request}/root`, build the staged command, `complete`, `publish`, `reply`, orphan recovery) and the envelope grows 20→21 channels; new `flagged-scan.ts` (`addFlaggedRoot`/`beginFlaggedScan`/`cancelFlaggedScan` reusing the scan-intent/owner-call contract) with 3 tests; `ExperimentalView.svelte` gains a Managed folders section (Add folder via `showDirectoryPicker`, per-root Scan buttons, Cancel via the kept plan token) with 7 new `en`/`tr` strings (parity kept, askew untouched). Two libzci seams added, each with its test; boundary gate green.
- Full `npm test` / `build` / Helium smoke deferred to the next smoke round per the time budget (this round: typecheck + focused suites + boundary gate only).

Evidence on Windows x64 (no browser for unit gates):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`add-root-request`, `flagged-scan`, `profile-protocol`, `forwarded-request`, `owner-client`): 41 passed.
- `npm run test:quality-tools`: 11 passed (new seams covered, no legacy-store imports).

## 2026-11-10: A2 hundred-sixty-eighth slice — early-boot reliability and library visibility

Status: **implemented; full matrix + Helium early-boot evidence passed**. No
transport, persistence-default, or audio change (worker request gating plus a
read-only catalog section; old stores stay the truth). This slice does not
close A2.

- Requests racing worker init no longer fail: the election settles faster than
  WASM + OPFS reopen on cold boot, so every early request died with `Profile is
  not initialized`. New `pending-init.ts` (`PendingInitQueue`, bounded FIFO)
  plus worker wiring: request/response traffic before ready buffers within
  budget (immediate failure past it), drains in order on `profile-ready`, fails
  all on init failure, drops on close; fire-and-forget stays immediate. Covered
  in `pending-init.test.ts` (4 tests). One libzci seam added, with its test;
  boundary gate green.
- `flagged-observation.ts` gains `queryFlaggedCatalog` (owner-direct or
  election-forwarded; feeds the store facade as a side effect) with 2 tests, and
  the inspector gains a Library section (first 5 rows, loading/error/empty
  states) with 3 new `en`/`tr` strings (i18n parity gate green). The section
  queries the `library` collection, matching its heading.
- Core finding from the smoke (read, not changed): ingest creates queue
  occurrences + sources but no catalog rows — the queue module never touches
  the `media` table; catalog rows come from scan-finish and manual `add`
  (`mutation.rs`, `scans.rs`). Ingest is queue-only by core design, so the
  library section honestly stays empty until scans or `Add`-builder flows land
  (handoff item 4). Ingest-phase retries no longer re-ingest (accumulation
  muddied revision asserts); the smoke skips `setInputFiles` when items exist.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/` on temp port 5198):

- `npm run check`: 0 errors, 0 warnings; `npm run i18n:validate` passes.
- `npm test`: 327 files / 1,972 passed; `npm run test:quality-tools`: 11 passed;
  `npm run quality:architecture` exit 0.
- `npm run build` passes (183 precache entries, 19,595.02 KiB).
- Headless Helium phased smoke (scratch script via the crude-pwa harness,
  deleted after; per-phase popups with retries; temp server reaped by port
  lookup): popup opened immediately after main navigation — Follower, restore,
  roots, and the empty library/catalog rows all populate with zero init
  failures (buffering proof live); ingest yields `rev 2 · 1 items`, `Added 1`,
  `Play tagged.opus`; reload keeps queue `rev 2 · 1 items` with `Grant access
  and retry`; zero page/console errors. SMOKE PASS. Notes: `waitForFunction`
  uses `polling: 1000` throughout (rAF stalls in backgrounded popups); popup
  open attempts still flake silently (retries hold); an unflagged popup died
  within 5 s in a control probe, confirming the deaths are environmental and
  pre-existing, not election code.

## 2026-11-10: A2 hundred-sixty-seventh slice — shell ingest to non-empty restore

Status: **implemented; full matrix + Helium ingest/reload evidence passed**. No
transport, persistence-default, or audio change (one experiment-scoped ingest
action plus a read-only row; old stores stay the truth). This slice does not
close A2.

- Ingest results now reach the document registry, so restores can plan `play`:
  - `CoreOwnerClient.ingest` resolves `{ outcome, request }` — the request id
    namespaces the worker-assigned source keys (`${request}/${index}`, mirroring
    the worker derivation, documented on the method). One existing test site
    updated; rejections unchanged.
  - New `ingest-sources.ts`: `ingestSourceKey`/`registerIngestedSources` plus
    `ingestAndPlanRestore` (ingest through the live binding, file the batch,
    wait for granted access bounded, refresh the shared restore store, return
    the settled outcome + plan). Covered in `ingest-sources.test.ts` (6 tests
    on fake stores: key mapping, off-reject, granted play, late-grant wait,
    access-timeout proceeds, ingest failure registers nothing).
  - `flagged-restore.ts` gains `refreshFlaggedRestore` (re-run against the
    current binding; no-op while off/unobserved) with 2 more tests; the
    inspector ingest action refreshes after each ingest since worker snapshots
    carry no new publication.
  - `ExperimentalView.svelte` gains an ingest row (file input with the shared
    `FILE_INPUT_ACCEPT`, working/done/error states) with 3 new `en`/`tr`
    strings (i18n parity gate green). One libzci seam added, with its test;
    boundary gate green.
- Reliability fix found by the smoke: the worker `fail()` double-reported
  every request failure (result rejection plus an `error` broadcast), so two
  requests racing worker init after reload produced console errors with zero
  actionable content. `fail()` is now result-only — every rejection still
  reaches its caller; the `error` channel keeps its worker-level uses
  (validation, recovery, output). Buffering pre-init requests until ready
  stays open follow-up work.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/` on temp port 5198):

- `npm run check`: 0 errors, 0 warnings; `npm run i18n:validate` passes.
- `npm test`: 326 files / 1,966 passed; `npm run test:quality-tools`: 11 passed;
  `npm run quality:architecture` exit 0.
- `npm run build` passes (183 precache entries, 19,591.82 KiB).
- Headless Helium ingest/reload smoke (scratch Playwright script via the
  crude-pwa harness, deleted after the run, temp server stopped): follower
  ingests `tagged.opus` (4 KiB fixture) → queue `rev 2 · 1 items`, outcome
  `Added 1`, restore `Play tagged.opus`; main reload (same profile) → queue
  durable at `rev 2 · 1 items`, restore honestly `Grant access and retry`
  (registry is memory-only); zero page/console errors. SMOKE PASS. Notes:
  rev is 2 not 1 (append + open-select are two mutations); `waitForFunction`
  polls use `polling: 1000` after rAF-stalled polls timed out despite live
  DOM (plus a current-text dump on timeout); popup-survival retries as in
  prior rounds; the run served disk-fresh `dist/` through the surviving
  round-5 preview process (reaped by port lookup after — `job_kill` alone
  does not reliably stop vite preview children).

## 2026-11-10: A2 hundred-sixty-sixth slice — live restore on launch

Status: **implemented; full matrix + Helium two-document evidence passed**. No
transport, persistence-default, or audio change (one read-only owner call per
subscription plus a read-only inspector row; old stores stay the truth). This
slice does not close A2.

- The shell now runs the first live owner `restore` round-trip: new
  `flagged-restore.ts` subscribes to binding publication and runs
  `runRestoreFlow` against the live store on every publish (initial boot and
  later swaps/handoffs), publishing idle/restoring/ready/error through one
  readable. Overlapping runs cannot interleave (sequence-guarded); close
  resets to idle; unsubscribing stops future publications. The plan is
  transient (a `play` plan carries a live `File`, never persisted), and the
  service runs only while subscribed — the main realm issues no worker
  traffic until something subscribes. `restore` is a forwardable channel, so
  followers restore through the owner. Covered in `flagged-restore.test.ts`
  (6 tests: idle-off, empty select-track, granted play plan, owner failure,
  swap orphan-guard, unsubscribe silence). One libzci seam added, with its
  test; boundary gate green. A fixed-up test bug on the way: `find` returned
  the first restore post twice — the helper now takes the latest.
- `ExperimentalView.svelte` gains a Restore row (per-action labels with the
  play file name, error passthrough, restoring/idle states) with 7 new
  `en`/`tr` strings (i18n parity gate green). The `$t` values convention
  (`values: {...}`, caught by check) is followed for the play label.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/` on a temp port):

- `npm run check`: 0 errors, 0 warnings; `npm run i18n:validate` passes.
- `npm test`: 325 files / 1,958 passed; `npm run test:quality-tools`: 11 passed;
  `npm run quality:architecture` exit 0.
- `npm run build` passes (182 precache entries, 19,588.64 KiB).
- Headless Helium two-document smoke (scratch Playwright script via the
  crude-pwa harness, deleted after the run, temp server stopped): main flagged
  boots (worker chunk, OPFS `izci-v1`); Ctrl+P popup carries the flag; the
  follower inspector shows Follower, queue `rev 0 · 0 items`, roots `0`, and
  Restore **Select a track** — the first live shell-side restore round-trip,
  forwarded through the owner; zero page/console errors in both documents.
  SMOKE PASS on the first attempt. Notes: one earlier script run hung past all
  timeouts in bare `context.close()` on dead targets (harness-side; the
  rerun used a racing close with page-level fallback and reaped cleanly);
  the round-3 popup-survival flake did not reproduce this round; Experimental
  via `?view=experimental` deep link as before.

## 2026-11-10: A2 hundred-sixty-fifth slice — election health (relay + tick)

Status: **implemented; full matrix + Helium two-document evidence passed**. No
transport, persistence-default, or audio change (election-channel behavior plus
a 1 s realm tick; old stores stay the truth). This slice does not close A2.

- Attached documents now mirror the owner instead of idling: the sequenced
  `snapshot`/`ack` protocol and `publish`/`onObservation` already existed, but
  nothing fed worker snapshots in or applied them on arrival — and without the
  caller-owned tick, owners would prune followers and stop sending anyway.
  - New `snapshot-relay.ts` pins the pure payload contract: `toRelayObservation`
    projects one worker snapshot (unknown keys dropped); `fromRelayObservation`
    validates a payload back into an owner message or `null` (extra keys such
    as the owner-loss note ignored; missing/invalid profile, non-string access,
    or invalid scan rejected). Covered in `snapshot-relay.test.ts` (7 tests).
  - `elected-binding.ts` wires both ends: the owner publishes after every worker
    snapshot (no-op while solo — no registered clients, no posts) and followers
    validate-and-apply through `onObservation` into their facades (revision
    guards keep late/duplicate deliveries harmless). Covered by two linked-
    channel roundtrip tests in `elected-binding.test.ts` (live mirror across
    generations without ticks, wrong-term + malformed drops, solo no-post).
  - `realm-binding.ts` owns the 1 s liveness tick for elected bindings (owner
    re-announce + snapshot retry, follower re-hello so the owner keeps the
    client registered, owner-loss detection); direct bindings tick nothing and
    teardown stops the interval before closing. Covered by 3 more
    `realm-binding.test.ts` cases (owner tick fires/stops, follower hello,
    direct schedules nothing). One libzci seam added, with its test; boundary
    gate green. A fixed-up scoping bug on the way: `followerClient` was
    branch-local and invisible to the channel closure — hoisted to function
    scope (caught by the new roundtrip test, not by review).

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/` on a temp port):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 324 files / 1,952 passed; `npm run test:quality-tools`: 11 passed;
  `npm run quality:architecture` exit 0.
- `npm run build` passes (181 precache entries, 19,583.73 KiB).
- Headless Helium two-document smoke (scratch Playwright script via the
  crude-pwa harness, deleted after the run, temp server stopped): main flagged
  boots (worker chunk, OPFS `izci-v1`); Ctrl+P popup carries the flag; the
  follower inspector shows role **Follower**, queue **rev 0 · 0 items** mirrored
  live (was `—` last round), access mirrored, managed roots `0`; zero
  page/console errors in both documents. SMOKE PASS with popup-survival
  retries: the headless popup target died silently twice before a clean third
  attempt (no errors, crash, or lifecycle signal — the same signature appeared
  once on the pre-relay build; exhaustive review found no app `window.close`
  path, and the relay roundtrip plus a 60 s watch-only probe stay steady, so
  this is recorded as harness-level flake, not app behavior). Experimental
  reached via `?view=experimental` deep link as last round.

## 2026-11-10: A2 hundred-sixty-fourth slice — Options joins the single-owner election

Status: **implemented; full matrix + Helium two-document evidence passed**. No
transport, persistence-default, or audio change (flag-gated second-realm
bootstrap plus a read-only inspector; old stores stay the truth). This slice does
not close A2.

- Second documents can now join the election instead of booting flag-off:
  - `buildOptionsWindowPath` carries `?libzci-profile=1` from the opener search
    (popup open path) and the own search (in-Options navigation and history
    rewrites); it never adds the flag when absent or not `1`. No call-site
    changes (the new parameter defaults to the realm location search). Covered
    in new `src/options/views.test.ts` (3 tests) plus a window-manager
    popup-URL carry test.
  - New `realm-binding.ts` shares the flag-gated bootstrap (elected binding with
    direct fallback, singleton publication, pagehide teardown) across realms;
    `src/main.ts` adopts it with identical behavior (replacing ~50 lines of
    inline setup) and `src/options/main.ts` calls it (no-op without the flag).
    Covered in `realm-binding.test.ts` (6 tests: off-inert, direct + teardown,
    spawn failure, elected owner, follower without spawn, election-failure
    fallback). One libzci seam added, with its test; boundary gate green.
  - `flagged-observation.ts` gains `flaggedBindingRole` (reactive
    off/owner/follower) and `queryFlaggedRoots` (roots read through the live
    binding, owner-direct or election-forwarded); 3 more tests (role across
    publish/swap/close, off-reject, live resolve plus row validation).
  - `ExperimentalView.svelte` shows a read-only live-profile inspector
    (role/access/queue/catalog/scan/roots) when a binding is live and keeps
    the exact "No experiments" placeholder when off; `en`/`tr` strings added
    (i18n parity gate green). Follower snapshot mirroring stays open work —
    followers observe roles plus their own forwarded results, not live queue
    snapshots yet.

Evidence on Windows x64 (Helium, muted, fresh temp profile, production `dist/` on a temp port):

- `npm run check`: 0 errors, 0 warnings; `npm run i18n:validate` passes.
- `npm test`: 323 files / 1,940 passed; `npm run test:quality-tools`: 11 passed;
  `npm run quality:architecture` exit 0.
- `npm run build` passes (181 precache entries, 19,582.94 KiB; one shared
  `profile-owner.worker` chunk serves both entries).
- Headless Helium two-document smoke (scratch Playwright script via the
  crude-pwa harness, deleted after the run, temp server stopped): main
  `?libzci-profile=1` shows title `izci`, requests the worker chunk, and OPFS
  holds `izci-v1`; Ctrl+P opens the real app popup at
  `options.html?libzci-profile=1` (flag carried); the Experimental inspector
  renders role **Follower** with managed roots `0` (forwarded query
  round-trip through the owner); zero page/console errors in both documents.
  SMOKE PASS. Notes: Experimental reached via `?view=experimental` deep link
  (headless tree click timed out; same component under test); one transient
  pre-pass run closed the popup mid-settle, clean on retry.

## 2026-11-10: A2 hundred-sixty-third slice — flag-gated profile observation facade

Status: **implemented; check/focused-test/gate evidence passed; full matrix deferred**. No worker,
transport, or default-behavior change (flag-gated Svelte read path only; the
worker still boots behind `?libzci-profile=1` with old stores as truth). This slice does not
close A2.

- The 162nd slice (unlogged `f2752286`) made the flag-gated binding readable
  (`getFlaggedProfileStore()`), but nothing subscribed to it: the binding stayed
  effectively write-only for the shell, which is exactly the blocker the flag-flip
  scoping note names ("no UI subscribes to its store ... The blocker is A2f
  consumers, not the gate"). This slice adds the first A2f consumer seam:
  - `flagged-binding.ts` is now observable: `onFlaggedBindingChange` notifies
    on publish/clear (listener errors isolated so a bad facade cannot break
    `main.ts` publishing); `closeFlaggedBinding` notifies on state change.
  - New `flagged-observation.ts` exposes `flaggedProfileObservation`, one Svelte
    readable mirroring the live store unified observation (queue/catalog facades
    + access + scan) for either binding shape, and the idle observation
    (`queue`/`catalog` null, `access` `''`, idle scan) when the flag is off.
    Swaps re-subscribe (old-store updates stop flowing); close resets to idle;
    the live-store subscription exists only while facade subscribers exist.
  - New `flagged-observation.test.ts` (7 tests): idle-off, listener
    notify/throw-isolation/unsubscribe, direct-binding snapshot + catalog
    propagation, elected owner, elected follower (no worker), swap
    re-subscription, unsubscribed-reader silence. This slice adds one seam with
    its test (boundary gate `every libzci seam has a unit test` stays green);
    no legacy-store imports.
- No production consumer subscribes yet: components/facade stores adopt this
  readable in the next cutover slice. `main.ts` needs no change (its existing
  `setFlaggedBinding` calls now notify).

Evidence on Windows x64 (no device), proportionate per the round objective
(full matrix deferred to the next behavior-mandating slice):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`flagged-observation`, `flagged-binding`,
  `profile-observation`, `profile-store`): 14 passed.
- `npm run test:quality-tools`: 11 passed (seam-test and legacy-decoupling gates green).
- Deferred this round: full `npm test`, `npm run build`, `quality:architecture`,
  Helium re-smoke — no default behavior, worker, transport, storage, or audio
  change warrants them yet; the next subscribing/cutover slice re-runs the matrix.

## 2026-11-10: A2 hundred-sixty-first slice — scan-batch edge matrix

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior change (test-only hardening of the
scan-batch envelope; no src changes beyond the test). This slice does not
close A2.

- Pinned the untested Svelte-side staging edges in
  `validateStageBatch`/`scanBatchCount`: the batch (`1..256`) and token
  (`1..128`) budgets hold; tokens reject empty/overlong/NUL/non-string
  input with the 128-char ceiling inclusive; payloads reject non-arrays;
  and `scanBatchCount` follows ceiling division (`255→1`, `256→1`,
  `257→2`, `512→2`, `100_000→391`) while rejecting
  negative/fractional/non-finite/non-numeric totals. The valid envelope
  still stages after the rejection sweeps, so the new guards cannot lock
  out good scan runs. This is the envelope every `runScan` batch posts
  against the scan token, so the pin covers the worker's staging path.
- Seams stay at 99 files: this slice extends the scan-batch tests
  only — no new seam, no production-code change.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`scan-batch`): 6 passed.
- Full verification rerun 2026-11-10 (slice 161): `npm test` 319 files /
  1915 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.08 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-sixtieth slice — playback-observation adoption note

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior change (production doc-only fix; the
adoption it now names is covered by existing tests). This slice does not
close A2.

- Corrected the stale `playback-observation.ts` contract note: the composer
  is no longer awaiting "a future wiring slice" — `planDocumentTick`
  (driven by `runDocumentTick`) adopts `mapPlaybackObservation` and threads
  observation, gain key, and pending/skipped flags through every tick,
  while the stream/module players keep their `mapCoreSnapshot`
  snapshot/pattern callbacks. The note now names both sides so the next
  reader cannot re-plan the already-landed wiring. Adoption is proven, not
  just claimed: the document-tick suite asserts gain key `7/3` and pending
  play-counts through the composer, and the player call-sites still resolve
  to `mapCoreSnapshot`.
- Seams stay at 99 files: this slice touches the playback-observation seam
  only — no new seam, no behavior change.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- Focused suites (`playback-observation`, `document-tick`): 7 passed.
- Full verification rerun 2026-11-10 (slice 160): `npm test` 319 files /
  1911 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.08 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-fifty-ninth slice — source-reference edge matrix

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (test-only hardening of the
source-reference leaf; no src changes beyond the test). This slice does not
close A2.

- Pinned the untested Svelte-side reference edges in
  `validateSourceReference`: the text budget (`8_192`) holds; all three
  platform kinds (`native_path`, `browser_handle`, `ephemeral`) validate;
  unknown/cased/non-string kinds reject; and every text field (`key`,
  `locator`, `display_path`) independently holds to `1..8_192` chars
  without NUL (the `8_192` ceiling inclusive, empty/overlong/NUL/
  non-string rejected per field). The valid fixture still validates after
  each sweep, so the new guards cannot lock out good references. This is
  the leaf the queue builders and snapshot validators share, so the
  contract now covers every importer.
- Seams stay at 99 files: this slice extends the source-reference tests
  only — no new seam, no production-code change.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`source-reference`): 5 passed.
- Full verification rerun 2026-11-10 (slice 159): `npm test` 319 files /
  1911 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.08 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-fifty-eighth slice — typed engine-observation extraction

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior change (production type-tightening of the
engine-observation boundary; runtime behavior identical). This slice does
not close A2.

- Removed the six stale `as` casts in `extractEngineObservation`: the
  Svelte `CoreSnapshot` transport type already carries `normalization`,
  `normalization_revision`, and `play_counts` as optional typed fields, so
  the extraction now reads them directly and narrowing feeds the
  validators and the published observation with no assertions. A field
  rename or shape drift now fails `npm run check` instead of silently
  widening through `unknown`. The module doc's "historically dropped"
  note now states the typed-optional contract. Absent fields still yield
  `null`; present fields still validate before reaching stores/bridges.
- Seams stay at 99 files: this slice touches the engine-observation seam
  only — no new seam, no behavior change.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- Focused suites (`engine-observation`, `playback-observation`,
  `transport-sync`, `document-tick`): 16 passed.
- Full verification rerun 2026-11-10 (slice 158): `npm test` 319 files /
  1908 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.08 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-fifty-seventh slice — capability-keys edge matrix

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (test-only hardening of the
capability-keys boundary; no src changes beyond the test). This slice does
not close A2.

- Pinned the untested Svelte-side staging-key edges in
  `makeFileStageKey`/`makeRootStageKey`/`makeScanFileKey`/
  `validateCapabilityKey`: the key (`8_192`) and request (`256`) budgets
  hold; file indices hold to whole values in `0..9_999`; requests reject
  slashes, NUL, overlong, and missing text with the 256-char ceiling
  inclusive; scan digests hold to 64 lowercase hex chars; composed scan
  keys reject when the root key pushes past budget (`8_122` passes,
  `8_123` fails) while empty/NUL roots reject; NUL/non-string keys reject;
  and ingest, root, and scan key spaces stay disjoint for the same
  request. The valid fixtures still stage after the rejection sweeps, so
  the new guards cannot lock out good handles.
- Seams stay at 99 files: this slice extends the capability-keys tests
  only — no new seam, no production-code change.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`capability-keys`): 8 passed.
- Full verification rerun 2026-11-10 (slice 157): `npm test` 319 files /
  1908 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.08 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-fifty-sixth slice — transport-guard edge matrix

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (test-only hardening of the
transport-guard boundary; no src changes beyond the test). This slice does
not close A2.

- Pinned the untested Svelte-side command-gating matrix in
  `guardTransportCommand`: every known command passes on `granted` access
  with no restore and no reason; `pause`/`stop`/`dispose` stay unconditional
  across every access string; `play` goes restore-first on every
  non-granted access (granted, checking, empty, no-selection,
  non-restorable, access-required, unavailable) with the access detail as
  reason and the empty-access fallback intact; `seek`/`subsong`/`volume`/
  `mute` deny on every non-granted access with the same reason rule; and
  unknown kinds behave as guarded controls (allowed when granted, denied
  otherwise), never as bypasses. The valid grants still pass after the
  denial sweep, so the new guards cannot lock out good commands.
- Seams stay at 99 files: this slice extends the transport-guard tests
  only — no new seam, no production-code change.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`transport-guard`): 8 passed.
- Full verification rerun 2026-11-10 (slice 156): `npm test` 319 files /
  1902 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.08 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-fifty-fifth slice — play-counts failure paths

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (test-only hardening of the
play-counts boundary; no src changes beyond the test). This slice does not
close A2.

- Pinned the untested Svelte-side failure paths in
  `validatePlayCountSnapshot`/`hasPendingPlayCounts`/`hasSkippedPlayCounts`:
  the core budget constants (`64` pending, `3_600` s threshold,
  `9_007_199_254_740_991` max id) hold; absent settings validate and both
  enabled states pass; non-boolean `enabled` flags reject; the threshold
  holds to whole seconds in `1..3_600`; negative/non-finite
  `credited_seconds` reject while zero passes; `pending` holds to whole
  plays in `0..64`; `overflowed` holds to safe non-negative ids; and the
  pending/skipped flags read as truth tables (including the max-id
  overflow). The valid fixture still validates after the rejection sweeps,
  so the new guards cannot lock out good snapshots.
- Seams stay at 99 files: this slice extends the play-counts tests
  only — no new seam, no production-code change.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`play-counts`): 9 passed.
- Full verification rerun 2026-11-10 (slice 155): `npm test` 319 files /
  1897 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.08 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-fifty-fourth slice — normalization failure paths

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (test-only hardening of the
normalization boundary; no src changes beyond the test). This slice does not
close A2.

- Pinned the untested Svelte-side failure paths in
  `validateCoreNormalization`/`isNormalizationActive`/`effectiveLinearGain`:
  every core gain origin (`off`, `missing`, `track`, `album`, `r128_track`,
  `r128_album`) validates; bogus/empty/cased/null origins reject; NaN and
  infinite `gain_db` reject while negative/zero/positive corrections pass;
  NaN/infinite/negative `linear` values reject while unity and silence pass;
  non-boolean `clipping_limited` values reject; `isNormalizationActive` is
  true for every non-`off` origin; and `effectiveLinearGain` falls back to
  unity on bad display input. The valid fixture still validates after the
  rejection sweep, so the new guards cannot lock out good snapshots.
- Seams stay at 99 files: this slice extends the normalization tests
  only — no new seam, no production-code change.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`normalization`): 8 passed.
- Full verification rerun 2026-11-10 (slice 154): `npm test` 319 files /
  1889 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.08 KiB);
  `npm run quality:architecture` exit 0. (First full run hit the known
  flaky `multiplayer-server-integration` server-health timeout under load;
  the suite passes in isolation and the full rerun is green.)
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-fifty-third slice — profile-binding failure paths

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (test-only hardening of the
profile binding; no src changes beyond the test). This slice does not
close A2.

- Pinned the two untested Svelte-side failure paths in
  `createProfileBinding`: a `profile-failed` worker message reaches
  `onFailure` with the worker's detail, and a host-level worker error
  reaches `onError`; malformed/unknown worker messages are ignored
  without touching the store (the binding's null/type guards hold, and
  unknown command kinds fall through the client's harmless default).
- Seams stay at 99 files: this slice extends the profile-binding tests
  only — no new seam, no production-code change.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`profile-binding`): 4 passed.
- Full verification rerun 2026-11-10 (slice 153): `npm test` 319 files /
  1879 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.08 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-fifty-second slice — rendition-cache load invariants

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or production-behavior changes (test-only hardening of the
rendition-cache boundary; no src changes beyond the test). This slice
addresses an explicit A2d remainder ("cache behavior under load") and does
not close A2.

- Added a load test driving 200 puts across 4 rounds through an
  oldest-touched-first eviction plan (mirroring a core LRU plan) with a
  small budget (20 KiB / 30 entries): entry count and total bytes stay
  within budget, the hot key survives all four rounds while the coldest
  is evicted, hits and misses both register, zero failures, and the
  cache clears cleanly. The existing eviction tests covered at most two
  entries; this exercises the Svelte apply-plan/store/stats path at
  100× that scale without touching the 64 MiB default budget (the
  production plan stays core-owned and untested here by design).
- Seams unchanged at 99 files: this slice extends the rendition-cache
  tests only — no new seam, no production-code change.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`rendition-cache`): 5 passed.
- Full verification rerun 2026-11-10 (slice 152): `npm test` 319 files /
  1880 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.08 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 foundation lifecycle — bind, elect, teardown in one run

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence round;
scratch probes deleted after the runs). This round is a milestone, not a
slice: the full owner lifecycle re-confirmed end to end against the
current build in a single headless session.

- Drove the production shell with `?libzci-profile=1` in headless Helium
  (fresh temp profile, muted) with a pre-boot Worker interceptor:
  page A spawns the worker, sends `profile-init`, receives
  `profile-ready` and a rev-0 snapshot; page B (same context) adds no
  second worker — the elected binding defers the follower with zero
  page/console errors; navigating both pages away drops the worker
  count to zero (no orphaned lock-holder). FOUNDATION PASS on the
  first run. This unifies the round-39 binding, round-47 election, and
  round-48 teardown findings into one continuous run: the A2c one-owner
  story holds from spawn through handoff to cleanup.
- Full standard matrix alongside: `npm run check` 0/0, `npm test`
  319 files / 1,879 passed, `test:quality-tools` 11 passed,
  `quality:architecture` exit 0, `build` passes (182 precache entries),
  plus the headless Helium re-smoke ×3 (title, Add files, accept
  coverage, one alive worker, OPFS `izci-v1`, zero errors).

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium foundation probe: BINDING + ELECTION + TEARDOWN PASS
  in one session, zero page/console errors; re-smoke ×3: SMOKE PASS ×3.

## 2026-11-10: A2 hygiene audit — log integrity plus leftover-file sweep

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only maintenance
round; scratch smoke deleted after the run). This round does not close
A2.

- Audited the implementation log structurally: 64 dated entries each
  with exactly one Evidence block (three historical header variants
  counted), no duplicated entry titles, newest-first order intact —
  no repairs needed. Grepped the Svelte tree and found no skipped
  tests, TODOs, or FIXMEs (one false positive on a codec acronym).
- Swept two of this session's own leftover temp files outside the repo
  (`arch39.txt`, `testrun.txt` under `C:\Users\Toz\`): deleted; the repo
  itself has zero scratch files and the worktree is clean.
- Full standard matrix re-run on the unchanged tree alongside: `npm run
  check` 0/0, `npm test` 319 files / 1,879 passed, `test:quality-tools`
  11 passed, `quality:architecture` exit 0, `build` passes (182 precache
  entries), plus the headless Helium re-smoke ×3 (title, Add files,
  accept coverage, one alive worker, OPFS `izci-v1`, zero errors).

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium re-smoke ×3: SMOKE PASS ×3, zero page/console errors.

## 2026-11-10: A2 pagehide-teardown live evidence — owner worker dies cleanly

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence round;
scratch probes deleted after the runs). This note does not close A2.

- Drove the production shell with `?libzci-profile=1` in headless Helium
  (fresh temp profile, muted): waited for the single owner worker, then
  navigated away (firing `pagehide` → `binding.close()`) and counted live
  `profile-owner.worker` targets via CDP — 1 before unload, 0 after,
  with zero page/console errors. TEARDOWN PASS on the first run. This
  closes the binding lifecycle loop live (spawn → init → ready →
  snapshot → close with no orphaned lock-holder) and rules out worker
  leaks that could block future owner elections. The probe scripts
  lived under the crude-pwa harness and were deleted after the runs.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium teardown probe: TEARDOWN PASS (1 → 0 alive workers
  across unload, zero page/console errors); standard re-smoke ×3:
  SMOKE PASS ×3.

## 2026-11-10: A2 two-document election live evidence — single owner, no split-brain

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence round;
scratch probes deleted after the runs). This note does not close A2.

- Opened two pages in the same browser context (shared storage
  partition and BroadcastChannel scope) with `?libzci-profile=1` in
  headless Helium and counted live `profile-owner.worker` targets via
  CDP: one alive worker after the first page, still exactly one after
  the second page loads — the elected binding makes the second
  document defer instead of spawning a rival owner. Zero page/console
  errors on both documents. ELECTION PASS on the first run. This
  directly evidences the A2c one-profile-owner requirement live: no
  split-brain workers, no OPFS write contention surface, no follower
  crash. The earlier two-document handoff evidence stands, now
  re-confirmed against the current build. The probe scripts lived under
  the crude-pwa harness and were deleted after the run.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium election probe (two same-context documents): 1 owner
  worker after page A, still 1 after page A+B; zero page/console
  errors. Standard re-smoke ×3: SMOKE PASS ×3.

## 2026-11-10: A2 flag-flip scoping — the gate is one function, consumers are the blocker

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only analysis round;
scratch smoke deleted after the run). This note does not close A2.

- Scoped exactly what flipping the `?libzci-profile=1` default would
  entail, since the handoff gates A2c on it: the gate is a single
  predicate (`isProfileBindingEnabled` in `profile-binding.ts`,
  consulted once in `main.ts`), and the binding already handles
  election with direct-binding fallback plus pagehide teardown — but
  the created binding is write-only: `flaggedBinding` is never read,
  no UI subscribes to its store, and round 39 showed the live session
  goes silent after ready + one snapshot. Flipping today would spawn
  a worker, init a profile, and write OPFS on every launch for zero
  user-visible effect — pure cost. The blocker is A2f consumers, not
  the gate, and the managed-scan gating plus user decision stand.
  No action taken; this documents why.
- Full standard matrix re-run on the unchanged tree alongside: `npm run
  check` 0/0, `npm test` 319 files / 1,879 passed, `test:quality-tools`
  11 passed, `quality:architecture` exit 0, `build` passes (182 precache
  entries), plus the headless Helium re-smoke ×3 (title, Add files,
  accept coverage, one alive worker, OPFS `izci-v1`, zero errors).

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium re-smoke ×3: SMOKE PASS ×3, zero page/console errors.

## 2026-11-10: A2 settings-persistence live evidence — level echo survives reopen

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence round;
scratch probes deleted after the runs). This note does not close A2.

- Extended the round-44 reopen probe to the settings row, whose
  cross-restart stability the handoff cites but no probe had shown
  live: profile-init, ingest one real file, `volume` 0.7 + `mute` true
  via queue commands, read the snapshot settings echo, terminate the
  worker, re-init the same profile name, and re-read the echo.
- Results: write session echoes `{volume: 0.7, mute: true}` at queue
  revision 3; after terminate + re-init the echo is byte-identical at
  the same revision. Zero worker, page, and console errors in both
  sessions. SETTINGS PASS on the first passing run. (The first attempt
  read the echo synchronously after `profile-ready` and saw null — a
  probe-side race, not an app gap; polling for the published snapshot
  fixed it. The round-44 reopen probe avoided the race only because its
  restore/query round-trips gave the snapshot time to arrive.)
- This closes the settings half of the A2c gating evidence: queue,
  catalog, revisions, and now the settings row all survive worker
  restart. The probe scripts lived under the crude-pwa harness and were
  deleted after the runs.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium settings probe: SETTINGS PASS (identical 0.7/true
  echo at rev 3 across terminate + re-init, zero worker/page/console
  errors); standard re-smoke ×3: SMOKE PASS ×3.

## 2026-11-10: A2 OPFS-reopen re-evidence — terminate, re-init, state survives

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence round;
scratch probes deleted after the runs). This note does not close A2.

- Re-evidenced OPFS reopen against the current production worker — the
  A2c flag-flip gating evidence — after worker termination and a fresh
  `profile-init` of the same profile name under a throwaway profile:
  session one ingested two real files and `catalog add`ed one audio row;
  after terminating the worker, session two re-inited the same profile
  and observed byte-identical state (queue `[1, 2]` at revision 2,
  catalog row 1 with title, catalog revision 1, `restore` null in both
  since nothing played). Zero worker, page, and console errors in both
  sessions. REOPEN PASS on the first run.
- This complements the round-39 binding evidence (first init) with the
  restart half that cutover depends on: the profile survives worker
  death with queue, catalog, and revisions intact. The probe scripts
  lived under the crude-pwa harness and were deleted after the runs.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium reopen probe: REOPEN PASS (identical queue/catalog/
  revision state across terminate + re-init, zero worker/page/console
  errors); standard re-smoke ×3: SMOKE PASS ×3.

## 2026-11-10: A2 rendition-cache live evidence — miss/hit/key-variance end to end

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence round;
scratch probes deleted after the runs). This slice does not close A2.

- Drove the production `profile-owner.worker-*.js` chunk directly in
  headless Helium (fresh temp profile, muted, production `dist/` on a temp
  port with `?libzci-profile=1` loaded so the chunk URL resolves) under a
  throwaway `renditionprobe<ts>` profile: ingested the repo-icon PNG,
  `catalog add`ed one `image` row, then issued the same `rendition`
  command three times — (512 px, 512 px, 256 px).
- Results: first request renders with `cache: 'miss'` (29,387 PNG
  bytes); identical repeat returns `cache: 'hit'` with byte-identical
  output; a different `max_edge` misses again (the cache key includes
  the job spec). Zero worker, page, and console errors throughout.
  RENDITION-CACHE PASS on the first run. This evidences the A2d
  "cache behavior" item at the hit/miss level (full-budget eviction
  needs 256+ entries and stays future work) and pins a semantic the
  core enforces: `artwork` kind on a standalone image yields no
  rendition (empty PNG bytes rejected by validation) — `image` kind is
  the standalone-image path, `artwork` kind is the embedded-art path.
  The first probe run tripped exactly that, confirming the contract
  live. The probe script lived under the crude-pwa harness and was
  deleted after the run.
- Limits: managed scans still need genuine FSA handles; owner takeover
  stays an explicit gap.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium rendition-cache probe: RENDITION-CACHE PASS (miss →
  hit with identical 29,387 bytes → other-edge miss, zero
  worker/page/console errors).

## 2026-11-10: A2 offline-launch re-evidence — SW serves the app with no network

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence round;
scratch probes deleted after the runs). This round does not close A2.

- Re-evidenced offline launch against the current production build — a
  foundation claim from the early rounds never re-checked since: loaded
  production `dist/` in headless Helium (fresh temp profile, muted),
  waited for service-worker control, killed the static server, reloaded
  with no network, and asserted the app boots from SW cache (title
  `izci`, `Add files` renders). OFFLINE PASS on the first run with zero
  page/console errors. The 182-entry workbox precache still serves the
  app fully offline.
- Full standard matrix alongside: `npm run check` 0/0, `npm test`
  319 files / 1,879 passed, `test:quality-tools` 11 passed,
  `quality:architecture` exit 0, `build` passes (182 precache entries),
  plus the production re-smoke ×3 (title, Add files, accept coverage,
  one alive worker, OPFS `izci-v1`, zero errors).

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium offline probe: OFFLINE PASS (SW-controlled reload
  with the server killed boots title + Add files, zero page/console
  errors); standard re-smoke ×3: SMOKE PASS ×3, zero errors.

## 2026-11-10: A2 console audit — production shell is silent headless

Status: **investigated; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only inspection
round; scratch probes deleted after the runs). This round does not
close A2.

- Audited a new inspection axis the probes never covered: console
  messages below the error threshold. Loaded production `dist/` headless
  (fresh temp profiles, muted) with and without `?libzci-profile=1`,
  ingested a real file in each, and catalogued every console message by
  type: zero messages of any type on both paths — no warnings, no logs,
  no errors. The production shell is completely console-silent during
  boot, ingest, and idle (consistent with every earlier probe's zero
  console errors, now extended to all message types).
- Full standard matrix re-run on the unchanged tree alongside: `npm run
  check` 0/0, `npm test` 319 files / 1,879 passed, `test:quality-tools`
  11 passed, `quality:architecture` exit 0, `build` passes (182 precache
  entries), plus the headless Helium re-smoke ×3 (title, Add files,
  accept coverage, one alive worker, OPFS `izci-v1`, zero errors).

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium console audit (default + flag paths) plus re-smoke ×3:
  zero console messages of any type; SMOKE PASS ×3, zero page/console
  errors.

## 2026-11-10: A2 play-count routing — sync is transport-internal, no Svelte gap

Status: **investigated; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only routing note;
scratch smoke deleted after the run). This note does not close A2.

- Chased the suspected A2d gap "play-count sync from engine
  observations": the core owns the full loop — the shared session
  accrues credit from consumed frames (`play_counts::PlayCountTracker`),
  the attached engine produces qualified plays
  (`session.qualified_plays()`), and the profile binding applies them
  inside `sync_playback` (`catalog::plays::apply` → acks back to the
  engine). No document→worker→core channel is involved and none is
  missing: `commit_qualified_plays` exists for non-transport callers but
  the WASM binding only exposes the attach/sync/close path, and the
  Svelte side correctly only observes (`extractEngineObservation` →
  `hasPendingPlayCounts`/`hasSkippedPlayCounts` → checkpoint planning).
- So there is no Svelte seam to pin here — play-count sync rides the
  attached-transport loop that headless Helium cannot drive (same
  environmental boundary as resolved-load playback). The handoff's A2d
  item stays transport/engine work. Svelte transport-lifecycle coverage
  (`attach`/`context`/`ack`/`output-error`/`close`) was re-verified
  present and passing in `owner-client.test.ts`.
- Full standard matrix re-run on the unchanged tree alongside: `npm run
  check` 0/0, `npm test` 319 files / 1,879 passed, `test:quality-tools`
  11 passed, `quality:architecture` exit 0, `build` passes (182 precache
  entries), plus the headless Helium re-smoke ×3 (title, Add files,
  accept coverage, one alive worker, OPFS `izci-v1`, zero errors).

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium production re-smoke ×3 on `dist/` with
  `?libzci-profile=1` (fresh temp profiles, muted): SMOKE PASS ×3, zero
  page/console errors.

## 2026-11-10: A2 live-binding evidence — app spawns, inits, and observes its worker

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence round;
scratch probe deleted after the run). This round is a milestone, not a
slice: the first end-to-end proof that the flag-gated document↔worker
binding actually runs in the production shell.

- Loaded the production shell with `?libzci-profile=1` in headless Helium
  (fresh temp profile, muted, production `dist/` on a temp port) with a
  pre-boot `Worker` interceptor recording every spawn and document↔worker
  message. Result: the app itself spawns `profile-owner.worker-*.js`,
  posts `{type: 'profile-init', name: 'default'}` with no request id, and
  the worker replies `{type: 'profile-ready'}` followed by a `{type:
  'snapshot', revision: 0}` publication — then silence (nothing consumes
  snapshots yet, exactly the expected foundation-without-consumers
  state). OPFS root holds `izci-v1`; zero page/console errors
  throughout. BINDING PASS on the first run.
- This upgrades the A2c foundation claim from "worker chunk loads" to
  "binding initializes a live profile end-to-end" — spawn, init,
  ready, first snapshot, all through the app's own binding code rather
  than synthetic probe messages. The worker-side seams (init, restore,
  snapshot, ingest, catalog, scan lifecycle, transient jobs) were
  already evidenced individually; this evidences the document side that
  wires them together. The probe script lived under the crude-pwa
  harness and was deleted after the run.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium live-binding probe: spawn → profile-init('default')
  → profile-ready → snapshot(rev 0), 4 worker events total, zero
  page/console errors.

## 2026-11-10: A2 handoff tooling notes — CRLF edit discipline documented

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only handoff
maintenance; scratch smoke deleted after the run). This note does not
close A2.

- Added an `Editing (Windows CRLF working copy)` subsection to the
  handoff's How-to-work: single-line edit anchors (the edit tool cannot
  match multi-line spans in CRLF files), `git diff` as ground truth for
  every change, CRLF + no-BOM preservation for scripted edits, and
  anchor re-verification before use. This writes down the discipline
  earned across 30+ rounds of mangled multi-line edits, phantom edit
  confirmations, stale read views, and Earlier-list surgery.
- Full standard matrix re-run on the unchanged tree alongside: `npm run
  check` 0/0, `npm test` 319 files / 1,879 passed, `test:quality-tools`
  11 passed, `quality:architecture` exit 0, `build` passes (182 precache
  entries), plus the headless Helium re-smoke ×3 (title, Add files,
  accept coverage, one alive worker, OPFS `izci-v1`, zero errors).

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium re-smoke ×3: SMOKE PASS ×3, zero page/console errors.

## 2026-11-10: A2 steady-state verification — flake hunt plus handoff audit

Status: **verified; check/test/build/Helium smoke green**. No code,
worker, transport, or default-behavior changes (docs-only verification
round; scratch smoke deleted after the run). This round does not close A2.

- Hunted the round-32 transient single-test failure: four consecutive
  full-suite runs, all 319 files / 1,879 tests green, plus every full
  run since round 32 clean — the flake has not reproduced and remains
  unidentified, so no code change is warranted; recorded here so a
  recurrence can be correlated.
- Audited the handoff's Earlier chain against the implementation-log
  entry order: every milestone present, none dropped or duplicated.
  Grepped the Svelte tree for skipped tests (none — prior matches were
  ordinary words) and re-read the contracts/validation docs (stable
  definitions, no drift to correct).
- Full standard matrix alongside: `npm run check` 0/0, `npm test`
  319 files / 1,879 passed (×4 consecutive), `test:quality-tools`
  11 passed, `quality:architecture` exit 0, `build` passes (182
  precache entries), plus the headless Helium re-smoke ×3 (title,
  `Add files`, accept coverage, one alive worker, OPFS `izci-v1`,
  zero errors).

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes;
  four consecutive clean runs this round).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium production re-smoke ×3 on `dist/` with
  `?libzci-profile=1` (fresh temp profiles, muted): title `izci`,
  `Add files` renders, accept coverage, one alive worker, OPFS `izci-v1`,
  zero page/console errors (SMOKE PASS ×3).

## 2026-11-10: A2 kind-groups live evidence — last query variant closed

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence slice;
scratch probe deleted after the run). This slice does not close A2.

- Drove the production `profile-owner.worker-*.js` chunk directly in
  headless Helium (fresh temp profile, muted, production `dist/` on a temp
  port with `?libzci-profile=1` loaded so the chunk URL resolves) under a
  throwaway `kindprobe<ts>` profile: ingested two real files, `catalog
  add`ed two audio rows, then ran `catalog_groups` with `by: 'kind'` —
  the one query variant round 34's audit missed (round 34's claim that
  every query shape was evidenced is corrected by this probe).
- Results: add at catalog revision 1 with media `[1, 2]`; kind groups
  return exactly `[{key: ['audio'], count: 2}]` — a single clean group
  key, unlike the two-element artist/album keys. Zero worker, page, and
  console errors throughout. KINDS PASS on the first run. With this, all
  four group-by variants (artist, album, genre, kind) plus every catalog
  command, collection, filter, row fact, image sequence, checkpoint, and
  queue command are live-evidenced headless. The probe script lived
  under the crude-pwa harness and was deleted after the run.
- Truly remaining headless gaps: `finish_scan` (needs scan-staged rows
  from genuine FSA scans), resolved-load playback (stalls pre-worker),
  owner takeover (explicit gap).

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium kind-groups probe: KINDS PASS (one audio group with
  count 2, zero worker/page/console errors).

## 2026-11-10: A2 post-change extended-gates sweep — all repo gates still green

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only verification
sweep; scratch probe deleted after the run). This sweep does not close A2.

- Re-ran the extended repo gates this session last exercised eight rounds
  ago, after the intervening slice/evidence changes (finish_scan contract,
  shuffle invariants, wire-encoding contract, plus live-evidence rounds):
  `test:fixtures` (fixture corpus digests with the pinned toolchain)
  passes 5/5; `multiplayer:protocol:check` passes (no app-protocol drift);
  `i18n:validate` passes (no catalog drift); `desktop:verify` passes
  against the existing outputs (PWA code and precache stay browser-only
  with no native markers/files; desktop bridge and libopenmpt assets only
  in desktop outputs). Same caveat as before: `dist-desktop/` predates the
  slice series (desktop builds need an explicit request, so it was
  verified, not rebuilt).
- Full standard matrix re-run on the unchanged tree alongside: `npm run
  check` 0/0, `npm test` 319 files / 1,879 passed, `test:quality-tools`
  11 passed, `quality:architecture` exit 0, `build` passes (182 precache
  entries), plus the headless Helium re-smoke ×3 (title, Add files,
  accept coverage, one alive worker, OPFS `izci-v1`, zero errors).

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes) plus
  `npm run test:fixtures`: 1 file / 5 passed.
- `npm run test:quality-tools`: 11 passed; `npm run
  multiplayer:protocol:check` exit 0; `npm run i18n:validate` exit 0;
  `npm run desktop:verify` exit 0 (read-only against existing outputs);
  `npm run build` passed (PWA precache 182 entries, 19,576.08 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke ×3 on production `dist/` with
  `?libzci-profile=1` (fresh temp profiles, muted): SMOKE PASS ×3, zero
  page/console errors.

## 2026-11-10: A2 ratings/album-groups live evidence — rate/clear echo end to end

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence slice;
scratch probe deleted after the run). This slice does not close A2.

- Drove the production `profile-owner.worker-*.js` chunk directly in
  headless Helium (fresh temp profile, muted, production `dist/` on a temp
  port with `?libzci-profile=1` loaded so the chunk URL resolves) under a
  throwaway `rateprobe<ts>` profile: ingested two real files, `catalog
  add`ed two audio rows with distinct albums, then ran the remaining
  unevidenced paths — `catalog_groups` with `by: 'album'`, the `rate`
  catalog command, and a facts re-read via `catalog_query` after each
  mutation.
- Results: add at catalog revision 1 with media `[1, 2]`; album groups
  return two groups with keys naming both albums and one row each; `rate`
  (8) lands at catalog revision 2 with the re-queried row facts echoing
  `rating: 8`; `rate` (0) lands at revision 3 with facts back at
  `rating: 0` (the 0-clears semantic holds live). Zero worker, page, and
  console errors throughout. RATE PASS on the first run. This closes the
  last headless-reachable catalog read/write paths: every catalog command
  (`add`, `favorite`, `rate`, `bookmark`, `remove_bookmark`, `remove`,
  `remove_root`, `root`, `begin_scan`, `cancel_scan`) and every query
  shape (all/library/favorites/search/paging, artist/genre/album/kind
  filters, artist/genre/album groups, collections, image rows, captured
  sequences) is now live-evidenced. The probe script lived under the
  crude-pwa harness and was deleted after the run.
- Limits: `finish_scan` still needs scan-staged rows (genuine FSA
  handles); managed scans still need genuine FSA handles; owner takeover
  stays an explicit gap.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,879 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium rates probe: RATE PASS (album groups name both albums
  with one row each, rate 8 echoes, rate 0 clears, zero worker/page/
  console errors).

## 2026-11-10: A2 hundred-fifty-first slice — worker→core wire-encoding contract

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (test-only hardening of the
worker→core boundary; no src changes beyond the test). This slice does not
close A2.

- Followed up the slice-145 encoding fix with a systematic Svelte-vs-crude
  audit of every worker route: `request`, `catalog_request`,
  `catalog_query`, `image_sequence`, `cancel_scan`, `finish_scan`,
  `restore`, `snapshot`, `managed_roots`, `begin_scan`, and `bookmarks`
  all pass their arguments through byte-identically to the crude reference
  consumer — the double-encoded `by` was the only divergence, already
  fixed. The audit found no second instance.
- Locked the parity in with a wire-contract test block asserting the exact
  core-call arguments per route: `JSON.stringify(command|query)` payloads,
  bare `by` selectors, `BigInt` occurrence/root ids, bare tokens, and
  no-arg calls where the protocol takes none. Mocks previously accepted
  any encoding, which is how the double-encoding survived unit tests and
  only surfaced live.
- Seams stay at ~129 files: this slice extends the owner-handlers tests
  only — no new seam, no production-code change.

## 2026-11-10: A2 playback-stall localization — stall is pre-worker, shell-side

Status: **investigated; check/test/build/Helium smoke green**. No code,
worker, transport, or default-behavior changes (docs-only diagnostic;
scratch probe deleted after the run). This note does not close A2.

- Followed up the round-31 boundary with a read-only diagnostic run:
  same headless Helium setup, ingest a real 30 s Opus file, click play,
  then watch 20 s for worker targets (`worker` events), WASM/resource
  fetches, failed requests, and UI state.
- Result: the UI acknowledges the click (`Play playback` → `Loading
  track…`, button disabled, time frozen at 00:00) but nothing else ever
  happens — zero new worker targets, zero WASM fetches, zero failed
  requests, zero page/console errors. The stall sits in the Svelte
  shell's load/materialization dispatch, *before* any decode worker
  spawns or any engine/network activity — consistent with a
  File-System-Access/permission or handle-restore hang in
  materialization, i.e. the same FSA family as the managed-scan
  boundary, not the audio stack (AudioContext itself was already
  proven fine headless in round 31).
- Standing result unchanged: headless Helium stays a shell/worker/OPFS
  inspector; headed Helium remains the playback gate. No transport-side
  reason to re-attempt headless UI playback was found; the diagnostic
  narrows any future debugging to shell-side load/materialization.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,878 passed (unchanged, no src changes; one transient single-test failure on the first run, clean on two consecutive reruns).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.08 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium playback diagnostic: no worker/resource activity after
  the acknowledged play click; UI holds `Loading track…`, zero errors.

## 2026-11-10: A2 headless-playback boundary — resolved-load playback stalls at track load

Status: **investigated; check/test/build/Helium smoke green**. No code,
worker, transport, or default-behavior changes (docs-only boundary note;
scratch probes deleted after the runs). This note does not close A2.

- Attempted resolved-load playback of a real 30 s Opus fixture through
  the production Svelte shell in headless Helium (fresh temp profile,
  muted, `--autoplay-policy=no-user-gesture-required`, no user data):
  ingest works (queue shows `long OPUS 00:30`), row selection works, the
  Play button enables — but after clicking play the transport stalls at
  `Loading track…` with zero page/console errors and the position never
  advances; pause never becomes available. Retried with the same result
  after confirming the button enables only once loading is offered.
- Ruled out: AudioContext itself runs fine headless (constructor
  present, starts `running`, `resume()` resolves, 44.1 kHz) and the
  worklet loader reports errors normally, so the stall is downstream in
  the Svelte shell load pipeline (materialization → decode → engine
  attach), not the audio clock or the autoplay policy. Deep transport
  debugging is out of scope for the headless harness.
- Standing result: headless Helium stays a shell/worker/OPFS inspector,
  not a playback rig — same class of boundary as genuine-FSA managed
  scans. Headed Helium remains the playback gate (real tracks across
  streams/OpenMPT/Hively were played there). Future sessions should not
  re-attempt headless UI playback without a transport-side reason; the
  scratch probes are deleted and this note records the boundary.
- The round's verification still ran the full matrix green (see below),
  including the standard production re-smoke ×3.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,878 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.14 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium production re-smoke ×3 on `dist/` with
  `?libzci-profile=1` (fresh temp profiles, muted): title `izci`,
  `Add files` renders, accept coverage, one alive worker, OPFS `izci-v1`,
  zero page/console errors (SMOKE PASS ×3).

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`profile-owner-handlers`): 6 passed.
- Full verification rerun 2026-11-10 (slice 151): `npm test` 319 files /
  1879 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.08 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-fiftieth slice — shuffle model invariants

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or production-behavior changes (test-only hardening of the
slice-147 shuffle composer against the real core move semantics; no src
changes). This slice does not close A2.

- Verified the Svelte shuffle composition against the actual Rust core
  (`profile.rs` `Move`: require id, bounds-check `index` against the
  pre-remove length, remove-then-insert at index) — exactly the
  remove-then-insert simulation the composer relies on, so posted `move`
  batches land the Fisher-Yates order with no drift between the Svelte
  and core meanings of an absolute index.
- Added a model-based invariant test: a core-faithful queue model applies
  every posted command, and across 5 seeds × 7 sizes (0–40 occurrences)
  the model always equals an independently computed reference shuffle
  with matching outcome counts — covering the composition end to end
  rather than one pinned example. This also closes the one untested
  seam-adjacent question left open: randomize no longer has any
  example-only coverage.
- Seams stay at ~129 files; no new seam, no production-code change.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`queue-order-edit-map`): 19 passed.
- Full verification rerun 2026-11-10 (slice 150): `npm test` 319 files /
  1878 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.14 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-forty-ninth slice — finish_scan single-envelope contract

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing worker route simplified to
the one real contract; bindings untouched). This slice does not close A2.

- Audited `routeFinishScan` against the Rust core (`catalog::mutation`):
  a `finish_scan` catalog command always returns the full catalog outcome
  envelope with the summary at `scan` — there is no bare-summary shape,
  so the Svelte fallback branch (validate a bare `scan` summary) was dead
  code no live run could ever exercise and no test covered.
- Turned the route into the single-shape reader: validate the outcome
  envelope, require a non-null `scan`, validate the summary, return it.
  Extended the handler test with a missing-summary rejection case (full
  outcome with `scan: null` throws before touching a summary shape).
  The existing scan-lifecycle test already pins the happy path.
- Seams stay at ~129 files: this slice extends the owner-handlers seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`profile-owner-handlers`): 5 passed.
- Full verification rerun 2026-11-10 (slice 149): `npm test` 319 files /
  1877 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.08 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.
## 2026-11-10: A2 navigation live evidence — play/next/previous end to end

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence slice;
scratch probe deleted after the run). This slice does not close A2.

- Drove the production `profile-owner.worker-*.js` chunk directly in
  headless Helium (fresh temp profile, muted, production `dist/` on a temp
  port with `?libzci-profile=1` loaded so the chunk URL resolves) under a
  throwaway `navprobe<ts>` profile: ingested three real files, then issued
  manual-navigation queue commands — `play`, non-Ended `next`,
  `previous` with zero position — reading back the current occurrence via
  `restore` after each step.
- Results: ingest appended `[1, 2, 3]`; `play(1)` lands at revision 2
  with `restore` returning occurrence 1; `next(ended:false)` lands at
  revision 3 with current advanced to 2; `previous(position_seconds: 0)`
  lands at revision 4 with current back at 1 (zero position always steps
  back rather than restarting, regardless of the restart threshold).
  Zero worker, page, and console errors throughout. NAV PASS on the first
  run. This evidences the slice-137 manual-navigation path live
  (start/next/previous posting, including the manual-vs-Ended `next`
  distinction at the core level).
- Limits: the Ended advance needs an Ended engine snapshot (transport
  attached); managed scans still need genuine FSA handles; owner takeover
  stays an explicit gap.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,876 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.14 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium navigation probe: NAV PASS (current 1 → 2 → 1 via
  play/next/previous, zero worker/page/console errors).

## 2026-11-10: A2 image-sequence live evidence — captured image order end to end

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence slice;
scratch probe deleted after the run). This slice does not close A2.

- Drove the production `profile-owner.worker-*.js` chunk directly in
  headless Helium (fresh temp profile, muted, production `dist/` on a temp
  port with `?libzci-profile=1` loaded so the chunk URL resolves) under a
  throwaway `imageprobe<ts>` profile: ingested two repo-icon PNGs,
  `catalog add`ed two `image` media rows pointing at the ingested source
  keys, then ran the kind-filtered `catalog_query` and the
  `image_sequence` owner channels against the new media.
- Results: ingest appended `[1, 2]`; `add` at catalog revision 1 with
  media `[1, 2]`; kind filter returns both image rows; `image_sequence`
  returns the captured order `[1, 2]` at revision 1. Zero worker, page, and
  console errors throughout. IMAGESEQ PASS on the first run. This
  evidences the slice-123 entry-reads `imageSequence` path and image-kind
  catalog rows live; the null path (no images) is covered by the
  query-shape unit tests. The probe script lived under the crude-pwa
  harness and was deleted after the run.
- Limits: managed scans still need genuine FSA handles; owner takeover
  stays an explicit gap.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,876 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.14 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium image-sequence probe: IMAGESEQ PASS (kind filter 2
  rows, ordered captured sequence [1, 2], zero worker/page/console
  errors).

## 2026-11-10: A2 extended-gates sweep — fixtures, protocol, i18n, desktop boundary all green

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only verification
slice). This slice does not close A2.

- Ran the repo gates this session had never exercised: `test:fixtures`
  (fixture corpus digests with the pinned toolchain) passes 5/5;
  `multiplayer:protocol:check` passes (no app-protocol drift — expected,
  as no slice touched the protocol); `i18n:validate` passes (no catalog
  drift — expected, as no slice added UI strings); `desktop:verify`
  passes against the existing outputs (PWA code and precache stay
  browser-only with no native markers/files; desktop bridge, libopenmpt
  WASM, worklet, and decoder worker present only in desktop assets).
  Caveat: `dist-desktop/` predates the slice series (desktop builds need
  an explicit request, so it was verified, not rebuilt) — the check
  confirms placement invariants, not current seam code.
- Full standard matrix re-run on the unchanged tree alongside: `npm run
  check` 0/0, `npm test` 319 files / 1,876 passed, `test:quality-tools`
  11 passed, `quality:architecture` exit 0, `build` passes (182 precache
  entries), plus the headless Helium re-smoke ×3 (title, Add files,
  accept coverage, one alive worker, OPFS `izci-v1`, zero errors).

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,876 passed (unchanged, no src changes) plus
  `npm run test:fixtures`: 1 file / 5 passed.
- `npm run test:quality-tools`: 11 passed; `npm run
  multiplayer:protocol:check` exit 0; `npm run i18n:validate` exit 0;
  `npm run desktop:verify` exit 0 (read-only against existing outputs);
  `npm run build` passed (PWA precache 182 entries, 19,576.14 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke ×3 on production `dist/` with
  `?libzci-profile=1` (fresh temp profiles, muted): SMOKE PASS ×3, zero
  page/console errors.

## 2026-11-10: A2 collections/filters/output live evidence — reads plus level echo end to end

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence slice;
scratch probe deleted after the run). This slice does not close A2.

- Drove the production `profile-owner.worker-*.js` chunk directly in
  headless Helium (fresh temp profile, muted, production `dist/` on a temp
  port with `?libzci-profile=1` loaded so the chunk URL resolves) under a
  throwaway `readprobe<ts>` profile: ingested two real files, `catalog
  add`ed two audio media rows with distinct title/artist/album/genre
  metadata, then ran the remaining read paths — `catalog_query` with
  artist/genre/kind filters, the `favorites` collection before and after a
  `favorite` command — plus `volume`/`mute` queue commands, reading the
  snapshot settings echo after each.
- Results: add at catalog revision 1 with media `[1, 2]`; artist filter
  narrows to media 1 (`Alpha`), genre filter to media 2 (`Jazz`), kind
  filter covers both rows; `favorites` reads 0 rows before and media
  `[2]` after favoriting; `volume` (0.7) and `mute` (true) land at queue
  revisions 4/5 with the published snapshot settings echoing 0.7 and
  true. Zero worker, page, and console errors throughout. READS PASS on
  the first run. This completes the live read matrix (paging, search,
  groups, filters, collections) and evidences the slice 139 output-level
  seams live. The probe script lived under the crude-pwa harness and was
  deleted after the run.
- Limits: source_key/root-filtered queries need scan-staged memberships;
  transport-affecting commands during real playback remain unevidenced;
  managed scans still need genuine FSA handles; owner takeover stays an
  explicit gap.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,876 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.14 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium reads probe: READS PASS (filters narrow correctly,
  favorites collection flips 0 → [2], volume/mute echo in snapshots,
  zero worker/page/console errors).

## 2026-11-10: A2 queue-mutation live evidence — play/move/up-next/remove end to end

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence slice;
scratch probe deleted after the run). This slice does not close A2.

- Drove the production `profile-owner.worker-*.js` chunk directly in
  headless Helium (fresh temp profile, muted, production `dist/` on a temp
  port with `?libzci-profile=1` loaded so the chunk URL resolves) under a
  throwaway `queueprobe<ts>` profile: ingested three real files (opus, mp3,
  ogg) with `open: false`, then ran the queue-mutation lifecycle through
  the `queue` channel — `play`, `move`, `up_next`, `clear_up_next`,
  `remove` — reading the published snapshot queue (`items`, `current`,
  `up_next`) after every step.
- Results: ingest appended `[1, 2, 3]` (items `[1, 2, 3]`, current null,
  revision 1); `play(2)` lands at revision 2 with `restore` returning the
  occurrence-2 load; `move(3, 0)` lands at revision 3 with items
  `[3, 1, 2]`; `up_next(1)` lands at revision 4 with `up_next` `[1]`;
  `clear_up_next` lands at revision 5 with `up_next` `[]`;
  `remove(1)` lands at revision 6 with items `[3, 2]` and current still
  2. Revisions strictly increase 1–6. Zero worker, page, and console
  errors throughout. QUEUE PASS on the first run. This evidences the
  slice 131/136/137/138 posting seams live (append via ingest, order
  edits, navigation start, up-next single + clear).
- Limits: transport-affecting commands (`next(ended)`, volume/mute during
  playback) still need the attached engine; managed scans still need
  genuine FSA handles; owner takeover stays an explicit gap.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,876 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.14 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium queue probe: QUEUE PASS (play/move/up_next/
  clear/remove lifecycle with exact order/current/up-next tracking,
  revisions 1–6, zero worker/page/console errors).

## 2026-11-10: A2 hundred-forty-eighth slice — replace-all composer

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing order-edit seam extended
with the replacement composer; bindings untouched). This slice closes the
open randomize/replace-all question from the order-edit seam and does not
close A2.

- Decided the remaining half: replace-all composes from `remove` (one per
  live occurrence, in order) plus `append` batches (reusing the append
  splitter budgets and validation). Removes go first for a clean handoff,
  mirroring the legacy clear-then-set; an empty track list plans to
  removes only (the legacy `replaceAll([])` clear path), and empty
  occurrences plus empty tracks plan to no commands; selection/navigation
  reset stays caller-side like the legacy shell. `postReplaceAll` posts
  the sequence through `executeOwnerCommand`, mirroring the other batch
  posters — a failing command rejects after earlier commands landed.
- Extended the order-edit tests with composer cases (removes-then-appends
  order with per-batch staged keys, removes-only clear path, empty
  no-op, invalid/duplicate/non-array rejections) and posting cases
  (in-order outcomes, empty resolution without client contact, failure
  propagation).
- Seams stay at ~129 files: this slice extends the order-edit seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`queue-order-edit-map`, `append-batch`): 27 passed.
- Full verification rerun 2026-11-10 (slice 148): `npm test` 319 files /
  1876 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.14 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-forty-seventh slice — randomize shuffle composer

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing order-edit seam extended
with the shuffle composer; bindings untouched). This slice does not close
A2.

- Decided the open randomize question from the order-edit seam: shuffle
  composes from `move` with no core changes. `planRandomizeMoves` runs
  Fisher-Yates over a copy of the live occurrence order (same loop
  direction and bounds as legacy `randomize`, randomness injected with
  `Math.random` as default), then emits one absolute `move(id, index)`
  per displaced item in target order — after step `i`, positions `0..i`
  hold their targets, so later moves never disturb them. Empty and
  single-item inputs plan to no moves (vacuous shuffle, mirroring the
  legacy no-op); duplicate/invalid ids and out-of-range draws throw
  before anything posts. `postRandomizeMoves` posts the batch
  sequentially through `executeOwnerCommand`, mirroring
  `postUpNextBatch`. Replace-all stays open (needs remove-all plus
  `append` with navigation/selection policy — its own slice).
- Extended the order-edit tests with composer cases (pinned permutation
  to exact moves, ordered/empty/singleton no-ops, invalid-id/duplicate/
  bad-draw rejections) and posting cases (in-order outcomes, no-op
  resolution without client contact, failure propagation).
- Seams stay at ~129 files: this slice extends the order-edit seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`queue-order-edit-map`): 12 passed.
- Full verification rerun 2026-11-10 (slice 147): `npm test` 319 files /
  1870 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.14 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-forty-fourth slice — restore-flow execution composer

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing restore planner extended
with the missing execution step; bindings untouched). This slice does not
close A2.

- Audited the restore chain: `planRestoredPlayback` pins the load → access
  → transport-guard planning, and the owner client pins the async
  `restore` call — but nothing pinned the full restore-then-plan execution
  in one call, so every cold start, reload, and owner handoff would
  re-derive it by hand and could play unrestored loads or skip the access
  mapping (wait vs grant-and-retry vs re-add).
- Extended `restore-flow.ts` with `runRestoreFlow(client, registry,
  access)`: issues `restore` through the owner client and plans the
  result, returning the `RestorePlan`. Owner failures (stalled worker,
  exhausted request budget) reject before any plan exists. Extended the
  test with execution cases (select-track on an empty queue, play on a
  resolved load with granted access, grant-and-retry/wait mapping for
  unresolvable loads, failure propagation without planning).
- Seams stay at ~129 files: this slice extends the restore-flow seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`restore-flow`, `document-tick-loop`): 16 passed.
- Full verification rerun 2026-11-10 (slice 144): `npm test` 319 files /
  1863 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,575.98 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-forty-sixth slice — shared group-by validator

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (validation hardening across six
seams; bindings untouched). This slice does not close A2.

- Audited the group-by validation chain after the slice-145 encoding fix:
  the worker now passes the bare variant, but the Svelte-side
  `serializeCatalogGroupBy` helper it replaced never validated anything —
  and five call sites (browse-map, owner-client, forwarded-request,
  profile-protocol, and the old worker route) invoked it as if it did.
  The real allowlist lived only in `planCatalogBrowse` plus (since 145)
  the worker route, so a typo'd selector from any other caller would
  travel to the request table and fail only at core.
- Replaced the misleading serializer with `validateCatalogGroupBy`
  (single allowlist, same `Invalid catalog group-by` message so existing
  tests hold) in `catalog-groups.ts`; removed the now-unused export and
  its JSON-output test. Swapped all five call sites to the validator —
  including the worker route, replacing the slice-145 inline check — and
  pinned the bare pass-through plus rejection-without-core-contact in the
  handler tests and an owner-client no-post rejection case.
- Seams stay at ~129 files; the export count drops by one (no new seam).

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (groups, browse, owner-client, forwarded-request,
  profile-protocol, owner-handlers): 42 passed.
- Full verification rerun 2026-11-10 (slice 146): `npm test` 319 files /
  1864 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.14 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 artwork positive-path live evidence — embedded cover end to end

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence slice;
scratch probe deleted after the run). This slice does not close A2.

- Drove the production `profile-owner.worker-*.js` chunk directly in
  headless Helium (fresh temp profile, muted, production `dist/` on a temp
  port with `?libzci-profile=1` loaded so the chunk URL resolves) under a
  throwaway `artprobe<ts>` profile: attached the repo PWA icon
  (`public/icons/izci-file.png`) as MP3 APIC cover art with ffmpeg
  (`-c copy`, audio bytes untouched), ingested it, `catalog add`ed one
  audio media row pointing at the ingested source key, then ran the
  `artwork` and `rendition` (artwork, 256) transient job channels against
  the new media id.
- Results: ingest appended `[1]`; `add` at catalog revision 1 with media
  `[1]`; `artwork` returns the embedded cover verbatim (image/png, 21,284
  bytes — the icon byte count); `rendition` returns 18,547 PNG bytes at
  256×256 (`cache: miss` on the cold profile). Zero worker, page, and
  console errors throughout. ARTWORK PASS on the first run. Together with
  the lyrics positive-path probe this completes the transient-jobs matrix
  live (null paths were already evidenced on coverless fixtures). The
  probe script lived under the crude-pwa harness (with its temp ffmpeg
  output cleaned up) and was deleted after the run.
- Limits: managed scans still need genuine FSA handles; owner takeover
  stays an explicit gap.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,864 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.07 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium artwork probe: ARTWORK PASS (21,284 cover bytes →
  18,547 rendition PNG bytes at 256×256, zero worker/page/console errors).

## 2026-11-10: A2 lyrics positive-path live evidence — embedded tags end to end

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence slice;
scratch probe deleted after the run). This slice does not close A2.

- Drove the production `profile-owner.worker-*.js` chunk directly in
  headless Helium (fresh temp profile, muted, production `dist/` on a temp
  port with `?libzci-profile=1` loaded so the chunk URL resolves) under a
  throwaway `lyricprobe<ts>` profile: built a tiny tagged Opus fixture
  with ffmpeg (`-c:a copy` of the `stereo.opus` bytes plus title/artist
  and a two-line `lyrics` tag), ingested it, `catalog add`ed one audio
  media row pointing at the ingested source key, then ran the `lyrics`
  transient job channel against the new media id.
- Results: ingest appended `[1]`; `add` at catalog revision 1 with media
  `[1]`; `lyrics` returns a full document with 2 timestamped lines
  (`{time_ms: 100, text: "Line one"}` first) — the positive path the
  transient-jobs probe could not show (its coverless fixtures returned
  null). Zero worker, page, and console errors throughout. LYRICS PASS on
  the first run. The probe script lived under the crude-pwa harness (with
  its temp ffmpeg output cleaned up) and was deleted after the run.
- Limits: artwork positive path (embedded cover bytes → rendition bytes)
  remains headless-unevidenced; managed scans still need genuine FSA
  handles; owner takeover stays an explicit gap.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,864 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,576.07 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium lyrics probe: LYRICS PASS (2 timestamped lines from
  embedded tags, zero worker/page/console errors).

## 2026-11-10: A2 hundred-forty-fifth slice — catalog_groups encoding fix

Status: **implemented; check/test/build/Helium evidence passed**. Worker
encoding fix plus regression tests; no transport or default-behavior
changes. This slice does not close A2.

- A new catalog query-path live probe (ingest two files, add with distinct
  genre/artist metadata, then groups/paging/search/favorites reads) failed
  on its first run: every `catalog_groups` call rejected live with
  `unknown variant '"genre"'`. Root cause at the worker→core boundary:
  `routeCatalogGroups` passed `JSON.stringify(by)` to core, but the Rust
  binding (`libzci-web`) already JSON-wraps the selector
  (`serde_json::from_value(Value::String(by))`), so core received the
  double-encoded `"genre"` and rejected the quoted variant. The crude
  passes the selector bare and works — the Svelte worker was the odd one
  out. Svelte unit tests could not catch this (they stub core and never
  assert the wire encoding).
- Fixed `routeCatalogGroups` to pass the validated bare variant (plus an
  explicit allowlist rejection before touching core, and renamed the
  misleading `byJson` interface param to `by`). Extended the handler test
  to pin the bare pass-through (`toHaveBeenCalledWith('artist', …)` —
  would have caught the bug) and rejection of unknown selectors without
  core contact.
- Re-ran the live probe against the fixed build: QUERY PASS — add rev 1
  with media [1, 2]; genre rollup Jazz/Rock 1 each; artist rollup
  Alpha/Beta 1 each; paging covers both rows distinctly; title search
  narrows to 1 row; empty favorites collection reads 0 rows; zero worker,
  page, and console errors. The scratch probe lived under the crude-pwa
  harness and was deleted after the run.
- Seams stay at ~129 files: this slice extends the owner-handlers seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke plus the live proof):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`profile-owner-handlers`, `catalog-browse-map`): 9 passed.
- Full verification rerun 2026-11-10 (slice 145): `npm test` 319 files /
  1864 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,576.07 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium live query probe against production `dist/` with
  `?libzci-profile=1` (fresh temp profile, muted): QUERY PASS —
  groups/paging/search/favorites read paths, zero worker/page/console
  errors.
- Headless Helium re-smoke on the same build (fresh temp profile, muted,
  60 s Node-side OPFS poll): page title `izci`, `Add files` renders,
  hidden file-input accept covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`,
  the `profile-owner.worker-*.js` chunk requested with one alive worker
  target, OPFS root holds `izci-v1`, zero page/console errors.

## 2026-11-10: A2 scan-call live evidence — begin plan, FSA-boundary failure, cancel

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence slice;
scratch probe deleted after the run). This slice does not close A2.

- Drove the production `profile-owner.worker-*.js` chunk directly in
  headless Helium (fresh temp profile, muted, production `dist/` on a temp
  port with `?libzci-profile=1` loaded so the chunk URL resolves) under a
  throwaway `scanprobe<ts>` profile: spawned the worker as
  `{ type: 'module' }` in-page, `catalog root`-added one manual managed
  root (shape-validated `browser_handle` locator — no genuine FSA handle,
  the one item with no headless path), then issued `begin_scan` and, after
  the async run had room to report, `cancel_scan`.
- Results: root add lands at catalog revision 1 with root id 1;
  `begin_scan` issues a real plan (`scan-1-<uuid>`, root 1, max_batch
  256); published scan states walk `idle → idle → scanning → failed →
  `idle` — the worker engaged the run and failed cleanly at the directory
  access boundary (no handle to restore), then the cancel returned it to
  idle; `cancel_scan` acknowledges with null; `roots` still holds the 1
  root. Zero worker, page, and console errors throughout. SCAN-CALL PASS
  on the first run.
- Limits: managed-scan *execution* (enumeration/probe/stage/reconcile
  against genuine FSA directories) remains the one Next §1 item without a
  headless path; owner takeover stays an explicit gap. This evidences the
  slice 120/126 scan-call seams live (plan issuance, token validation,
  cancel acknowledgement); only the FSA-boundary failure itself is new
  behavior observed, and the worker already owns it.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,859 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,575.98 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium scan probe: SCAN-CALL PASS (root 1 + begin plan +
  scanning→failed→idle + cancel null + roots preserved, zero
  worker/page/console errors).

## 2026-11-10: A2 catalog-lifecycle live evidence — facts/roots/remove end to end

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence slice;
scratch probe deleted after the run). This slice does not close A2.

- Drove the production `profile-owner.worker-*.js` chunk directly in
  headless Helium (fresh temp profile, muted, production `dist/` on a temp
  port with `?libzci-profile=1` loaded so the chunk URL resolves) under a
  throwaway `catalogprobe<ts>` profile: spawned the worker as
  `{ type: 'module' }` in-page, ingested a real `stereo.opus` fixture,
  `catalog add`ed one audio media row pointing at the ingested source key,
  then ran the full catalog lifecycle through the `catalog` channel:
  `favorite` → `rate` (9) → `bookmark` (42.5 s, "chorus") →
  `bookmarks` query → `remove_bookmark` → `bookmarks` re-query →
  `root` add (shape-validated `browser_handle` locator, no genuine handle)
  → `roots` query → `remove_root` → `roots` re-query → `remove`
  (media batch).
- Results: add lands at catalog revision 1 with media `[1]` (`all` and
  `library` collections both hold 1 row); favorite/rate/bookmark land at
  revisions 2/3/4 with bookmark id 1; `bookmarks` returns the mark with
  label "chorus"; `remove_bookmark` at revision 5 clears it (0 rows);
  `root` at revision 6 with root id 1 (`roots` holds 1 row);
  `remove_root` at revision 7 clears it (0 roots); `remove` at revision 8
  drops library membership (`library` 1 → 0) while the `all` collection
  keeps the identity row — exactly the designed core semantic ("Removal
  drops membership only, preserving facts and identity"). Revisions
  strictly increase 1–8 across the run. Zero worker, page, and console
  errors throughout. CATALOG PASS on the second run: the first attempt
  wrongly expected `remove` to delete the identity row; the Rust core
  (`mutation.rs`) and the `Collection::Library` vs `Collection::All`
  split (`query.rs`) confirm membership-drop is the designed behavior, so
  the probe asserts `library` 0 with `all` 1.
- Limits: managed scans still need genuine FSA handles; owner takeover
  stays an explicit gap. This evidences the slice 132/133/134/135 posting
  seams live (unit-level posting coverage is in their slices); scan
  staging/`add` from real scans remains headless-unevidenced.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,859 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,575.98 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium catalog probe: CATALOG PASS (add/favorite/rate/
  bookmark/removeBookmark/root/removeRoot/remove lifecycle, revisions
  1–8 strictly increasing, label round-trip, membership-drop semantics,
  zero worker/page/console errors).

## 2026-11-10: A2 checkpoint/settings live evidence — queue commands end to end

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence slice;
scratch probe deleted after the run). This slice does not close A2.

- Drove the production `profile-owner.worker-*.js` chunk directly in
  headless Helium (fresh temp profile, muted, production `dist/` on a temp
  port with `?libzci-profile=1` loaded so the chunk URL resolves) under a
  throwaway `checkpointprobe<ts>` profile: spawned the worker in-page,
  ingested a real `stereo.opus` fixture (ephemeral source, live File kept
  in the worker map), then posted a `checkpoint` queue command
  (`position_seconds` 12.5) and a full `settings` queue command row
  (shuffle, `all` repeat, 3 s restart, 0.5 volume, track RG +1.5 dB, 45 s
  play-count threshold).
- Results: ingest appended `[1]`; checkpoint outcome at queue revision 3;
  settings outcome at queue revision 4 with the published snapshot echoing
  the full row verbatim; `restore` returns the occurrence-1 load with
  `position_seconds` 12.5 (the checkpoint position carried into the
  reported load) and `autoplay` false. Zero worker, page, and console
  errors throughout. CHECKPOINT PASS on the first run.
- Probe-side lessons (no app behavior involved): the chunk must be spawned
  as `{ type: 'module' }` (classic construction fails on its ESM syntax —
  the app does the same), and a first-load service-worker takeover can
  reload the page mid-probe, so the script settles after load and retries
  the atomic in-page run on navigation errors with a fresh profile name.
  The probe script lived under the crude-pwa harness and was deleted after
  the run.
- Limits: managed scans still need genuine FSA handles; owner takeover
  stays an explicit gap. This evidences the slice 140/142 posting seams
  live; unit-level posting coverage is in their slices.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,859 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,575.98 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium checkpoint probe: CHECKPOINT PASS (ingest [1] +
  checkpoint rev 3 + settings rev 4 with verbatim row echo + restore
  occurrence 1 at 12.5 s, zero worker/page/console errors).

## 2026-11-10: A2 hundred-forty-third slice — document tick run composer

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing loop extended with the
missing cycle composer; bindings untouched). This slice does not close A2.

- Audited the document cycle: `DocumentTickLoop.tick` owns the timing,
  `planDocumentDispatch` composes the ordered commands plus the transport
  load, and `postDocumentDispatch` posts them — but nothing pinned the
  full tick → resolve → dispatch → post cycle in one call, so the future
  flag-gated document loop would re-derive the composition by hand and
  could resolve a different load than the tick saw or drop the transport
  load.
- Extended `document-tick-loop.ts` with `runDocumentTick(client, loop,
  input, adapterOptions?)`: ticks the loop, resolves the tick load through
  the registry, composes the dispatch, and posts its commands in order
  through `postDocumentDispatch` — returning the owner outcomes with the
  transport load for the caller to materialize. Empty cycles resolve
  without touching the client. Extended the test with cycle cases (play
  cycle posts the checkpoint and returns the load, empty wait cycle
  untouched, Ended cycle posts checkpoint + advance with no load,
  missing-file cycle surfaces grant-and-retry with the checkpoint still
  posted). The first draft of the missing-file case expected the
  dispatch-level inconsistency throw; the run showed the tick plans
  grant-and-retry for unresolvable loads instead (the throw only guards
  direct `planDocumentDispatch` callers) — corrected to pin the actual
  contract.
- Seams stay at ~129 files: this slice extends the tick-loop seam instead
  of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`document-tick-loop`, `document-dispatch`,
  `document-post`): 17 passed.
- Full verification rerun 2026-11-10 (slice 143): `npm test` 319 files /
  1859 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,575.98 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-forty-second slice — checkpoint posting steps

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing schedule boundary extended
with its missing consumers; bindings untouched). This slice does not close
A2.

- Audited the checkpoint chain: `buildProgressCheckpoint` pins the 2 s
  throttle gate + frames→seconds conversion and `buildCheckpointCommand`
  pins event-edge construction — but nothing pinned the schedule → post
  composition, so future transport wiring could bypass the throttle gate,
  hand-route the channel, or post a gated-out (`null`) plan.
- Extended `checkpoint-schedule.ts` with `postProgressCheckpoint(client,
  progress)` (builds via the existing gate; closed gates resolve to `null`
  without touching the client) and `postCheckpointCommand(client,
  positionSeconds, subsong)` for event edges (bypassing the throttle by
  design). Both post through `executeOwnerCommand` (queue-channel per the
  router); invalid frames/rates throw before anything posts. Extended the
  test with posting cases (open-gate post with frame conversion, closed
  gates resolving to null untouched, event-edge post, invalid-frame
  rejection, plus a catalog-channel refusal guard on the stub). The doc
  comment needed a full-file rewrite after overlapping edits mangled it
  (verified clean by `check` + the focused run).
- Seams stay at ~129 files: this slice extends the checkpoint seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`checkpoint-schedule`, `settings-sync`): 16 passed.
- Full verification rerun 2026-11-10 (slice 142): `npm test` 319 files /
  1855 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,575.98 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-forty-first slice — settings-sync posting step

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing change detector extended
with its missing consumer; bindings untouched). This slice does not close
A2.

- Audited the settings-sync chain: `SettingsSync.planSettings` pins the
  row-change dedupe (first plan sends, identical rows suppress, invalid
  rows throw without poisoning last-sent), but nothing pinned the dedupe
  → post composition — future store wiring could bypass the sync and
  flood the 32-request owner table with identical rows on every store
  tick, or post a suppressed (`null`) plan.
- Extended `settings-sync.ts` with `postSyncedSettings(client, sync,
  settings)`: plans through the instance and posts only on change through
  `executeOwnerCommand` (queue-channel per the router), returning the
  owner outcome — or `null` for suppressed duplicates without touching
  the client. Invalid rows throw before touching the client or the sync
  state. Extended the test with posting cases (changed rows post with
  exact outcomes, duplicates suppress without touching the client,
  invalid rows reject without poisoning sync state, plus a
  catalog-channel refusal guard on the stub). The first draft of the
  invalid-row case threw in the test helper (which validates eagerly)
  instead of inside the post step; fixed by spreading past the helper so
  the row is built invalid inside the system under test.
- Seams stay at ~129 files: this slice extends the settings-sync seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`settings-sync`, `settings-toggle-map`): 18 passed.
- Full verification rerun 2026-11-10 (slice 141): `npm test` 319 files /
  1851 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,575.98 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-fortieth slice — settings-toggle posting step

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing dispatcher extended with
its missing consumer; bindings untouched). This slice does not close A2.

- Audited the settings-toggle chain: `planSettingsToggle` pins the
  next-value policy, `applySettingsToggle` folds it into a snapshot copy,
  and the row/command builders pin the rest — but nothing pinned the full
  toggle → snapshot → row → command → post path, so future playback UI
  could bypass validation, skip the row mapping, or hand-route the
  channel for the one settings write that flows through a toggle.
- Extended `settings-toggle-map.ts` with `postSettingsToggle(client,
  snapshot, intent)`: plans via the existing dispatcher, folds into a
  snapshot copy, maps through `svelteSettingsToCore`, builds via
  `buildSettingsCommand`, and posts the single `settings` command through
  `executeOwnerCommand` (queue-channel per the router), collecting the
  owner outcome. The caller's snapshot is never mutated. Extended the
  test with posting cases (shuffle + repeat toggles with exact
  queue-channel commands and outcomes, snapshot immutability,
  validate-before-posting, plus a catalog-channel refusal guard on the
  stub). This was the last single-intent posting gap flagged in the
  previous round.
- Seams stay at ~129 files: this slice extends the settings-toggle seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`settings-toggle-map`, `output-level-map`): 17 passed.
- Full verification rerun 2026-11-10 (slice 140): `npm test` 319 files /
  1848 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,575.98 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll): page title `izci`, `Add files` renders, hidden file-input accept
  covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk requested with one alive worker target,
  OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-thirty-ninth slice — output-level posting step

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing dispatcher extended with
its missing consumer; bindings untouched). This slice does not close A2.

- Audited the output-level chain: `planOutputLevelCommand` pins which
  builder serves each level control and the router pins the queue channel
  for both — but nothing pinned the full level intent → command → outcome
  path in one call, so future level UI could bypass validation, hand-route
  the channel, or drift on percent-vs-linear domains and toggle polarity.
- Extended `output-level-map.ts` with `postOutputLevelCommand(client,
  intent)`: plans via the existing dispatcher (inheriting the linear
  domain, strict-boolean, and toggle-polarity validation) and posts the
  single command through `executeOwnerCommand`, collecting the owner
  outcome. Extended the test with posting cases (setVolume/setMute/
  toggleMute to the queue channel — the owner only ever sees `mute`,
  polarity resolves caller-side — with exact outcomes,
  validate-before-posting, plus a catalog-channel refusal guard on the
  stub). This slice also repaired a mangled doc comment left by
  overlapping edits (verified clean by `check` + the focused run).
- Seams stay at ~129 files: this slice extends the output-level seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`output-level-map`, `queue-upnext-map`): 16 passed.
- Full verification rerun 2026-11-10 (slice 139): `npm test` 319 files /
  1846 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,575.98 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll per the cold-start lesson): page title `izci`, `Add files` renders,
  hidden file-input accept covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`,
  the `profile-owner.worker-*.js` chunk requested with one alive worker
  target, OPFS root holds `izci-v1`, zero page/console errors across three
  consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-thirty-eighth slice — queue up-next posting steps

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing dispatcher extended with
its missing consumers; bindings untouched). This slice does not close A2.

- Audited the up-next chain: `planUpNextCommand` / `planUpNextBatch` pin
  which builders serve each queueing intent (including the one-command-per-
  occurrence multi-add agreement), and the router pins the queue channel —
  but nothing pinned the full intent → command → outcome path in one call,
  so future library UI could bypass validation, hand-route the channel, or
  invent batch semantics for multi-adds.
- Extended `queue-upnext-map.ts` with `postUpNextCommand(client, intent)`
  for single intents and `postUpNextBatch(client, occurrences)` for
  multi-adds: plan via the existing dispatchers and post sequentially
  through `executeOwnerCommand`, collecting the owner outcomes (a failing
  batch entry rejects after earlier entries landed). Extended the test
  with posting cases (single queueNext + clearQueued with exact outcomes,
  multi-add order + outcomes, validate-before-posting, batch failure
  propagation, plus a catalog-channel refusal guard on the stub).
- Seams stay at ~129 files: this slice extends the up-next seam instead
  of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`queue-upnext-map`, `queue-navigation-map`): 16 passed.
- Full verification rerun 2026-11-10 (slice 138): `npm test` 319 files /
  1844 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,575.98 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run, 60 s Node-side OPFS
  poll per the previous round's cold-start lesson): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk requested with one alive worker target, OPFS root holds `izci-v1`,
  zero page/console errors across three consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-thirty-seventh slice — queue navigation posting step

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing dispatcher extended with
its missing consumer; bindings untouched). This slice does not close A2.

- Audited the manual-navigation chain: `planNavigationCommand` pins which
  builder serves each transport intent, and the router pins the queue
  channel for all three — but nothing pinned the full intent → command →
  outcome path in one call, so future transport UI could bypass validation,
  hand-route the channel, or confuse the manual `next(ended:false)` with
  the Ended `next(ended:true)` advance.
- Extended `queue-navigation-map.ts` with `postNavigationCommand(client,
  intent)`: plans via the existing dispatcher (inheriting occurrence and
  position validation) and posts the single command through
  `executeOwnerCommand`, collecting the owner outcome. The test pins
  start/next/previous posting to the queue channel with exact outcomes
  (manual next stays `ended:false`), validate-before-posting, plus a
  catalog-channel refusal guard on the stub. This slice also repaired a
  mangled doc comment left by overlapping edits (verified clean by
  `check` + the focused run).
- Seams stay at ~129 files: this slice extends the navigation seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`queue-navigation-map`, `queue-order-edit-map`): 13 passed.
- Full verification rerun 2026-11-10 (slice 137): `npm test` 319 files /
  1840 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,575.98 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk requested with one alive worker target, OPFS root holds `izci-v1`,
  zero page/console errors across three consecutive SMOKE PASS runs. Note:
  the first two attempts failed the OPFS read after a 20 s poll (worker
  startup on cold Helium temp profiles occasionally exceeds it — a debug
  probe showed `izci-v1` appearing at ~5 s on a slow start); widening the
  Node-side poll to 60 s gave three consecutive passes with no app change.
  No app behavior involved.

## 2026-11-10: A2 hundred-thirty-sixth slice — queue order-edit posting step

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing dispatcher extended with
its missing consumer; bindings untouched). This slice does not close A2.

- Audited the queue order-edit chain: `planOrderEditCommand` pins which
  builder serves each queue intent, and the router pins the queue channel
  for both commands — but nothing pinned the full intent → command →
  outcome path in one call, so future queue UI could bypass validation or
  hand-route the channel. This is the first queue-side posting step,
  mirroring the catalog-side facts/roots steps.
- Extended `queue-order-edit-map.ts` with `postOrderEditCommand(client,
  intent)`: plans via the existing dispatcher (inheriting occurrence/id
  bounds) and posts the single command through `executeOwnerCommand`,
  collecting the owner outcome. The occurrence-`id` `remove` shape stays
  queue-channel per the router — the test pins this explicitly, since it
  is the collision twin of the catalog media-batch `remove` pinned in
  the 132nd slice. Extended the test with posting cases (remove + move to
  the queue channel with exact outcomes, validate-before-posting, plus a
  catalog-channel refusal guard on the stub).
- Seams stay at ~129 files: this slice extends the order-edit seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`queue-order-edit-map`, `managed-root-map`): 13 passed.
- Full verification rerun 2026-11-10 (slice 136): `npm test` 319 files /
  1838 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,575.98 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk requested with one alive worker target, OPFS root holds `izci-v1`,
  zero page/console errors across three consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-thirty-fifth slice — managed-root posting step

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing dispatcher extended with
its missing consumer; bindings untouched). This slice does not close A2.

- Audited the managed-root chain: `planRootCommand` pins which builder
  serves each folder intent, and the router pins the catalog channel for
  both roots — but nothing pinned the full intent → command → outcome path
  in one call, so future folder UI could bypass validation or hand-route
  the channel. This mirrors the user-facts gap closed in the previous
  slice; with both slices the catalog-side single-command intents are
  fully pinned.
- Extended `managed-root-map.ts` with `postRootCommand(client, intent)`:
  plans via the existing dispatcher (inheriting its source/settings/id
  validation) and posts the single command through `executeOwnerCommand`,
  collecting the owner outcome. Extended the test with posting cases
  (addRoot + removeRoot to the catalog channel with exact outcomes,
  validate-before-posting, plus a queue-channel refusal guard on the
  stub).
- Seams stay at ~129 files: this slice extends the managed-root seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`managed-root-map`, `user-facts-map`): 14 passed.
- Full verification rerun 2026-11-10 (slice 135): `npm test` 319 files /
  1836 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,575.98 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk requested with one alive worker target, OPFS root holds `izci-v1`,
  zero page/console errors across three consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-thirty-fourth slice — user-facts posting step

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing dispatcher extended with
its missing consumer; bindings untouched). This slice does not close A2.

- Audited the user-facts chain: `planUserFactCommand` pins which builder
  serves each library intent, and the router pins the catalog channel for
  all four facts — but nothing pinned the full intent → command → outcome
  path in one call, so future library UI could bypass validation or
  hand-route the channel.
- Extended `user-facts-map.ts` with `postUserFactCommand(client, intent)`:
  plans via the existing dispatcher (inheriting its validation) and posts
  the single command through `executeOwnerCommand`, collecting the owner
  outcome. Extended the test with posting cases (all four facts to the
  catalog channel with exact commands, validate-before-posting, plus a
  queue-channel refusal guard on the stub).
- Seams stay at ~129 files: this slice extends the user-facts seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`user-facts-map`, `catalog-add`): 15 passed.
- Full verification rerun 2026-11-10 (slice 134): `npm test` 319 files /
  1834 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,575.98 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk requested with one alive worker target, OPFS root holds `izci-v1`,
  zero page/console errors across three consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-thirty-third slice — catalog-add posting path

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing splitter extended with its
missing consumer; bindings untouched). This slice does not close A2.

- Audited the add chain: `splitAddMediaBatches` returns payload batches
  (not commands — the count + 4 MiB envelope splitter runs before command
  construction), and nothing pinned the split → build → post → outcome
  path, so future picker-Add wiring could drift on per-batch command
  construction or the channel decision.
- Extended `catalog-add.ts` with `postAddMediaBatches(client, media)`:
  splits via the existing splitter (inheriting its budgets and
  validation), builds one `add` command per batch via
  `buildAddMediaCommand`, and posts sequentially through
  `executeOwnerCommand` — input order preserved, worker load bounded,
  mirroring `postRemoveMediaBatches` / `postAppendBatches` /
  `postIngestBatches` — collecting the owner outcomes (`add` is
  catalog-channel per the router). Extended the test with posting cases
  (single batch to the catalog channel, oversized-corpus order +
  outcomes, validate-before-posting, failure propagation, plus a
  queue-channel refusal guard on the stub). With this slice every Svelte
  batch splitter (ingest, append, remove, add) has a pinned posting
  consumer.
- Seams stay at ~129 files: this slice extends the catalog-add seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`catalog-add`, `remove-batch`): 15 passed.
- Full verification rerun 2026-11-10 (slice 133): `npm test` 319 files /
  1832 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,575.98 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk requested with one alive worker target, OPFS root holds `izci-v1`,
  zero page/console errors across three consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-thirty-second slice — remove-batch posting path

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing splitter extended with its
missing consumer; bindings untouched). This slice does not close A2.

- Audited the remove chain: `splitRemoveMediaBatches` returns postable
  catalog `remove` commands but had no consumer — the drop → split → post
  → outcome path existed only as an unwritten convention, and the
  queue/catalog `remove` shape collision (occurrence `id` vs media batch)
  made hand-posting the riskiest of the three batch chains to wire by
  hand. Commands route through `executeOwnerCommand`, so the media-array
  shape lands on the catalog channel per the router — never the
  queue-channel occurrence `remove`.
- Extended `remove-batch.ts` with `postRemoveMediaBatches(client,
  mediaIds)`: splits via the existing splitter (inheriting its budgets and
  validation) and posts sequentially through `executeOwnerCommand` —
  selection order preserved, worker load bounded, mirroring
  `postAppendBatches` / `postIngestBatches` / `postDocumentDispatch` —
  collecting the owner outcomes. Extended the test with posting cases
  (single batch to the catalog channel, oversized delete order + outcomes,
  validate-before-posting, failure propagation, plus a queue-channel
  refusal guard on the stub). With this slice all three batch splitters
  (ingest, append, remove) have pinned posting consumers.
- Seams stay at ~129 files: this slice extends the remove-batch seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`remove-batch`, `append-batch`): 16 passed.
- Full verification rerun 2026-11-10 (slice 132): `npm test` 319 files /
  1828 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,575.98 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk requested with one alive worker target, OPFS root holds `izci-v1`,
  zero page/console errors across three consecutive SMOKE PASS runs.

## 2026-11-10: A2 hundred-thirty-first slice — append-batch posting path

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing splitter extended with its
missing consumer; bindings untouched). This slice does not close A2.

- Audited the append chain: `splitAppendBatches` returns postable
  `append` commands but had no consumer — unlike the sibling splitters, the
  drop → split → post → outcome path existed only as an unwritten
  convention. Commands route through `executeOwnerCommand` (append is
  queue-channel per the router), so the channel decision cannot drift at
  future wiring sites.
- Extended `append-batch.ts` with `postAppendBatches(client, tracks,
  keyPrefix?)`: splits via the existing splitter (inheriting its budgets and
  validation) and posts sequentially through `executeOwnerCommand` — drop
  order preserved, worker load bounded, mirroring `postIngestBatches` /
  `postDocumentDispatch` — collecting the owner outcomes. Extended the test
  with posting cases (single batch with per-batch keys, oversized drop
  order + outcomes, validate-before-posting, failure propagation, plus a
  catalog-channel refusal guard on the stub).
- Seams stay at ~129 files: this slice extends the append-batch seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`append-batch`, `document-post`): 13 passed.
- Full verification rerun 2026-11-10 (slice 131): `npm test` 319 files /
  1824 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,575.98 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk requested with one alive worker target, OPFS root holds `izci-v1`,
  zero page/console errors. Three consecutive SMOKE PASS runs after fixing
  two probe-side races (static server for bare `dist/`, Node-side OPFS
  poll — the one-shot read raced worker startup; no app behavior involved).

## 2026-11-10: A2 transient-jobs probe — lyrics/artwork/rendition end to end

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence slice;
scratch probe deleted after the run). This slice does not close A2.

- Drove the production `profile-owner.worker-*.js` chunk in headless Helium
  (fresh temp profile, muted, production `dist/` on a temp port with
  `?libzci-profile=1`) under a throwaway `transient16` profile: ingested a
  real `stereo.opus` fixture (ephemeral source, live File kept in the worker
  map), then `catalog add`ed one audio media row pointing at the ingested
  source key, then ran the three transient job channels against the new
  media id.
- Results: ingest appended `[1]`; `add` returned media `[1]` at revision 1;
  `lyrics` → `null` (full lyric-job path executed on the real file: no
  embedded timestamped lyrics); `artwork` → `null` (full artwork path
  executed: no embedded cover); `rendition` (artwork, 256) → typed result
  error `Invalid rendition bytes: expected 1..8388608 bytes` (no image
  payload to render — graceful typed failure, no worker `error` message).
  Zero worker, page, and console errors throughout. TRANSIENT PASS on the
  first run, throwaway profile removed afterwards.
- Limits: rendition of coverless audio is a typed failure by design (the
  viewer flow supplies image entries with real facts); managed scans still
  need genuine FSA handles; owner takeover stays an explicit gap. The probe
  script lived under the crude-pwa harness and was deleted after the run.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,820 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,575.98 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium transient-jobs probe: TRANSIENT PASS (add → lyrics null
  + artwork null + typed rendition failure, zero worker/page/console
  errors).

## 2026-11-10: A2 persistence probe — catalog + settings survive OPFS reopen

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence slice;
scratch probe deleted after the run). This slice does not close A2.

- Drove the production `profile-owner.worker-*.js` chunk in headless Helium
  (fresh temp profile, muted, production `dist/` on a temp port with
  `?libzci-profile=1`) under a throwaway `persistprobe15` profile: wrote a
  catalog managed-root row (`browser_handle` locator, shape-validated only —
  no genuine handle needed for the SQL row) and a full settings row
  (shuffle, `all` repeat, 3 s restart, 0.5 volume, track RG +1.5 dB,
  45 s play-count threshold), then terminated the worker and reopened the
  same profile with a fresh worker.
- Results: `root` outcome id 1 at catalog revision 1; `settings` outcome at
  revision 2 with the snapshot echoing the full row. After reopen, `roots`
  returns the identical root config and the fresh snapshot carries the
  identical settings row (`roots stable: true; settings stable: true`) —
  catalog tables and the settings row persist across OPFS reopen with zero
  worker, page, and console errors throughout. PERSIST PASS on the first
  run, throwaway profile removed afterwards.
- Limits (unchanged): managed scans still need genuine FSA directory
  handles; owner takeover stays an explicit gap. The probe script lived
  under the crude-pwa harness and was deleted after the run.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 319 files / 1,820 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,575.98 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium persistence probe: PERSIST PASS (root id 1 + full
  settings row stable across reopen, zero worker/page/console errors).

## 2026-11-10: A2 hundred-thirtieth slice — ingest-batch posting path

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing splitter extended with its
missing consumer; bindings untouched). This slice does not close A2.

- Audited the ingest chain: `splitIngestBatches` returns postable
  `CoreIngestRequest`s but had no consumer — unlike the sibling splitters
  (append/remove/add return commands consumed via `executeOwnerCommand`),
  ingest requests cannot flow through `owner-client.ingest` (it mints its
  own ids), so the drop → split → post → outcome path existed only as an
  unwritten convention.
- Extended `ingest-batch.ts` with `postIngestBatches(post, files, handles?,
  open?, requestFor?)`: splits via the existing splitter (inheriting its
  budgets and validation) and posts sequentially through the injected
  channel post — drop order preserved, worker load bounded, mirroring
  `postDocumentDispatch` — collecting the owner outcomes. Extended the test
  with posting cases (single batch with pairing/open/request id, oversized
  drop order + outcomes, validate-before-posting, failure propagation).
- Seams stay at ~128 files: this slice extends the ingest-batch seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`ingest-batch`, `document-post`): 12 passed.
- Full verification rerun 2026-11-10 (slice 130): `npm test` 319 files /
  1820 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,575.98 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk requested with one alive worker target, OPFS root holds `izci-v1`,
  zero page/console errors.

## 2026-11-10: A2 hundred-twenty-ninth slice — document-dispatch posting step

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (new posting step only; bindings
untouched). This slice does not close A2.

- Audited the tick pipeline: `planDocumentTick` yields the tick,
  `planDocumentDispatch` composes the ordered commands plus the transport
  load — but nothing pinned who posts the commands or what happens to the
  load, so future loop wiring could post out of order, double-post the
  advance, or leak the load onto the owner channel.
- New `document-post.ts`: `postDocumentDispatch(client, dispatch)` posts
  `dispatch.commands` in order (checkpoint first, then the Ended advance)
  through `executeOwnerCommand` and returns the per-command outcomes; the
  load stays caller-side for the transport and empty dispatches resolve
  without touching the client. Pure posting policy; not wired into
  production yet. The tick → dispatch → post chain is now fully pinned.
- New `document-post.test.ts` pins in-order posting with outcomes, empty
  dispatches resolving untouched, the load never reaching the owner
  channel, and failure propagation after earlier posts landed.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`document-post`, `owner-command-dispatch`): 10 passed.
- Full verification rerun 2026-11-10 (slice 129): `npm test` 319 files /
  1816 tests passed; `npm run test:quality-tools` 11 passed (boundary gate
  picks up the new seam); `npm run build` passed (PWA precache 182 entries,
  19,575.98 KiB); `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk is requested and a matching worker target is alive, OPFS root holds
  `izci-v1`, zero page/console errors.

## 2026-11-10: A2 hundred-twenty-eighth slice — owner-command router

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (new router only; bindings
untouched). This slice does not close A2.

- Audited the command-posting seam: intent dispatchers pin which builder
  serves each UI intent and the owner client pins the `queue()` / `catalog()`
  channel methods — but nothing pinned which channel a planned command posts
  to, so every future wiring site would re-derive it from `kind` by hand.
  The hand-derivation has three traps: `settings`/`checkpoint` read
  catalog-ish but are queue-channel; `remove` collides across channels
  (`{id}` drops a queue occurrence, `{media:[...]}` deletes catalog media);
  `finish_scan` is catalog-kind but must go through the `finishScan` helper.
- New `owner-command-dispatch.ts`: `routeOwnerCommand` pins the single
  channel decision (shape-aware for the `remove` collision, refusal for
  worker-owned/unknown shapes); `executeOwnerCommand` posts through the
  binding's owner client, async so routing refusals surface as rejections
  alongside owner failures. Pure routing; not wired into production yet.
  With `owner-call-dispatch.ts`, planned intents of both families now have
  a pinned execution site.
- New `owner-command-dispatch.test.ts` pins queue routing (including the
  catalog-sounding commands), the `remove` shape collision both ways,
  catalog routing, worker-owned/unknown refusals, channel-correct posting,
  and refusal-without-touching-the-client (this last case caught a sync
  throw in the first draft, fixed by making the executor async).

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`owner-command-dispatch`, `owner-call-dispatch`): 11 passed.
- Full verification rerun 2026-11-10 (slice 128): `npm test` 318 files /
  1812 tests passed; `npm run test:quality-tools` 11 passed (boundary gate
  picks up the new seam); `npm run build` passed (PWA precache 182 entries,
  19,575.98 KiB); `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk is requested and a matching worker target is alive, OPFS root holds
  `izci-v1`, zero page/console errors.

## 2026-11-10: A2 hundred-twenty-seventh slice — settings-toggle applier

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (existing seam extended with its
missing consumer; bindings untouched). This slice does not close A2.

- Audited the settings chain: `planSettingsToggle` results had no consumer
  — nothing folded them into the snapshot that feeds `svelteSettingsToCore`
  → `buildSettingsCommand` → `SettingsSync`, so the toggle→row→command path
  existed only as an unwritten convention future wiring could get wrong
  (hand-built rows bypassing the 3 s / 600 s restart mapping or play-count
  defaults).
- Extended `settings-toggle-map.ts` with `applySettingsToggle(snapshot,
  toggle)`: folds one toggle result into a snapshot copy, changing only
  the toggled field (volume, mute, ReplayGain, and play counts carry
  through into the existing row mapping). Extended the test with applier
  cases (per-field folding, input immutability), an end-to-end chain test
  (toggle → snapshot → row → `settings` command), and unknown-result
  rejection.
- Seams stay at ~126 files: this slice extends the settings-toggle seam
  instead of adding one.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`settings-toggle-map`, `owner-call-dispatch`): 13 passed.
- Full verification rerun 2026-11-10 (slice 127): `npm test` 317 files /
  1806 tests passed; `npm run test:quality-tools` 11 passed; `npm run build`
  passed (PWA precache 182 entries, 19,575.98 KiB);
  `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk is requested and a matching worker target is alive, OPFS root holds
  `izci-v1`, zero page/console errors.

## 2026-11-10: A2 hundred-twenty-sixth slice — owner-call executor

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (new executor only; bindings
untouched). This slice does not close A2.

- Audited the call-dispatch seam: the intent maps pin which owner query
  serves which UI intent and the owner client pins the method signatures —
  but nothing pinned that the planned descriptors actually route to their
  methods with the right arguments, so descriptor/signature drift would
  only surface at wiring time.
- New `owner-call-dispatch.ts`: `executeOwnerCall(client, call)` executes
  the `ScanCall | DetailsQueryCall | CatalogBrowseCall | EntryReadsCall`
  union against the binding's owner client (worker-backed for owners,
  channel-forwarded for followers — same method surface), returning the
  validated result as `unknown` for the caller to narrow. Rejects unknown
  shapes before touching the client. Pure dispatch; not wired into
  production yet.
- New `owner-call-dispatch.test.ts` pins scan/details/browse/entry routing
  with exact arguments against a stub client, result passthrough, and
  unknown-shape rejection without touching the client.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`owner-call-dispatch`, `settings-toggle-map`): 10 passed.
- Full verification rerun 2026-11-10 (slice 126): `npm test` 317 files /
  1803 tests passed; `npm run test:quality-tools` 11 passed (boundary gate
  picks up the new seam); `npm run build` passed (PWA precache 182 entries,
  19,575.98 KiB); `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk is requested and a matching worker target is alive, OPFS root holds
  `izci-v1`, zero page/console errors.

## 2026-11-10: A2 owner-handoff evidence — single owner, safe owner loss

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence slice;
scratch probe deleted after the run). This slice does not close A2.

- Drove two `?libzci-profile=1` documents in one headless Helium context
  (fresh temp profile, muted, production `dist/` on a temp port; Web Locks +
  BroadcastChannel election is storage-partition scoped, so the shared
  context is what makes the single-owner invariant testable). Page A loaded
  first, page B 8 s later; per-page `profile-owner.worker-*.js` request
  counts plus CDP worker-target listing observed the election outcome.
- Results: exactly one document spawned the worker (A requested the chunk
  once as owner, B zero as follower) with exactly one live worker target —
  no split-brain on the shared `default` OPFS profile. Closed the owner
  page: the worker target disappeared, and the survivor spawned nothing
  over 10 s — no silent second worker. Per the election seam this is the
  designed pause (`owner lost; reopening paused`): loss is safe, automatic
  takeover stays an explicit cutover gap. Both titles `izci`, zero page and
  console errors on both documents. HANDOFF PASS on the first run.
- Limits (still open): managed scans (need genuine FSA directory handles —
  the only Next §1 item left without headless evidence). The probe script
  lived under the crude-pwa harness and was deleted after the run.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 316 files / 1,798 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,575.98 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium handoff probe: HANDOFF PASS (single owner, no
  split-brain, safe owner loss, zero page/console errors on both docs).

## 2026-11-10: A2 offline-launch evidence — manifest + SW precache boot

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence slice;
scratch probe deleted after the run). This slice does not close A2.

- Drove production `dist/` on a temp port in headless Helium (fresh temp
  profile, muted, `?libzci-profile=1`): installability first — manifest
  link resolves to `/manifest.webmanifest` with HTTP 200, `name: izci`,
  `display: standalone`, 2 icons. Then let the registered service worker
  install and take control (controlled after ~5 s on localhost, no extra
  reload needed), cut the network (`context.setOffline(true)`), and
  reloaded.
- Results: offline reload boots the shell — page title `izci`, `Add files`
  renders, the `profile-owner.worker-*.js` chunk is served (from SW precache
  with the network cut), zero page/console errors. OFFLINE PASS on the first
  run.
- Limits (still open): managed scans (need genuine FSA directory handles),
  owner loss/handoff across documents. The probe script lived under the
  crude-pwa harness and was deleted after the run.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 316 files / 1,798 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,575.98 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium offline probe: OFFLINE PASS (manifest 200 + standalone,
  SW-controlled boot, offline reload renders, zero page/console errors).

## 2026-11-10: A2 live-worker evidence — real-file ingest/restore/OPFS reopen

Status: **implemented; check/test/build/Helium evidence passed**. No code,
worker, transport, or default-behavior changes (docs-only evidence slice;
scratch probe deleted after the run). This slice does not close A2.

- Drove the production `profile-owner.worker-*.js` chunk directly in headless
  Helium (fresh temp profile, muted, production `dist/` on a temp port with
  `?libzci-profile=1` loaded so the chunk URL resolves): spawned the worker
  in-page under a throwaway `evictprobe7` profile (the app's own `default`
  profile worker ran untouched alongside), then issued owner-protocol
  messages with two genuine `File` objects built from repo fixtures
  (`r3/stereo.opus` 20,932 B, `m1/44100-1.mp3` 20,524 B, base64-embedded to
  avoid the prod service worker racing fixture fetches).
- Results: `profile-init` ready; `ingest` appended `[1, 2]` at revision 1;
  published snapshot carries revision 2, `catalog_revision` 0, two
  `ephemeral` sources, queue items `[1, 2]` with current 1 and default
  settings; `restore` returns the occurrence-1 load (`stereo.opus`,
  `position_seconds` 0); `catalog_query` (`all`) returns 0 rows at revision
  0 — queue ingest appends occurrences without creating catalog media (scan
  staging owns `add`), confirming the queue/catalog separation live.
- OPFS reopen: terminated the worker, spawned a fresh one on the same
  profile name, `restore` returned the identical load (`reopen stable:
  true`). Throwaway profile dir removed afterwards; zero worker, page, and
  console errors throughout.
- Limits (unchanged, still open): managed scans (need genuine FSA directory
  handles, not synthesizable headless), owner loss/handoff across documents
  (election, not raw workers), installed/offline launch. The probe script
  lived under the crude-pwa harness and was deleted after the run; later
  slices should re-probe before cutover.

Evidence on Windows x64 (no device):

- `npm run check`: 0 errors, 0 warnings.
- `npm test`: 316 files / 1,798 passed (unchanged, no src changes).
- `npm run test:quality-tools`: 11 passed; `npm run build` passed (PWA
  precache 182 entries, 19,575.98 KiB); `npm run quality:architecture`
  exit 0.
- Headless Helium live-worker probe: PROBE PASS (ingest 2 files, restore,
  catalog read, OPFS reopen stable, zero worker/page/console errors).

## 2026-11-10: A2 hundred-twenty-fifth slice — settings-toggle intent dispatcher

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (new dispatcher only; bindings
untouched). This slice does not close A2.

- Audited the settings-toggle seam: the row mapper (`settings-mapping.ts`)
  pins the full Svelte→core settings row and the sync (`settings-sync.ts`)
  dedupes whole-row reposts — but nothing pinned how one playback-options
  toggle computes the next value from the current one, so future wiring
  could drift on the repeat cycle order or toggle polarity.
- New `settings-toggle-map.ts`: `planSettingsToggle` maps `toggleShuffle` →
  flipped flag, `cycleRepeat` → `off` → `all` → `one` → `off` (mirroring the
  legacy `cycleRepeatMode`), and `toggleRestartOnPrevious` → flipped flag
  (the row mapper turns enabled into 3 s, disabled into 600 s). Pure: no
  stores, no posting; the caller still maps through `svelteSettingsToCore`.
- New `settings-toggle-map.test.ts` pins shuffle flips both ways, the full
  repeat cycle, restart flips both ways, non-boolean/unknown-mode rejections,
  and unknown-intent rejection.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`settings-toggle-map`, `output-level-map`): 10 passed.
- Full verification rerun 2026-11-10 (slice 125): `npm test` 316 files /
  1798 tests passed; `npm run test:quality-tools` 11 passed (boundary gate
  picks up the new seam); `npm run build` passed (PWA precache 182 entries,
  19,575.98 KiB); `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk is requested and a matching worker target is alive, OPFS root holds
  `izci-v1`, zero page/console errors.

## 2026-11-10: A2 hundred-twenty-fourth slice — output-level intent dispatcher

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (new dispatcher only; bindings
untouched). This slice does not close A2.

- Audited the output-level seam: the owner client pins `volume` / `mute`
  queue commands (linear `0..1` volume, strict-boolean mute) while the shell
  keeps the gain curve (`sliderVolumeToGain` plus the logarithmic-volume
  tweak) and transient mute state — but level UI had no single agreement on
  which builder serves the slider vs the mute button vs a toggle, so future
  wiring could drift on percent-vs-linear domains or toggle polarity.
- New `output-level-map.ts`: `planOutputLevelCommand` maps `setVolume` →
  `volume` command (stored linear domain; the log curve stays at the gain
  stage), `setMute` → `mute` command (explicit boolean), and `toggleMute` →
  `mute` with flipped polarity from the current transient state. Validation
  reuses the command builders. Pure, no stores or audio.
- New `output-level-map.test.ts` pins full-domain volume mapping, explicit
  mute mapping, toggle polarity both ways, out-of-domain rejections
  (negative/over-range/NaN, non-boolean mute), and unknown-intent rejection.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`output-level-map`, `entry-reads-map`): 10 passed.
- Full verification rerun 2026-11-10 (slice 124): `npm test` 315 files /
  1793 tests passed; `npm run test:quality-tools` 11 passed (boundary gate
  picks up the new seam); `npm run build` passed (PWA precache 182 entries,
  19,575.98 KiB); `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk is requested and a matching worker target is alive, OPFS root holds
  `izci-v1`, zero page/console errors.

## 2026-11-10: A2 hundred-twenty-third slice — entry-reads intent dispatcher

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (new dispatcher only; bindings
untouched). This slice does not close A2.

- Audited the remaining owner read queries: `queryBookmarks` /
  `queryImageSequence` were pinned on the owner client, but details and
  viewer UI had no single agreement on which owner query serves bookmark
  reads vs captured-sequence reads — future wiring could drift on subsong
  defaults or sequence-query bounds.
- New `entry-reads-map.ts`: `planEntryReads` maps `bookmarks` →
  `queryBookmarks(media, subsong ?? null)` (validation reused from
  `validateBookmarkTarget`) and `imageSequence` →
  `queryImageSequence(validated query)` (builder reused from
  `buildCatalogQuery`). Pure, no posting or facades.
- New `entry-reads-map.test.ts` pins explicit-subsong mapping, null-subsong
  default, sequence-query mapping, invalid-target rejections,
  invalid-query rejection, and unknown-intent rejection.
- With `details-query-map.ts` (lyrics/artwork/rendition) and
  `catalog-browse-map.ts` (page/groups), every parameterized owner read
  query now has a pinned intent dispatcher (`queryRoots`/`restore` take no
  arguments; attach/context/ack/output-error/close are transport lifecycle).

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`entry-reads-map`, `catalog-browse-map`): 10 passed.
- Full verification rerun 2026-11-10 (slice 123): `npm test` 314 files /
  1788 tests passed; `npm run test:quality-tools` 11 passed (boundary gate
  picks up the new seam); `npm run build` passed (PWA precache 182 entries,
  19,575.98 KiB); `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk is requested and a matching worker target is alive, OPFS root holds
  `izci-v1`, zero page/console errors.

## 2026-11-10: A2 hundred-twenty-second slice — catalog-browsing intent dispatcher

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (new dispatcher only; bindings
untouched). This slice does not close A2.

- Audited the catalog-browsing seam: the owner client already pins
  `queryCatalog` / `queryGroups` (shared 32-request budget, page validation
  into the read-only catalog facade) — but browsing UI had no single
  agreement on which owner query serves page reads vs group rollups, and the
  `serializeCatalogGroupBy` helper stringifies without checking, so a typo'd
  selector would fail worker-side after passing document validation.
- New `catalog-browse-map.ts`: `planCatalogBrowse` maps `queryPage` →
  `queryCatalog(validated query)` and `queryGroups` → `queryGroups(validated
  selector, validated query)`. Validation reuses `buildCatalogQuery` plus a
  group-by allowlist (`artist`/`album`/`genre`/`kind`) so malformed intents
  throw before touching the request table. Pure, no posting or SQL.
- New `catalog-browse-map.test.ts` pins page defaults, filtered/paged reads,
  group rollup mapping, invalid-query rejections (collection/limit/NUL
  search), invalid group-by rejection, and unknown-intent rejection.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`catalog-browse-map`, `details-query-map`): 10 passed.
- Full verification rerun 2026-11-10 (slice 122): `npm test` 313 files /
  1783 tests passed; `npm run test:quality-tools` 11 passed (boundary gate
  picks up the new seam); `npm run build` passed (PWA precache 182 entries,
  19,575.98 KiB); `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk is requested and a matching worker target is alive, OPFS root holds
  `izci-v1`, zero page/console errors.

## 2026-11-10: A2 hundred-twenty-first slice — details-query intent dispatcher

Status: **implemented; check/test/build/Helium evidence passed**. No worker,
transport, or default-behavior changes (new dispatcher only; bindings
untouched). This slice does not close A2.

- Audited the details-query seam: the owner client already pins
  `queryLyrics` / `queryArtwork` / `queryRendition` (media-id bounds, shared
  32-request budget, transient results that never enter queue/catalog
  records) — but details UI had no single agreement on which owner query
  serves which view action, so future wiring could drift on media-id
  validation or mix rendition kinds/edges.
- New `details-query-map.ts`: `planDetailsQuery` maps `lyrics` →
  `queryLyrics(media)`, `artwork` → `queryArtwork(media)`, and `rendition` →
  `queryRendition(media, kind, maxEdge)` with kind/edge validation reused
  from `buildRenditionRequest`. Pure, no posting or decoding.
- New `details-query-map.test.ts` pins lyrics/artwork mapping, rendition
  kind/edge mapping, invalid-media rejections, invalid-kind/edge rejections,
  and unknown-intent rejection.

Evidence on Windows x64 (no browser for unit gates; headless Helium for the
flag-gated smoke):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`details-query-map`, `scan-intent-map`): 10 passed.
- Full verification rerun 2026-11-10 (slice 121): `npm test` 312 files /
  1778 tests passed; `npm run test:quality-tools` 11 passed (boundary gate
  picks up the new seam); `npm run build` passed (PWA precache 182 entries,
  19,575.98 KiB); `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run): page title `izci`,
  `Add files` renders, hidden file-input accept covers
  `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the `profile-owner.worker-*.js`
  chunk is requested and a matching worker target is alive, OPFS root holds
  `izci-v1`, zero page/console errors.

## 2026-11-10: A2 hundred-twentieth slice — scan execution intent dispatcher

Status: **implemented; check/test evidence passed**. No worker, transport, or
default-behavior changes (new dispatcher only; bindings untouched). This slice
does not close A2.

- Audited the scan-execution seam: the owner client already pins `beginScan` /
  `cancelScan` / `finishScan` (root-id and token bounds, shared 32-request
  budget) and the worker preempts the launch queue plus supersedes live runs
  on manual scans — but scan buttons had no single agreement on which owner
  call serves which UI action, so future wiring could drift on token/root
  validation or mix manual and launch paths.
- New `scan-intent-map.ts`: `planScanCall` maps `beginScan` → `beginScan(root)`
  and `cancelScan` / `finishScan` → their token owner calls. Validation mirrors
  the owner-client bounds (root id `1..SCAN_MAX_ID`, token `1..128` chars
  without NUL). Pure, no posting or SQL.
- New `scan-intent-map.test.ts` pins begin/cancel/finish mapping, invalid-root
  rejections (zero/negative/fractional/oversized), invalid-token rejections
  (empty/NUL/oversized), and unknown-intent rejection.

Evidence on Windows x64 (no browser, no device):

- `npm run check`: 0 errors, 0 warnings.
- Focused vitest (`scan-intent-map`, `managed-root-map`, `user-facts-map`):
  15 passed.
- Full verification rerun 2026-11-10 (slice 120): `npm test` 311 files /
  1773 tests passed; `npm run test:quality-tools` 11 passed (boundary gate
  picks up the new seam); `npm run build` passed (PWA precache 182 entries,
  19,575.98 KiB); `npm run quality:architecture` exit 0.
- Headless Helium re-smoke against production `dist/` on a temp port with
  `?libzci-profile=1` (fresh temp profile, muted, scratch Playwright script
  via the crude-pwa harness, deleted after the run; pre-existing `:5199`
  preview left untouched): page title `izci`, `Add files` renders, hidden
  file-input accept covers `opus`/`flac`/`mod`/`ahx`/`hvl`/`mo3`, the
  `profile-owner.worker-*.js` chunk is requested and a matching worker target
  is alive, OPFS root holds `izci-v1`, zero page/console errors.

## 2026-11-17: A2 catalog-richness slice — genre/year/track/disc/size through panel feeds

Status: **implemented; focused tests passed**. No worker, transport, Rust, or
default-behavior changes (Svelte seams only; flag gating untouched). This slice
does not close A2.

- Core `CatalogRow` already publishes full metadata (genre/year/track/disc) and
  `source_revision` (`size:mtime` for probed files), but the Svelte snapshot
  type dropped everything except title/artist/album/duration, so the library
  and queue panels rendered `size: 0` with empty genre/year/track columns.
- `catalog-snapshot.ts` now carries `genre/year/track/disc` plus
  `sourceRevision` through validation into `CatalogSnapshotRow`, with
  `fileSizeFromSourceRevision` parsing the byte size out of the opaque
  revision (0 when absent/unparseable).
- `library-panel-feed.ts` and `queue-panel-feed.ts` (plus up-next via the
  shared queue mapping) surface genre/year/track/disc, real file sizes, and
  estimated bitrates (`size*8/duration`) on `TrackItem`s instead of zeros.

Evidence (tests only, no build/Helium per round goal):

- Focused vitest (`catalog-snapshot`, `library-panel-feed`,
  `queue-panel-feed`): 23 passed.
- `npm run check`: 1 pre-existing environmental error in untouched
  `profile-storage.ts` (missing `@sqlite.org/sqlite-wasm` types); no errors
  in the touched seams.

## 2026-11-17: A2 legacy-transport removal — superseded module/Hively players deleted

Status: **implemented; full suite green**. No behavior change: production
`player-controller.ts` already drives modules/Hively exclusively through
`LibzciModulePlayerService`, so the removed code had zero production
importers (verified by grep before deletion). Shared OpenMPT/Hively
inspection stays: `openmpt/decoder` + `hively-pattern-inspect` serve the
core transport, `hively-replay.wasm` still serves pattern inspection, the
editor, and multiplayer render.

- Deleted (9 files): legacy `services/module-player.ts` (+ test),
  `services/ahx-player.ts` (+ test), orphaned `hively-pattern-timing.ts` /
  `.worker.ts` / `.test.ts` (only used by the dead Hively player), the
  legacy-worklet-only `ahx-worklet.test.ts`, and the now-unloaded
  `public/vendor/ahx-worklet.js`.
- Follow-ups: dropped the worklet from `scripts/quality/architecture/
  config.mjs`, repointed the realm-classification fixture test at the
  surviving worklet/vendor files, `reference.md` Modules row now links the
  core transport + `hively-channel-render.test.ts`, and the Rust
  `test_helpers.rs` provenance comment points at the same surviving test.
- Fixed a round-1 miss the full suite caught: `catalog-facade.test.ts`
  asserted the exact pre-richness snapshot view; now expects the
  genre/year/track/disc/revision/size fields.

Evidence (tests only, no build/Helium per round goal):

- Full `npm test`: 357 files / 2335 tests passed.
- `npm run test:quality-tools`: 11 passed (boundary gate + fixtures).
- `node scripts/quality/architecture/report.mjs --no-bundle`: exit 0, no
  references to the deleted files.
- `npm run check`: 1 pre-existing environmental error in untouched
  `profile-storage.ts` (missing `@sqlite.org/sqlite-wasm` types); no errors
  from the deletions.

## 2026-11-17: A2 core file versions — mtime through feeds plus path+size loadout tier

Status: **implemented; full matrix green**. No worker, transport, Rust, or
default-behavior change (Svelte seams only; flag gating untouched).

- The 242nd slice matched file loadouts across realms by path fallback
  because core rows carried `0/0` versions; round 1 then populated real
  sizes, which silently narrowed that fallback (a versioned legacy key and
  a sized core row share the path but match on nothing). This slice
  completes the version instead of weakening the fallback.
- `catalog-snapshot.ts` now parses both halves of `source_revision`
  (`parseSourceRevision` replaces `fileSizeFromSourceRevision`): sizes as
  before, plus ms-epoch mtimes (native nanosecond revisions exceed
  safe-integer range, so only their size half is kept — deterministic per
  revision string either way). Feeds surface `lastModified` on library and
  queue items instead of hardcoded `0`.
- `loadouts.ts` gains a middle match tier: exact versioned keys win;
  otherwise the same normalized path plus the same known size matches even
  when mtimes disagree (browser ms vs native nanoseconds, or a same-size
  rewrite); otherwise the unknown-version path fallback stands. Browser
  picker-file rows now match legacy-captured keys exactly
  (`<path>:<size>:<ms>` on both sides).
- Callers carrying unknown revisions keep `size/lastModified 0/0`, so the
  242nd-slice fallback behavior is unchanged for them.

Evidence (tests only, no build/Helium per round goal):

- Full `npm test`: 357 files / 2336 passed (new: revision mtime/nanos
  parsing, feed `lastModified`, ms-vs-nanos same-size match, size-mismatch
  rejection).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- `npm run check`: 0 errors, 0 warnings after the gate repair below; no
  errors in the touched seams.

## 2026-11-17: A2 gate repair — restored missing declared sqlite-wasm dependency

Status: **implemented; check + full matrix green**. No product change
(node_modules only; the working tree is untouched).

- Since the 11/11 big session (`npm run check`: 0 errors), `node_modules`
  lost the declared `@sqlite.org/sqlite-wasm@3.54.1-build1` dependency, so
  every round since verified against a red baseline (1 error in untouched
  `profile-storage.ts`) and could only claim "no new errors".
- Restored exactly the pinned spec
  (`npm install --no-save @sqlite.org/sqlite-wasm@3.54.1-build1`);
  `package.json`/lockfile untouched, `git status` clean.

Evidence (tests only, no build/Helium per round goal):

- `npm run check`: 0 errors, 0 warnings (baseline restored).
- Full `npm test`: 357 files / 2336 passed after the restore (no behavior
  drift from the environment fix).

## 2026-11-17: A2 paged library refresh — collections past 500 rows reach the panels

Status: **implemented; check + full matrix green**. No worker, transport,
Rust, or default-behavior change (one refresh path now pages; single-page
inspector reads untouched; flag gating untouched).

- The main-realm library refresh issued exactly one 500-row catalog page,
  so libraries past 500 tracks silently lost rows from the library and
  favorites panels, search, counts, and grouping behind the flag.
- `owner-client.ts` gains `queryCatalogAll(base, revision)`: sequential
  offset walks with the revision pinned on every request (a mid-read
  mutation rejects through the core stale-query guard and retries on the
  next revision like any other refresh failure), stopping on short pages,
  exact totals, or a 128-page backstop against lying totals; one merged
  page pushes to the catalog facade. Single-page `queryCatalog` shares the
  raw request path with unchanged behavior.
- `flagged-observation.ts` gains the `queryFlaggedCatalogAll` wrapper;
  `workspace-shell.ts` refreshes through it with the revision it was
  issued for. The Experimental inspector keeps single-page reads.

Evidence (tests only, no build/Helium per round goal):

- Full `npm test`: 357 files / 2344 passed (new: pinned-revision merge,
  short-page/exact-total stops, mid-read abort without facade writes,
  revision-move and invalid-revision rejections, 128-page cap, wrapper
  off/forward, shell refresh revision assertions).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- `npm run check`: 0 errors, 0 warnings.

## 2026-11-17: A2 chunked catalog adds — oversized drops no longer die on the 256 cap

Status: **implemented; check + full matrix green**. No worker, transport,
Rust, or default-behavior change (upload-side batching only; the `add_files`
channel and core `add` batch bounds are untouched).

- `addFlaggedFiles` posted every picker/drag-drop/file-association selection
  as one `add_files` request, and both document and worker validation cap
  requests at 256 files — so any 257+ file selection failed whole instead
  of adding anything (fire-and-forget warn on picker drops, transport
  error on launches).
- `flagged-catalog-add.ts` now splits uploads into 256-capped sequential
  requests with one merged outcome (concatenated media, latest revision,
  OR-ed duplicate flag); a cap-less `validateAddFilesUpload` pre-check
  (`add-files-request.ts`, sharing `validateAddFilesRequest` messages)
  fails invalid uploads before the first post instead of half-adding.
  Callers (picker/drag-drop, launches, inspector) and the worker contract
  are unchanged.

Evidence (tests only, no build/Helium per round goal):

- Full `npm test`: 357 files / 2348 passed (new: 257-file split into
  256+1 with merged media/revision, exact-256 single post, parallel
  handle slicing, fail-fast before any post).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- `npm run check`: 0 errors, 0 warnings.

## 2026-11-17: A2 read-path composition proof — 1205-track refresh into panels

Status: **implemented; check + full matrix green**. No product change
(one test file); pins the round-1/3/5 slices composing end to end.

- The paged refresh, facade revision guard, and panel feeds were each
  unit-tested, but nothing proved a large library lands whole: a stubbed
  owner answers three 500-row pages for a 1205-track collection and the
  test asserts pinned revisions/offsets, one merged facade push, and
  1205 render-ready library items (stable ids, genre/year/track/size/
  mtime/bitrate richness) plus the matching favorites subset.

Evidence (tests only, no build/Helium per round goal):

- Full `npm test`: 358 files / 2349 passed (new composition test).
- `npm run test:quality-tools`: 11 passed (boundary gate holds).
- `npm run check`: 0 errors, 0 warnings.

