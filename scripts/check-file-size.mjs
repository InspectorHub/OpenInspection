#!/usr/bin/env node
/**
 * Large-file ratchet gate (anti-monolith).
 *
 * Flags source files over MAX_LINES. Files already over the limit are
 * grandfathered in `scripts/file-size-baseline.json` with their current line
 * count as a CAP — the ratchet only tightens:
 *   - a NEW file over the limit              → FAIL
 *   - a grandfathered file GROWS past its cap → FAIL
 *   - a grandfathered file SHRINKS            → OK (run `--update` to lock the lower cap)
 *
 * Splitting a file is the intended fix; bumping the baseline is a deliberate,
 * reviewed escape hatch (same philosophy as db:schema -- check's KNOWN_ACCEPTED and the
 * bundle-size cap). Generated files are excluded. Tests carry their own
 * higher cap (TEST_MAX_LINES) with their own baseline: a spec is allowed to
 * be long, but not unboundedly, and fixture casting hides shape drift in
 * exactly the largest files.
 *
 *   node scripts/check-file-size.mjs            # gate (CI + pre-commit via `lint`)
 *   node scripts/check-file-size.mjs --update   # regenerate the baseline snapshot
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';

const MAX_LINES = 400;
const TEST_MAX_LINES = 800;
const root = process.cwd();
const BASELINE = join(root, 'scripts', 'file-size-baseline.json');
const TEST_BASELINE = join(root, 'scripts', 'test-file-size-baseline.json');

// Exclude generated output + tests (they are not hand-maintained source).
const EXCLUDE = [
  /(^|\/)node_modules\//,
  /\.d\.ts$/, // generated decls (worker-configuration.d.ts, etc.)
  /(^|\/)tests?\//,
  /\.(spec|test)\.tsx?$/,
  /(^|\/)build\//,
  /(^|\/)drizzle-tmp\//,
  /(^|\/)\.react-router\//,
  /\/\+types\//, // react-router generated route types
  // The gate registry is a list that grows by rule: every new gate adds a line,
  // and splitting a list in two only moves the growth. Exempted by decision
  // (2026-10-14), not grandfathered, so it carries no baseline entry.
  /^scripts\/lib\/gate-registry\.mjs$/,
];

// ⚠️ `.mjs` IS IN SCOPE, and was not until 2026-08-31.
// The ceiling read `*.ts`/`*.tsx` only, so every gate script in this very
// directory was invisible to it — including `verify-statutory-render.mjs` at
// 1282 lines, three times the limit it exists to enforce, sitting beside the
// file enforcing it. Sixteen scripts were already over when the glob widened;
// they are grandfathered at their current size like any other, which is the
// ratchet doing its job rather than an exemption: none of them may grow, and a
// new one over 400 lines fails outright.
const files = execSync('git ls-files "*.ts" "*.tsx" "*.mjs"', { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter(Boolean)
  .filter((f) => !EXCLUDE.some((re) => re.test(f)));

// `git ls-files` lists what the INDEX tracks, which still includes a file
// deleted in the working tree but not yet staged — reading it throws ENOENT and
// takes the whole gate down. A file with no content on disk has no size to
// measure, so it is skipped; the count is printed on every run, because a skip
// the operator cannot see is indistinguishable from a file that passed.
const oversized = {};
let skippedMissing = 0;
for (const f of files) {
  const abs = join(root, f);
  if (!existsSync(abs)) {
    skippedMissing += 1;
    continue;
  }
  const n = readFileSync(abs, 'utf8').split('\n').length;
  if (n > MAX_LINES) oversized[f] = n;
}

const testFiles = execSync('git ls-files --cached --others --exclude-standard "*.ts" "*.tsx"', { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter(Boolean)
  .filter((f) => /(^|\/)tests?\//.test(f) || /\.(spec|test)\.tsx?$/.test(f))
  .filter((f) => existsSync(join(root, f)));
const testOversized = {};
for (const f of testFiles) {
  const n = readFileSync(join(root, f), 'utf8').split('\n').length;
  if (n > TEST_MAX_LINES) testOversized[f] = n;
}

if (files.length === 0 || testFiles.length === 0) {
  console.log('✘ File-size gate — scanned 0 files. The file list is empty, so this');
  console.log('  run proves nothing. Check the `git ls-files` invocation.');
  process.exit(1);
}

if (process.argv.includes('--update')) {
  const sorted = Object.fromEntries(Object.entries(oversized).sort((a, b) => b[1] - a[1]));
  writeFileSync(BASELINE, JSON.stringify(sorted, null, 2) + '\n');
  const testSorted = Object.fromEntries(Object.entries(testOversized).sort((a, b) => b[1] - a[1]));
  writeFileSync(TEST_BASELINE, JSON.stringify(testSorted, null, 2) + '\n');
  console.log(`Updated baselines: ${Object.keys(sorted).length} source files > ${MAX_LINES} lines, ${Object.keys(testSorted).length} test files > ${TEST_MAX_LINES} lines.`);
  process.exit(0);
}

const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {};
const violations = [];
for (const [f, n] of Object.entries(oversized)) {
  if (!(f in baseline)) violations.push(`  ✘ NEW file over ${MAX_LINES} lines: ${f} (${n})`);
  else if (n > baseline[f]) violations.push(`  ✘ grew past its cap: ${f} (${n} > baseline ${baseline[f]})`);
}

const testBaseline = existsSync(TEST_BASELINE) ? JSON.parse(readFileSync(TEST_BASELINE, 'utf8')) : {};
for (const [f, n] of Object.entries(testOversized)) {
  if (!(f in testBaseline)) violations.push(`  ✘ NEW test file over ${TEST_MAX_LINES} lines: ${f} (${n})`);
  else if (n > testBaseline[f]) violations.push(`  ✘ test file grew past its cap: ${f} (${n} > baseline ${testBaseline[f]})`);
}

// Grandfathered files that shrank (or vanished) — not a failure; nudge a ratchet.
const tightened = [
  ...Object.entries(baseline).filter(([f, cap]) => !(f in oversized) || oversized[f] < cap),
  ...Object.entries(testBaseline).filter(([f, cap]) => !(f in testOversized) || testOversized[f] < cap),
];

if (violations.length) {
  console.log(`\n✘ File-size gate — ${violations.length} violation(s) (source limit ${MAX_LINES} lines, test limit ${TEST_MAX_LINES} lines):`);
  console.log(violations.join('\n'));
  console.log('\n  Fix: split the file into focused units. Only if genuinely unavoidable,');
  console.log('  bump the matching baseline (file-size / test-file-size) — a reviewed decision.');
  process.exit(1);
}

console.log(
  `✅ File-size gate — scanned ${files.length - skippedMissing} file(s), ` +
    `no new files over ${MAX_LINES} lines; ` +
    `${Object.keys(baseline).length} grandfathered (capped at current size); ` +
    `scanned ${testFiles.length} test file(s), ${Object.keys(testBaseline).length} over ${TEST_MAX_LINES} lines grandfathered.`,
);
if (skippedMissing) {
  console.log(
    `   ${skippedMissing} tracked file(s) skipped — deleted in the working tree, nothing to measure.`,
  );
}
if (tightened.length) {
  console.log(
    `   ${tightened.length} grandfathered file(s) shrank — run \`npm run gate -- filesize --update\` to tighten the ratchet.`,
  );
}
process.exit(0);
