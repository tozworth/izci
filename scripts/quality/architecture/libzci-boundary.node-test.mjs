import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Boundary gate for the libzci Svelte adoption (A2). The MVP ownership rule
// requires migrated slices to be observation/binding facades with no second
// queue/library implementation beside the owner worker. These assertions run
// under `npm run test:quality-tools` and fail the gate when the contract
// drifts — unlike the informational findings in `report.mjs`.

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const libzciDir = path.join(repoRoot, 'src/lib/services/libzci');

// Worker/worklet realms execute outside the unit-test realm; their behavior
// is covered by the owner/scan suites plus headless evidence.
function isWorkerRealm(name) {
  return name.endsWith('.worker.ts') || name.endsWith('.worklet.ts');
}

// Seams with no unit test today. Transport backends need a live
// AudioContext/worklet node; protocol.ts is the shared wire contract
// exercised through its consumer suites. Entries whose test file appears
// fail the gate so the allowlist cannot go stale.
const UNTESTED_ALLOWLIST = new Map(Object.entries({
  'module-player.ts': 'transport backend needs AudioContext/worklet; covered by headless evidence',
  'protocol.ts': 'shared wire contract; exercised through snapshot/protocol consumer suites',
  'stream-player.ts': 'transport backend needs AudioContext/worklet; covered by headless evidence'
}));

// Legacy queue/library truth must stay out of the core seams. The
// module-playback-settings import (interpolation/ramping vocabulary for
// settings mapping) is the documented exception, not queue/library truth.
const FORBIDDEN_SPECIFIER_PARTS = ['stores/queue', 'stores/up-next', 'stores/library'];

const BLOCK_COMMENT_PATTERN = /\/\*[\s\S]*?\*\//g;
const LINE_COMMENT_PATTERN = /(^|[^:'"])\/\/.*$/gm;
const SPECIFIER_PATTERN = /(?:import|export)[\s\S]*?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

async function sourceNames() {
  const entries = await fs.readdir(libzciDir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts'))
    .map((entry) => entry.name)
    .sort();
}

function importSpecifiers(source) {
  const stripped = source.replace(BLOCK_COMMENT_PATTERN, '').replace(LINE_COMMENT_PATTERN, '$1');
  return [...stripped.matchAll(SPECIFIER_PATTERN)].map((match) => match[1] ?? match[2]);
}

test('every libzci seam has a unit test', async () => {
  const names = await sourceNames();
  const tests = new Set(names.filter((name) => name.endsWith('.test.ts')));
  const missing = names.filter((name) => {
    if (name.endsWith('.test.ts') || isWorkerRealm(name) || UNTESTED_ALLOWLIST.has(name)) return false;
    return !tests.has(name.replace(/\.ts$/, '.test.ts'));
  });
  assert.deepEqual(missing, []);
  const stale = [...UNTESTED_ALLOWLIST.keys()].filter(
    (name) => tests.has(name.replace(/\.ts$/, '.test.ts')) || !names.includes(name)
  );
  assert.deepEqual(stale, []);
});

test('libzci seams stay decoupled from legacy queue/library stores', async () => {
  const names = (await sourceNames()).filter((name) => !name.endsWith('.test.ts'));
  const violations = [];
  for (const name of names) {
    const source = await fs.readFile(path.join(libzciDir, name), 'utf8');
    const bad = importSpecifiers(source).filter((specifier) =>
      FORBIDDEN_SPECIFIER_PARTS.some((part) => specifier.includes(part))
    );
    if (bad.length > 0) violations.push(`${name}: ${bad.join(', ')}`);
  }
  assert.deepEqual(violations, []);
});
