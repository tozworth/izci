// Headless Helium evidence battery for the flag-gated libzci profile (A2 gate).
//
// Boots the production build with `?libzci-profile=1` and drives the whole
// inspector against the live owner worker: add-to-library, library browser
// (search/sort/remove), details, groups, queue console (ingest/play/manual
// checkpoint/single move/removal), settings console (shuffle/volume), the
// core-play →transport half (core loop), the Ended advance (core advance),
// the removal stop, and the failure policy (corrupt-file load reported),
// plus the transport→core checkpoint loop.
//
// Headless playback needs `--autoplay-policy=no-user-gesture-required`
// (otherwise Chromium suspends audio with no gesture and transport never
// starts); `--mute-audio` keeps the run silent. That flag combination is
// what makes transport evidence possible headless at all.
//
// Usage: npm run build && node scripts/smoke-libzci-profile.mjs [--port N]
//   [--executable-path ...] [--fixtures dir] [--timeout ms]
// Exit 0 when every section passes with zero page/console errors.
import { mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const crudePkg = join(root, 'libzci/consumers/crude-pwa/package.json');

function loadPlaywright() {
  try {
    return createRequire(join(root, 'package.json'))('playwright');
  } catch {
    return createRequire(crudePkg)('playwright');
  }
}

const argv = process.argv.slice(2);
function flag(name, fallback) {
  const hit = argv.find((arg) => arg === name || arg.startsWith(`${name}=`));
  if (!hit) return fallback;
  const eq = hit.indexOf('=');
  if (eq >= 0) return hit.slice(eq + 1); const next = argv[argv.indexOf(hit) + 1]; return next !== undefined && !next.startsWith('--') ? next : true;
}

const PORT = Number(flag('--port', '5246'));
const EXECUTABLE = String(
  flag('--executable-path', 'C:\\Program Files\\imput\\Helium\\Application\\chrome.exe')
);
const FIXTURES = String(flag('--fixtures', join(root, '.local/libzci/media/m3')));
const STEP_TIMEOUT = Number(flag('--timeout', '60000'));
const HELIUM_ARGS = [
  '--mute-audio',
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--autoplay-policy=no-user-gesture-required'
];
const MEDIA = {
  audio1: 'lyrics.mp3',
  audio2: 'lyrics.ogg',
  image: 'artwork.png'
};

const failures = [];
const notes = [];
function pass(step, detail = '') {
  notes.push(`PASS ${step}${detail ? ` (${detail})` : ''}`);
  console.log(`PASS ${step}${detail ? ` (${detail})` : ''}`);
}
function fail(step, detail) {
  failures.push(`${step}: ${detail}`);
  console.log(`FAIL ${step}: ${detail}`);
}

async function waitForPort(port, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`);
      if (response.ok) {
        await response.body?.cancel().catch(() => {});
        return;
      }
    } catch {
      // Not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`preview server did not answer on ${port} within ${timeoutMs}ms`);
}

async function main() {
  for (const name of Object.values(MEDIA)) {
    if (!existsSync(join(FIXTURES, name))) {
      console.error(`missing fixture: ${join(FIXTURES, name)} (run the media fixtures setup first)`);
      process.exit(2);
    }
  }
  if (!existsSync(join(root, 'dist', 'index.html'))) {
    console.error('missing dist/index.html — run `npm run build` first');
    process.exit(2);
  }
  const { chromium } = loadPlaywright();
  const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], {
    cwd: root,
    stdio: 'ignore',
    shell: process.platform === 'win32'
  });
  const killServer = async () => {
    try {
      if (process.platform === 'win32') {
        const { execFileSync } = await import('node:child_process');
        try {
          execFileSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
        } catch {
          // Fall through to plain kill.
        }
      }
      server.kill();
    } catch {
      // Best effort.
    }
  };
  let context = null;
  const profileDir = mkdtempSync(join(tmpdir(), 'izci-profile-smoke-'));
  const errors = [];
  const warnings = [];
  try {
    await waitForPort(PORT, 60000);
    context = await chromium.launchPersistentContext(profileDir, {
      executablePath: EXECUTABLE,
      headless: true,
      args: HELIUM_ARGS,
      viewport: { width: 1280, height: 900 }
    });
    // Hively repeat proof needs one finite repeat on every module load;
    // streams are unaffected (no other module plays in this run).
    await context.addInitScript(() => {
      window.localStorage.setItem('izci.module-playback-settings.v1', JSON.stringify({ repeatCount: 1 }));
    });
    const attach = (page, tag) => {
      page.on('pageerror', (e) => errors.push(`${tag} pageerror: ${String(e?.message ?? e)}`));
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(`${tag} console: ${m.text()}`);
        if (m.type() === 'warning') warnings.push(`${tag} console: ${m.text()}`);
      });
    };
    const page = context.pages()[0] ?? (await context.newPage());
    attach(page, 'main');
    const waitFn = (p, fn, arg, timeout = STEP_TIMEOUT) =>
      p.waitForFunction(fn, arg, { timeout, polling: 1000 });
    const gotoRetry = async (p, url) => {
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        try {
          await p.goto(url, { waitUntil: 'domcontentloaded' });
          return;
        } catch (error) {
          if (attempt === 4) throw error;
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
    };
    const file = (name) => join(FIXTURES, name);

    await gotoRetry(page, `http://127.0.0.1:${PORT}/?libzci-profile=1`);
    await waitFn(page, () => document.title === 'izci', null);
    await waitFn(page, () => document.body.textContent?.includes('Add files') ?? false, null);
    pass('boot', 'title + Add files');

    const options = await context.newPage();
    attach(options, 'options');
    await gotoRetry(options, `http://127.0.0.1:${PORT}/options.html?view=experimental&libzci-profile=1`);
    await waitFn(options, () => document.body.textContent?.includes('Live profile (libzci)') ?? false, null);
    for (const heading of [
      'Queue console',
      'Settings console',
      'Library',
      'Details',
      'Groups',
      'Add to library'
    ]) {
      await waitFn(options, (text) => document.body.textContent?.includes(text) ?? false, heading);
    }
    pass('inspector', 'all consoles render');

    // Snapshots must be flowing before posting: the role publishes with the
    // binding, but the first queue/catalog facades arrive a beat later, and
    // an early post would land in the error state instead of completing.
    await waitFn(options, () => /rev \d+/.test(document.body.textContent ?? ''), null);
    pass('live', 'queue/catalog snapshots flowing');

    const readQueueIds = () =>
      options.evaluate(() => {
        const h2s = [...document.querySelectorAll('h2')];
        const lib = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = lib?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        if (!node) return [];
        return [...node.querySelectorAll(':scope > li')]
          .map((li) => /#(\d+)/.exec(li.textContent ?? ''))
          .filter(Boolean)
          .map((match) => Number(match[1]));
      });
    const libraryTotal = () =>
      options.evaluate(() => {
        const text = document.body.textContent ?? '';
        const match = text.match(/(\d+) entries/);
        return match ? Number(match[1]) : -1;
      });
    const readLive = () =>
      options.evaluate(() => {
        const text = document.body.textContent ?? '';
        const match = /Live:\s*([0-9.]+s|—)/.exec(text);
        return match ? match[1] : '?';
      });
    const settingsFact = (label) =>
      options.evaluate((name) => {
        const dts = [...document.querySelectorAll('dl.inspector-facts dt')];
        const dt = dts.find((d) => d.textContent?.trim() === name);
        return dt?.nextElementSibling?.textContent?.trim() ?? '';
      }, label);

    // Add to library first: the browser needs catalog entries to browse.
    const addInput = options.locator('h2:has-text("Add to library") + p input[type="file"]');
    await addInput.setInputFiles([file(MEDIA.audio1), file(MEDIA.image)]);
    await waitFn(options, () => document.body.textContent?.includes('Added 2 of 2') ?? false, null);
    if ((await libraryTotal()) !== 2) throw new Error('library total is not 2 after add');
    pass('add-to-library', 'Added 2 of 2');

    // Library browser: search narrows, sort changes, remove drops the total.
    await options.locator('h2:has-text("Library") + p input[type="search"]').fill('M1 marked');
    await options.getByRole('button', { name: 'Load', exact: true }).first().click({ timeout: 15000 });
    await waitFn(options, () => document.body.textContent?.includes('1 entries') ?? false, null);
    const sort = options.locator('h2:has-text("Library") ~ p select').nth(1);
    await sort.selectOption('play_count');
    await waitFn(options, () => document.body.textContent?.includes('1 entries') ?? false, null);
    await options.locator('h2:has-text("Library") + p input[type="search"]').fill('');
    await options.getByRole('button', { name: 'Load', exact: true }).first().click({ timeout: 15000 });
    await waitFn(options, () => document.body.textContent?.includes('2 entries') ?? false, null);
    pass('library-browse', 'search narrows + sort holds');
    await options
      .locator('h2:has-text("Library") ~ ul.library-rows li button', { hasText: 'Remove' })
      .first()
      .click({ timeout: 15000 });
    await waitFn(options, () => document.body.textContent?.includes('1 entries') ?? false, null);
    if ((await libraryTotal()) !== 1) throw new Error('library total did not drop after remove');
    pass('library-remove', 'total drops to 1');

    // Details on the remaining entry: lyrics/artwork/rendition/bookmarks render.
    await options
      .locator('h2:has-text("Library") ~ ul.library-rows li button', { hasText: 'Details' })
      .first()
      .click({ timeout: 15000 });
    await waitFn(options, () => document.body.textContent?.includes('Bookmarks') ?? false, null);
    pass('details', 'bookmarks section renders');

    // Groups: one rollup proves the selector mapping end to end.
    await options.getByRole('button', { name: 'Artists' }).click({ timeout: 15000 });
    await waitFn(
      options,
      () => {
        const h2s = [...document.querySelectorAll('h2')];
        const g = h2s.find((h) => h.textContent?.trim() === 'Groups');
        let node = g?.nextElementSibling;
        while (node && !(node.tagName === 'UL' && node.classList.contains('library-rows'))) {
          node = node.nextElementSibling;
        }
        return !!node && node.querySelectorAll(':scope > li:not(.row-empty)').length > 0;
      },
      null
    );
    pass('groups', 'artists rollup lists rows');

    // Queue console: ingest one fixture into the core queue, then drive it.
    const ingestInput = options.locator('article.view input[type="file"]').nth(0);
    await ingestInput.setInputFiles([file(MEDIA.audio1)]);
    await waitFn(
      options,
      () => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        return !!node && node.querySelectorAll(':scope > li:not(.row-empty)').length > 0;
      },
      null,
      90000
    );
    const ingested = await readQueueIds();
    if (ingested.length === 0) throw new Error('core queue is empty after ingest');
    pass('queue-ingest', `${ingested.length} occurrence(s)`);

    // Two more for move coverage and a guaranteed executor run below: the
    // pair of Play clicks after this lands on row two whatever ingest-select
    // holds, so the occurrence change (and the transport load) always fires.
    await ingestInput.setInputFiles([file(MEDIA.audio1), file(MEDIA.audio2)]);
    await waitFn(
      options,
      () => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        return !!node && node.querySelectorAll(':scope > li:not(.row-empty)').length >= 3;
      },
      null,
      90000
    );
    pass('queue-ingest-more', '3 occurrences');

    // Main queue panel (A2 shell cutover, part 1: read + activate): the
    // workspace Queue tab renders the live core queue behind the flag, and
    // double-clicking a row plays it through core with no legacy touches.
    await waitFn(page, () => document.querySelectorAll('[aria-label="Queue list"] li[data-track-id]').length >= 3, null, 90000);
    pass('panel-queue-lists-core', 'workspace Queue tab lists 3 core rows');
    const panelIds = await readQueueIds();
    // Main comes to front before the workspace dblclick so background
    // throttling cannot stall the actionability check (same guard the
    // removal stop below already uses).
    await page.bringToFront();
    await page.locator('[aria-label="Queue list"] li[data-track-id="libzci-occurrence-1"] [data-track-row-button]').first().dblclick({ timeout: 15000 });
    await waitFn(
      options,
      (ids) => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        if (!node || ids.length < 1) return false;
        const li = [...node.querySelectorAll(':scope > li')].find((el) =>
          el.textContent?.includes('(current)')
        );
        if (!li) return false;
        const match = /#(\d+)/.exec(li.textContent ?? '');
        return match !== null && Number(match[1]) === ids[0];
      },
      panelIds
    );
    pass('panel-queue-activate', `double-click plays #${panelIds[0]} through core`);
    // Inspector returns to front for the console Play pair below: the
    // workspace dblclick needed main in front for actionability, but the
    // following Play clicks + current wait drive the inspector while the
    // previous session proved that arrangement green.
    await options.bringToFront();

    // Play the first two rows in turn and settle on row two: ingest-select
    // may already hold either one, so the pair guarantees an occurrence
    // change (and an executor run) with a known landing row.
    const playButtons = options.locator(
      'h2:has-text("Queue console") ~ ul.library-rows li button',
      { hasText: 'Play' }
    );
    await playButtons.first().click({ timeout: 15000 });
    await playButtons.nth(1).click({ timeout: 15000 });
    const playedIds = await readQueueIds();
    await waitFn(
      options,
      (ids) => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        if (!node || ids.length < 2) return false;
        const li = [...node.querySelectorAll(':scope > li')].find((el) =>
          el.textContent?.includes('(current)')
        );
        if (!li) return false;
        const match = /#(\d+)/.exec(li.textContent ?? '');
        return match !== null && Number(match[1]) === ids[1];
      },
      playedIds
    );
    pass('queue-play', `current → #${playedIds[1]}`);

    // The workspace marker follows the same core current through the panel feed.
    await waitFn(
      page,
      (ids) => {
        const marked = [...document.querySelectorAll('[aria-label="Queue list"] li.playing')];
        return (
          marked.length === 1 &&
          marked[0].getAttribute('data-track-id') === `libzci-occurrence-${ids[1]}`
        );
      },
      playedIds
    );
    pass('panel-queue-marks-current', `workspace marks #${playedIds[1]} playing`);

    // Core loop: the executor materialized the played occurrence into the
    // main transport, whose checkpoints move Live with zero legacy touches
    // since the inspector Play above (no file inputs, no playback buttons).
    const coreBefore = await readLive();
    // Main-page time advances with the transport even if the backgrounded
    // inspector DOM stalls, so log both to separate relay/display stalls
    // from a genuinely stuck transport.
    const mainTimeBefore = await page.evaluate(
      () => (document.body.textContent?.replace(/\s+/g, ' ') ?? '').match(/(\d\d:\d\d \d\d:\d\d)/)?.[1] ?? '?'
    );
    await options.waitForFunction(
      (prev) => {
        const text = document.body.textContent ?? '';
        const match = /Live:\s*([0-9.]+s|—)/.exec(text);
        return match !== null && match[1] !== prev && match[1] !== '0s';
      },
      coreBefore,
      { timeout: 45000, polling: 1000 }
    ).catch(async (error) => {
      const mainTimeAfter = await page.evaluate(
        () => (document.body.textContent?.replace(/\s+/g, ' ') ?? '').match(/(\d\d:\d\d \d\d:\d\d)/)?.[1] ?? '?'
      ).catch(() => '?');
      notes.push(`core-loop-stall main=${mainTimeBefore}->${mainTimeAfter} inspector-live=${await readLive()}`);
      console.log(`core-loop-stall main=${mainTimeBefore}->${mainTimeAfter} inspector-live=${await readLive()}`);
      throw error;
    });
    pass('core-loop', `Live ${coreBefore} → ${await readLive()}`);

    // Removal stop: drop the currently playing row the motion above just
    // proved on transport (no pause: pausing correlated with a silent miss
    // in two runs); the executor unloads the core-driven transport instead
    // of leaving stale audio (or a stale pending load) behind. Main comes to
    // front first so background throttling cannot stall the follower relay
    // mid-assertion. Scoped to the queue list.
    await page.bringToFront();
    const currentRow = options
      .locator('h2:has-text("Queue console") ~ ul.library-rows')
      .first()
      .locator('li', { hasText: '(current)' });
    await currentRow.getByRole('button', { name: 'Remove' }).click({ timeout: 15000 });
    await waitFn(
      options,
      () => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        if (!node) return false;
        const items = [...node.querySelectorAll(':scope > li')];
        return (
          items.length === 2 &&
          items.every((li) => !li.textContent?.includes('(current)')) &&
          items.every((li) => !li.classList.contains('row-empty'))
        );
      },
      null
    );
    pass('queue-remove-stop', 'current row dropped, marker gone');
    // Transport quiescence: no stale audio may start or advance after the
    // removal. The exact stopped state (unloaded 00:00 vs end-frozen) depends
    // on sub-second relay timing, so assert stability rather than a value;
    // unload exactness is unit- plus probe-proven (see the implementation log).
    const mainTime = () =>
      page.evaluate(() => (document.body.textContent?.replace(/\s+/g, ' ') ?? '').match(/(\d\d:\d\d \d\d:\d\d)/)?.[1] ?? '?');
    const stillA = await mainTime();
    await options.waitForTimeout(5000);
    const stillB = await mainTime();
    if (stillA !== stillB) throw new Error(`transport advanced after removal (${stillA} → ${stillB})`);
    pass('transport-quiet', `main transport stable at ${stillB}`);

    // Replay row one: removal left the core without a current, and the
    // advance below asserts movement away from this known landing (plus the
    // legacy loop later proves through the match gate).
    await playButtons.first().click({ timeout: 15000 });
    await waitFn(
      options,
      (ids) => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        if (!node || ids.length < 1) return false;
        const li = [...node.querySelectorAll(':scope > li')].find((el) =>
          el.textContent?.includes('(current)')
        );
        if (!li) return false;
        const match = /#(\d+)/.exec(li.textContent ?? '');
        return match !== null && Number(match[1]) === ids[0];
      },
      playedIds
    );
    pass('queue-replay', `current → #${playedIds[0]}`);

    // Core advance: the replayed track ends on transport; legacy yields the
    // core-driven id and core posts next(ended:true), so the (current)
    // marker moves on from the replayed row.
    // Captured at the replay assertion above (row one, before any audio ends).
    const advancedFrom = playedIds[0];
    await options.waitForFunction(
      (prev) => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        if (!node) return false;
        const li = [...node.querySelectorAll(':scope > li')].find((el) =>
          el.textContent?.includes('(current)')
        );
        if (!li) return false;
        const match = /#(\d+)/.exec(li.textContent ?? '');
        return match !== null && Number(match[1]) !== prev;
      },
      advancedFrom,
      { timeout: 90000, polling: 1000 }
    );
    const advancedTo = await options.evaluate(() => {
      const h2s = [...document.querySelectorAll('h2')];
      const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
      let node = q?.nextElementSibling;
      while (node && node.tagName !== 'UL') node = node.nextElementSibling;
      if (!node) return -1;
      const li = [...node.querySelectorAll(':scope > li')].find((el) =>
        el.textContent?.includes('(current)')
      );
      const match = li ? /#(\d+)/.exec(li.textContent ?? '') : null;
      return match ? Number(match[1]) : -1;
    });
    pass('core-advance', `current #${advancedFrom} → #${advancedTo}`);

    // The advanced occurrence is provably on transport once its checkpoints
    // move Live again (a stale previous track would stay silent off-match,
    // so motion here also re-proves the executor load for the new current).
    const advancedLive = await readLive();
    await options.waitForFunction(
      (prev) => {
        const text = document.body.textContent ?? '';
        const match = /Live:\s*([0-9.]+s|—)/.exec(text);
        return match !== null && match[1] !== prev;
      },
      advancedLive,
      { timeout: 45000, polling: 1000 }
    );
    pass('core-advance-playing', `Live ${advancedLive} → ${await readLive()}`);
    // Core-driven transport pauses via the main PlayerControls first (facade
    // covers libzci occurrences, not just the legacy queue). Pausing here —
    // before the 2 s shuffle wait below — freezes the 2.5 s fixture so Ended
    // cannot fire mid-shuffle and flip Pause back to Play.
    await page.getByRole('button', { name: 'Pause playback', exact: true }).click({ timeout: 15000 });
    await waitFn(page, () => !!document.querySelector('button[aria-label="Play playback"]'), null);
    pass('transport-pause', 'core-driven transport pauses');
    // Main queue panel actions (A2 shell cutover, part 2): randomizing
    // from the workspace Queue tab shuffles the live core queue (set and
    // current preserved, mirroring the inspector proof).
    const panelShuffleBefore = await readQueueIds();
    const panelShuffleCurrent = await options.evaluate(() => {
      const h2s = [...document.querySelectorAll('h2')];
      const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
      let node = q?.nextElementSibling;
      while (node && node.tagName !== 'UL') node = node.nextElementSibling;
      if (!node) return -1;
      const li = [...node.querySelectorAll(':scope > li')].find((el) =>
        el.textContent?.includes('(current)')
      );
      const match = li ? /#(\d+)/.exec(li.textContent ?? '') : null;
      return match ? Number(match[1]) : -1;
    });
    await page.locator('[aria-label="Queue list"] li[data-track-id="libzci-occurrence-1"]').click({ button: 'right', timeout: 15000 });
    await page.getByRole('menuitem', { name: 'Randomize' }).click({ timeout: 15000 });
    await options.waitForTimeout(2000);
    const panelShuffledIds = await readQueueIds();
    const panelShuffledSorted = panelShuffleBefore.slice().sort((a, b) => a - b);
    if (
      panelShuffledIds.length !== panelShuffleBefore.length ||
      !panelShuffledIds.slice().sort((a, b) => a - b).every((id, i) => id === panelShuffledSorted[i])
    ) {
      throw new Error('workspace Randomize lost occurrences');
    }
    const panelShuffledCurrent = await options.evaluate(() => {
      const h2s = [...document.querySelectorAll('h2')];
      const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
      let node = q?.nextElementSibling;
      while (node && node.tagName !== 'UL') node = node.nextElementSibling;
      if (!node) return -1;
      const li = [...node.querySelectorAll(':scope > li')].find((el) =>
        el.textContent?.includes('(current)')
      );
      const match = li ? /#(\d+)/.exec(li.textContent ?? '') : null;
      return match ? Number(match[1]) : -1;
    });
    if (panelShuffledCurrent !== panelShuffleCurrent) throw new Error('workspace Randomize moved current');
    pass('panel-queue-shuffle', 'workspace Randomize preserves set+current');
    // Resume after the paused shuffle so the checkpoint/restart/seek steps
    // below run on playing transport as before.
    await page.getByRole('button', { name: 'Play playback', exact: true }).click({ timeout: 15000 });
    await waitFn(page, () => !!document.querySelector('button[aria-label="Pause playback"]'), null);
    pass('transport-resume', 'core-driven transport resumes after shuffle');

    // Manual checkpoint posts the reported position into the core load.
    await options.locator('p.folder-row:has(button:has-text("Checkpoint")) input[type="number"]').fill('1');
    await options.getByRole('button', { name: 'Checkpoint', exact: true }).click({ timeout: 15000 });
    await waitFn(options, () => /Live:\s*1(\.0)?s/.test(document.body.textContent ?? ''), null);
    pass('queue-checkpoint', 'Live shows 1s');

    // Restart follow: checkpointing the ended track to zero seeks the
    // transport back there (stable ended-at-zero, so no race by
    // construction — the same rule serves Previous-policy restarts).
    await options.locator('p.folder-row:has(button:has-text("Checkpoint")) input[type="number"]').fill('0');
    await options.getByRole('button', { name: 'Checkpoint', exact: true }).click({ timeout: 15000 });
    await waitFn(page, () => document.body.textContent?.includes('00:00') ?? false, null);
    pass('queue-restart', 'transport back at 00:00');
    // Forward follow: checkpointing the ended track away from zero seeks the
    // transport there (stable ended-at-one, so no race by construction).
    await options.locator('p.folder-row:has(button:has-text("Checkpoint")) input[type="number"]').fill('1');
    await options.getByRole('button', { name: 'Checkpoint', exact: true }).click({ timeout: 15000 });
    await waitFn(page, () => document.body.textContent?.includes('00:01') ?? false, null);
    pass('queue-seek-forward', 'transport forward to 00:01');

    // Single move flips the head pair (order-only: the executor stays silent).
    const beforeMove = await readQueueIds();
    await options
      .locator('h2:has-text("Queue console") ~ ul.library-rows li button', { hasText: 'Move down' })
      .first()
      .click({ timeout: 15000 });
    await waitFn(
      options,
      (prev) => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        if (!node) return false;
        const ids = [...node.querySelectorAll(':scope > li')]
          .map((li) => /#(\d+)/.exec(li.textContent ?? ''))
          .filter(Boolean)
          .map((m) => Number(m[1]));
        return ids.length === prev.length && ids[0] === prev[1] && ids[1] === prev[0];
      },
      beforeMove
    );
    pass('queue-move', 'head pair flips live');
    // Queue-next stages one occurrence into Up next without moving current (order-only, no transport churn).
    const readQueueCurrent = () =>
      options.evaluate(() => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        if (!node) return -1;
        const li = [...node.querySelectorAll(':scope > li')].find((el) =>
          el.textContent?.includes('(current)')
        );
        const match = li ? /#(\d+)/.exec(li.textContent ?? '') : null;
        return match ? Number(match[1]) : -1;
      });
    const queueIdsBeforeUpNext = await readQueueIds();
    const currentBeforeUpNext = await readQueueCurrent();
    const upNextCandidate = queueIdsBeforeUpNext.find((id) => id !== currentBeforeUpNext) ?? queueIdsBeforeUpNext[0];
    await options
      .locator('h2:has-text("Queue console") ~ ul.library-rows li button', { hasText: 'Queue next' })
      .nth(queueIdsBeforeUpNext.indexOf(upNextCandidate))
      .click({ timeout: 15000 });
    await waitFn(options, (id) => (document.body.textContent?.includes(`#${id}`) ?? false) && (document.body.textContent?.includes('Up next:') ?? false), upNextCandidate);
    if ((await readQueueCurrent()) !== currentBeforeUpNext) throw new Error('queue-next moved current');
    pass('queue-queue-next', `up next shows #${upNextCandidate}, current holds`);
    // Clear-queued drops the staged Up next entry without moving current.
    await options.getByRole('button', { name: 'Clear queued' }).click({ timeout: 15000 });
    await waitFn(options, () => !(document.body.textContent?.includes('Up next:') ?? false), null);
    if ((await readQueueCurrent()) !== currentBeforeUpNext) throw new Error('clear-queued moved current');
    pass('queue-clear-queued', 'up next cleared, current holds');
    // Order shuffle preserves the occurrence set and the current marker (order-only, executor stays silent).
    const sortedBeforeShuffle = (await readQueueIds()).slice().sort((a, b) => a - b);
    await options.locator('h2:has-text("Queue console") + p.folder-row button:has-text("Shuffle")').click({ timeout: 15000 });
    await options.waitForTimeout(2000);
    const sortedAfterShuffle = (await readQueueIds()).slice().sort((a, b) => a - b);
    if (sortedAfterShuffle.length !== sortedBeforeShuffle.length || !sortedAfterShuffle.every((id, i) => id === sortedBeforeShuffle[i])) throw new Error('shuffle lost occurrences');
    if ((await readQueueCurrent()) !== currentBeforeUpNext) throw new Error('shuffle moved current');
    pass('queue-shuffle', 'occurrence set and current preserved');
    // Clear-queue empties the core queue (removal unloads idle-matched transport); re-ingest one row for the settings/transport/failure sections below.
    await options.locator('h2:has-text("Queue console") + p.folder-row button:has-text("Clear queue")').click({ timeout: 15000 });
    await waitFn(options, () => document.body.textContent?.includes('Queue is empty') ?? false, null);
    pass('queue-clear', 'queue emptied');
    await ingestInput.setInputFiles([file(MEDIA.audio1), file(MEDIA.audio2)]);
    await waitFn(options, () => {
      const h2s = [...document.querySelectorAll('h2')];
      const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
      let node = q?.nextElementSibling;
      while (node && node.tagName !== 'UL') node = node.nextElementSibling;
      return !!node && node.querySelectorAll(':scope > li:not(.row-empty)').length >= 2;
    }, null, 90000);
    pass('queue-reingest', '2 occurrences restored');

    // Settings console: shuffle toggle flips the live core row.
    if ((await settingsFact('Shuffle')) !== 'off') throw new Error('expected Shuffle off before toggle');
    await options.getByRole('button', { name: 'Toggle shuffle' }).click({ timeout: 15000 });
    await waitFn(
      options,
      () => {
        const dts = [...document.querySelectorAll('dl.inspector-facts dt')];
        const dt = dts.find((d) => d.textContent?.trim() === 'Shuffle');
        return (dt?.nextElementSibling?.textContent?.trim() ?? '') === 'on';
      },
      null
    );
    pass('settings-shuffle', 'Shuffle on');

    // Settings console: volume set lands on the live core row.
    await options.locator('p.folder-row:has(button:has-text("Set volume")) input[type="number"]').fill('0.5');
    await options.getByRole('button', { name: 'Set volume' }).click({ timeout: 15000 });
    await waitFn(
      options,
      () => {
        const dts = [...document.querySelectorAll('dl.inspector-facts dt')];
        const dt = dts.find((d) => d.textContent?.trim() === 'Volume');
        return (dt?.nextElementSibling?.textContent?.trim() ?? '') === '0.5';
      },
      null
    );
    pass('settings-volume', 'Volume 0.5');

    // Transport loop: legacy playback of the same file moves the core position.
    await page.locator('input[type="file"]').first().setInputFiles([file(MEDIA.audio1)]);
    await waitFn(page, () => document.body.textContent?.includes('lyrics MP3') ?? false, null, 30000);
    await page.getByRole('button', { name: /lyrics MP3/ }).first().click({ timeout: 15000 });
    await page.waitForTimeout(1500);
    await page.getByRole('button', { name: 'Play playback', exact: true }).click({ timeout: 15000 });
    const before = await readLive();
    await options.waitForFunction(
      (prev) => {
        const text = document.body.textContent ?? '';
        const match = /Live:\s*([0-9.]+s|—)/.exec(text);
        return match !== null && match[1] !== prev && match[1] !== '0s';
      },
      before,
      { timeout: 45000, polling: 1000 }
    );
    pass('transport-loop', `Live ${before} → ${await readLive()}`);

    // Hively repeat: the seeded module repeatCount doubles the AHX total
    // and playback renders past the single-play end (looped audio, not
    // just a longer label). The paired Play clicks land on the fresh row
    // whatever ingest-select holds, mirroring the queue-play pattern.
    const ahxPath = join(root, '.local/libzci/media/m1/tone.ahx');
    if (!existsSync(ahxPath)) throw new Error(`missing fixture: ${ahxPath} (m1 module fixtures)`);
    await ingestInput.setInputFiles([ahxPath]);
    await waitFn(
      options,
      () => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        return !!node && node.querySelectorAll(':scope > li:not(.row-empty)').length >= 3;
      },
      null,
      90000
    );
    pass('hively-ingest', 'AHX occurrence staged');
    const ahxIds = await readQueueIds();
    const ahxPlayButtons = options.locator(
      'h2:has-text("Queue console") ~ ul.library-rows li button',
      { hasText: 'Play' }
    );
    // Settle each Play before the next: a click issued while queueWorking
    // is still true is swallowed by the inspector guard.
    const waitForCurrent = (id) =>
      waitFn(
        options,
        (wanted) => {
          const h2s = [...document.querySelectorAll('h2')];
          const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
          let node = q?.nextElementSibling;
          while (node && node.tagName !== 'UL') node = node.nextElementSibling;
          if (!node) return false;
          const li = [...node.querySelectorAll(':scope > li')].find((el) =>
            el.textContent?.includes('(current)')
          );
          if (!li) return false;
          const match = /#(\d+)/.exec(li.textContent ?? '');
          return match !== null && Number(match[1]) === wanted;
        },
        id
      );
    await ahxPlayButtons.nth(ahxIds.length - 2).click({ timeout: 15000 });
    await waitForCurrent(ahxIds[ahxIds.length - 2]);
    await ahxPlayButtons.last().click({ timeout: 15000 });
    await waitForCurrent(ahxIds[ahxIds.length - 1]);
    pass('hively-play', `current → #${ahxIds[ahxIds.length - 1]}`);
    await waitFn(page, () => (document.body.textContent ?? '').includes(' 00:03'), null);
    pass('hively-repeat-duration', 'transport shows the doubled total');
    // Live stays silent here by design (checkpoint-sync refuses to post
    // core-driven positions while the legacy queue holds a different
    // track), so the looped rendering is proven on the player-bar clock
    // instead: current time at/after 00:02 lies past the 1.92 s single end.
    await waitFn(page, () => /00:0[23]\s+00:03/.test(document.body.textContent ?? ''), null, 90000);
    pass('hively-repeat-live', 'player clock renders past the single end');

    // Failure policy: an undecodable file reports its load failure instead
    // of stalling silently, and nothing advances past it. (The error banner
    // itself is pre-existing App behavior under investigation — see the
    // implementation log — so this gate asserts the reporting path firing.)
    let garbagePath = null;
    let garbagePath2 = null;
    try {
      garbagePath = join(tmpdir(), 'izci-corrupt-probe.mp3');
      writeFileSync(garbagePath, 'this is not audio\n'.repeat(200));
      garbagePath2 = join(tmpdir(), 'izci-corrupt-probe-b.mp3');
      writeFileSync(garbagePath2, 'this is still not audio\n'.repeat(200));
      await ingestInput.setInputFiles([garbagePath, garbagePath2]);
      await waitFn(
        options,
        () => {
          const h2s = [...document.querySelectorAll('h2')];
          const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
          let node = q?.nextElementSibling;
          while (node && node.tagName !== 'UL') node = node.nextElementSibling;
          return !!node && node.querySelectorAll(':scope > li:not(.row-empty)').length >= 4;
        },
        null,
        90000
      );
      pass('failure-ingest', 'corrupt files queue');
      await options
        .locator('h2:has-text("Queue console") ~ ul.library-rows li button', { hasText: 'Play' })
        .last()
        .click({ timeout: 15000 });
      const failedIds = await readQueueIds();
      await waitFn(
        options,
        (ids) => {
          const h2s = [...document.querySelectorAll('h2')];
          const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
          let node = q?.nextElementSibling;
          while (node && node.tagName !== 'UL') node = node.nextElementSibling;
          if (!node || ids.length < 1) return false;
          const li = [...node.querySelectorAll(':scope > li')].find((el) =>
            el.textContent?.includes('(current)')
          );
          if (!li) return false;
          const match = /#(\d+)/.exec(li.textContent ?? '');
          return match !== null && Number(match[1]) === ids[ids.length - 1];
        },
        failedIds
      );
      pass('failure-play', `current → #${failedIds[failedIds.length - 1]}`);
      // Previous/Next between two corrupt occurrences: marker moves while transport stays in error (no Ended auto-advance to race).
      const readFailCurrent = () =>
        options.evaluate(() => {
          const h2s = [...document.querySelectorAll('h2')];
          const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
          let node = q?.nextElementSibling;
          while (node && node.tagName !== 'UL') node = node.nextElementSibling;
          if (!node) return -1;
          const li = [...node.querySelectorAll(':scope > li')].find((el) =>
            el.textContent?.includes('(current)')
          );
          const match = li ? /#(\d+)/.exec(li.textContent ?? '') : null;
          return match ? Number(match[1]) : -1;
        });
      const beforePrev = await readFailCurrent();
      await options.locator('h2:has-text("Queue console") + p.folder-row button:has-text("Previous")').click({ timeout: 15000 });
      await waitFn(options, (prev) => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        if (!node) return false;
        const li = [...node.querySelectorAll(':scope > li')].find((el) =>
          el.textContent?.includes('(current)')
        );
        const match = li ? /#(\d+)/.exec(li.textContent ?? '') : null;
        return match !== null && Number(match[1]) !== prev;
      }, beforePrev);
      pass('failure-previous', `current #${beforePrev} → #${await readFailCurrent()} (both corrupt, transport holds error)`);
      const beforeNext = await readFailCurrent();
      await options.locator('h2:has-text("Queue console") + p.folder-row button:has-text("Next")').click({ timeout: 15000 });
      await waitFn(options, (prev) => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        if (!node) return false;
        const li = [...node.querySelectorAll(':scope > li')].find((el) =>
          el.textContent?.includes('(current)')
        );
        const match = li ? /#(\d+)/.exec(li.textContent ?? '') : null;
        return match !== null && Number(match[1]) !== prev;
      }, beforeNext);
      pass('failure-next', `current #${beforeNext} → #${await readFailCurrent()} (round trip, still error)`);
      // PlayerControls step buttons route to core Previous/Next for core-driven transport (facade, not legacy queue).
      const beforeBarPrev = await readFailCurrent();
      await page.getByRole('button', { name: 'Previous track', exact: true }).click({ timeout: 15000 });
      await waitFn(options, (prev) => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        if (!node) return false;
        const li = [...node.querySelectorAll(':scope > li')].find((el) =>
          el.textContent?.includes('(current)')
        );
        const match = li ? /#(\d+)/.exec(li.textContent ?? '') : null;
        return match !== null && Number(match[1]) !== prev;
      }, beforeBarPrev);
      pass('failure-bar-previous', `PlayerControls Previous moves current #${beforeBarPrev} → #${await readFailCurrent()}`);
      const beforeBarNext = await readFailCurrent();
      await page.getByRole('button', { name: 'Next track', exact: true }).click({ timeout: 15000 });
      await waitFn(options, (prev) => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        if (!node) return false;
        const li = [...node.querySelectorAll(':scope > li')].find((el) =>
          el.textContent?.includes('(current)')
        );
        const match = li ? /#(\d+)/.exec(li.textContent ?? '') : null;
        return match !== null && Number(match[1]) !== prev;
      }, beforeBarNext);
      pass('failure-bar-next', `PlayerControls Next moves current #${beforeBarNext} → #${await readFailCurrent()}`);
      let reported = false;
      for (let i = 0; i < 18 && !reported; i += 1) {
        await page.waitForTimeout(5000);
        reported = warnings.some((w) => w.includes('transport load failed'));
      }
      if (!reported) throw new Error('transport load failure was never reported');
      pass('failure-report', 'load failure reported, nothing advances');
      // Transport failure surfaces visibly in the main banner (not just console).
      await waitFn(page, () => !!document.querySelector('aside.error-banner'), null);
      pass('failure-banner', 'banner renders on load failure');
      const readFailedCurrent = () =>
        options.evaluate(() => {
          const h2s = [...document.querySelectorAll('h2')];
          const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
          let node = q?.nextElementSibling;
          while (node && node.tagName !== 'UL') node = node.nextElementSibling;
          if (!node) return -1;
          const li = [...node.querySelectorAll(':scope > li')].find((el) =>
            el.textContent?.includes('(current)')
          );
          const match = li ? /#(\d+)/.exec(li.textContent ?? '') : null;
          return match ? Number(match[1]) : -1;
        });
      const failedAt = await readFailedCurrent();
      await options.waitForTimeout(5000);
      if ((await readFailedCurrent()) !== failedAt || failedAt < 0) {
        throw new Error('core advanced past the failed load');
      }
      pass('failure-stays', `current holds at #${failedAt}`);
      // Share-nudges must not clear the visible error with a doomed retry.
      if (!(await page.evaluate(() => !!document.querySelector('aside.error-banner')))) {
        throw new Error('banner cleared before recovery');
      }
      pass('failure-banner-stays', 'banner persists while failed current holds');
      // Prepared-source stability: rapid core navigation with preparation
      // armed converges on the last selection and never disturbs the held
      // transport error (deterministic chain: bar-next landed on the last
      // row, so Previous/Next/Previous must alternate).
      const prepStart = await readFailedCurrent();
      await options.locator('h2:has-text("Queue console") + p.folder-row button:has-text("Previous")').click({ timeout: 15000 });
      await waitFn(options, (prev) => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        if (!node) return false;
        const li = [...node.querySelectorAll(':scope > li')].find((el) =>
          el.textContent?.includes('(current)')
        );
        const match = li ? /#(\d+)/.exec(li.textContent ?? '') : null;
        return match !== null && Number(match[1]) !== prev;
      }, prepStart);
      const prepMid = await readFailedCurrent();
      await options.locator('h2:has-text("Queue console") + p.folder-row button:has-text("Next")').click({ timeout: 15000 });
      await waitFn(options, (prev) => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        if (!node) return false;
        const li = [...node.querySelectorAll(':scope > li')].find((el) =>
          el.textContent?.includes('(current)')
        );
        const match = li ? /#(\d+)/.exec(li.textContent ?? '') : null;
        return match !== null && Number(match[1]) !== prev;
      }, prepMid);
      const prepBack = await readFailedCurrent();
      await options.locator('h2:has-text("Queue console") + p.folder-row button:has-text("Previous")').click({ timeout: 15000 });
      await waitFn(options, (prev) => {
        const h2s = [...document.querySelectorAll('h2')];
        const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
        let node = q?.nextElementSibling;
        while (node && node.tagName !== 'UL') node = node.nextElementSibling;
        if (!node) return false;
        const li = [...node.querySelectorAll(':scope > li')].find((el) =>
          el.textContent?.includes('(current)')
        );
        const match = li ? /#(\d+)/.exec(li.textContent ?? '') : null;
        return match !== null && Number(match[1]) !== prev;
      }, prepBack);
      if ((await readFailedCurrent()) !== prepMid) throw new Error('rapid navigation did not converge on the last selection');
      if (!(await page.evaluate(() => !!document.querySelector('aside.error-banner')))) {
        throw new Error('preparation cleared the held transport error');
      }
      pass('prep-stability', `rapid Previous/Next/Previous converges at #${prepMid}, error holds`);

      // Main queue panel removal (part 2): removing a non-current row from
      // the workspace Queue tab drops it from the live core queue with the
      // current marker held (removal of other content stays silent).
      const panelRemoveIds = await readQueueIds();
      const panelRemoveCurrent = await readFailedCurrent();
      const panelRemoveTarget = panelRemoveIds.find((id) => id !== panelRemoveCurrent) ?? panelRemoveIds[0];
      const panelRowsBefore = await page.locator('[aria-label="Queue list"] li[data-track-id]').count();
      await page.locator(`[aria-label="Queue list"] li[data-track-id="libzci-occurrence-${panelRemoveTarget}"]`).click({ button: 'right', timeout: 15000 });
      await page.getByRole('menuitem', { name: 'Remove' }).click({ timeout: 15000 });
      await waitFn(
        options,
        (before) => {
          const h2s = [...document.querySelectorAll('h2')];
          const q = h2s.find((h) => h.textContent?.trim() === 'Queue console');
          let node = q?.nextElementSibling;
          while (node && node.tagName !== 'UL') node = node.nextElementSibling;
          if (!node) return false;
          const ids = [...node.querySelectorAll(':scope > li')]
            .map((li) => /#(\d+)/.exec(li.textContent ?? ''))
            .filter(Boolean)
            .map((m) => Number(m[1]));
          const li = [...node.querySelectorAll(':scope > li')].find((el) =>
            el.textContent?.includes('(current)')
          );
          const match = li ? /#(\d+)/.exec(li.textContent ?? '') : null;
          return (
            ids.length === before.ids.length - 1 &&
            !ids.includes(before.target) &&
            match !== null &&
            Number(match[1]) === before.current
          );
        },
        { ids: panelRemoveIds, current: panelRemoveCurrent, target: panelRemoveTarget }
      );
      await waitFn(
        page,
        (before) => document.querySelectorAll('[aria-label="Queue list"] li[data-track-id]').length === before - 1,
        panelRowsBefore
      );
      pass('panel-queue-remove', `workspace Remove drops #${panelRemoveTarget}, current holds`);
    } finally {
      if (garbagePath) rmSync(garbagePath, { force: true });
      if (garbagePath2) rmSync(garbagePath2, { force: true });
    }

    // Oda boots headless via deeplink on the same profile (session-only shell over the same runtime).
    await page.goto(`http://127.0.0.1:${PORT}/oda?libzci-profile=1`, { waitUntil: 'domcontentloaded' });
    await waitFn(page, () => !!document.querySelector('div.oda-shell[data-oda-active="true"]'), null);
    pass('oda-boot', 'Oda shell renders via deeplink');

    // Zero page/console errors across both documents.
    if (errors.length > 0) throw new Error(`page/console errors: ${JSON.stringify(errors.slice(0, 5))}`);
    pass('console', 'zero page/console errors');
  } catch (error) {
    fail(`battery@${notes.length ? notes[notes.length - 1] : 'start'}`, String(error?.message ?? error).slice(0, 400));
  } finally {
    // Always surface captured page/console errors: aborts otherwise hide
    // the engine evidence (e.g. a WASM trap) behind the wait timeout.
    if (errors.length > 0) console.log(`PAGEERRORS ${JSON.stringify(errors.slice(0, 10))}`);
    if (warnings.length > 0) console.log(`WARNINGS ${JSON.stringify(warnings.slice(0, 10))}`);
    await context?.close().catch(() => {});
    rmSync(profileDir, { recursive: true, force: true });
    killServer();
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  console.log(notes.join('\n'));
  if (failures.length > 0) {
    console.log(failures.join('\n'));
    process.exit(1);
  }
  console.log('SMOKE PASS');
}

await main().catch((error) => {
  console.error(`battery crashed: ${String(error?.message ?? error).slice(0, 400)}`);
  process.exit(1);
});
