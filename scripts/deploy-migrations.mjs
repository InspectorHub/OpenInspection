#!/usr/bin/env node
/**
 * Deploy-time D1 migration gate.
 *
 * The hosted deploy used to apply migrations BEFORE deploying the
 * code (build → migrate → deploy). That violates SOP §2.1 (code first,
 * migration second): a contract migration could run while the old code still
 * reads the column, which is the 2026-08-11 failure mode. This script moves
 * migration to AFTER the code is live, and only applies it after two preflight
 * checks pass — so an unreviewed or out-of-order migration never reaches the
 * live database:
 *
 *   1. Lag: which committed migrations has the database NOT applied?
 *      (reuses the parser/diff from check-migration-lag.mjs — same source of
 *      truth as `npm run db:lag`.)
 *   2. Ordering (SOP §3): for every pending migration, the commit that
 *      INTRODUCED it must already be present in the deployed worker. This is
 *      the Expand→Migrate→Contract guarantee stated as a check: contract-style
 *      SQL (e.g. DROP COLUMN) must not run before the code that stopped
 *      reading the column is live. The 2026-08-11 incident is why.
 *
 * The deployed commit comes from the worker's own /status endpoint, which
 * reports the commit it actually serves — more truthful than a GitHub run.
 *
 * Only when both checks pass does this apply migrations, after recording a
 * Time Travel bookmark for rollback (whole-DB restore; never `d1 export`,
 * which takes the database offline).
 *
 * Fail-closed: every read that cannot be positively established (database
 * state, /status, git history, bookmark) aborts the deploy. "I could not ask"
 * is never rendered as "safe to proceed".
 *
 * Usage (from the deploy workflow, AFTER the code is deployed):
 *   node scripts/deploy-migrations.mjs --expect-deployed <github.sha>
 * The workflow passes the SHA it just deployed; this script waits for /status
 * to report it before checking ordering, so a migration shipped in the same
 * deploy is judged against the correct (new) worker, not a stale one.
 *
 * The deployment it gates is named entirely by the caller — the DEPLOY_*
 * environment variables the workflow's resolve step exports, or the matching
 * --db-name/--status-url/--baseline-key/--wrangler-config/--migrate-cmd
 * flags. There are no built-in defaults: a default db name or status URL
 * baked in here would silently point a self-hosted run at somebody else's
 * deployment, so a missing value is a clear error instead.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import {
  diffMigrations,
  parseAppliedNames,
  isMissingMigrationsTable,
  accountIdHint,
} from './check-migration-lag.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Deployment-specific values, filled in by resolveDeployConfig() in main().
// No defaults: the caller (the deploy workflow's resolve step, via DEPLOY_*
// env vars, or CLI flags) must name the deployment being gated.
let wranglerConfig = '';
let dbName = '';
let statusUrl = '';
let baselineKey = '';
let migrateCmd = '';

// ---------------------------------------------------------------------------
// Pure helpers (exported for unit tests)
// ---------------------------------------------------------------------------

/** Read the deployed commit from a /status JSON body. Fail on anything unusable. */
export function parseDeployedCommit(body) {
  let data;
  try {
    data = JSON.parse(String(body ?? ''));
  } catch {
    throw new Error('/status did not return JSON');
  }
  if (!data || data.status !== 'ok' || data.app !== 'openinspection-core') {
    throw new Error('/status is not the openinspection worker');
  }
  const commit = data.commit;
  if (typeof commit !== 'string' || !/^[0-9a-f]{7,40}$/i.test(commit)) {
    throw new Error('/status carried no usable commit');
  }
  return commit;
}

/** Extract the Time Travel bookmark from `wrangler d1 time-travel info` output. */
export function extractBookmark(text) {
  const m = /current bookmark is '([^']+)'/i.exec(String(text ?? ''));
  if (!m) throw new Error('no Time Travel bookmark in wrangler output');
  return m[1];
}

/**
 * Ordering check (SOP §3). For each pending migration, resolve the commit that
 * introduced it and require that commit to be an ancestor of the deployed
 * worker. `introducedBy` and `isAncestor` are injected so this is testable.
 */
export function checkOrdering(pending, { introducedBy, isAncestor }) {
  const ok = [];
  const rejected = [];
  for (const file of pending) {
    const commit = introducedBy(file);
    if (!commit) {
      rejected.push({ file, reason: 'no commit introduced this migration' });
      continue;
    }
    if (!isAncestor(commit)) {
      rejected.push({
        file,
        reason: `introducing commit ${commit.slice(0, 8)} is not in the deployed worker`,
      });
      continue;
    }
    ok.push({ file, commit });
  }
  return { pass: rejected.length === 0, ok, rejected };
}

/** Human-readable preflight report; always shows both checks and their verdicts. */
export function renderPreflight({ pending, deployed, ordering, bookmark }) {
  const lines = [
    '',
    'Guarded migration',
    `  deployed worker : ${deployed}`,
    `  pending         : ${pending.length}`,
    ...pending.map((f) => `      ${f}`),
    `  order check     : ${ordering.pass ? 'PASS' : 'FAIL'}`,
    ...ordering.rejected.map((r) => `      ✘ ${r.file}: ${r.reason}`),
  ];
  if (bookmark) lines.push(`  rollback bookmark: ${bookmark}`);
  lines.push('');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function die(msg) {
  console.error(`\n✘ guarded migration: ${msg}`);
  console.error('  Refusing to touch the live database.\n');
  process.exit(1);
}

/** run a command, return trimmed stdout; throw on non-zero unless allowFail. */
function run(args, { allowFail = false, timeout = 120_000 } = {}) {
  const r = spawnSync('npx', args, {
    cwd: ROOT,
    encoding: 'utf8',
    shell: true,
    timeout,
    // The workflow sets WRANGLER_LOG=error to keep the public log from
    // enumerating live resources. But `--json` queries need their stdout
    // payload, which that level suppresses — so force `log` here.
    env: { ...process.env, WRANGLER_LOG: 'log' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (r.error && r.error.code === 'ETIMEDOUT') throw new Error(`command timed out: npx ${args.join(' ')}`);
  if (r.error) throw new Error(`could not run command: ${r.error.message}`);
  if (r.status !== 0 && !allowFail) {
    throw new Error(`npx ${args.join(' ')} exited ${r.status}:\n${(r.stderr ?? '').trim()}${accountIdHint(`${r.stderr ?? ''}\n${r.stdout ?? ''}`)}`);
  }
  return { status: r.status ?? 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}

/** Query applied migration names from the live D1 (same query as db:lag). */
function queryApplied() {
  if (!existsSync(join(ROOT, wranglerConfig))) {
    throw new Error(`${wranglerConfig} is missing — write it from the secret first`);
  }
  const args = [
    'wrangler', 'd1', 'execute', 'DB', '-c', wranglerConfig,
    '--remote', '--json', '--command',
    '"SELECT name FROM d1_migrations ORDER BY name"',
  ];
  const r = run(args);
  if (isMissingMigrationsTable(r.err) || isMissingMigrationsTable(r.out)) return [];
  return parseAppliedNames(r.out);
}

async function fetchDeployedCommit() {
  // Cache-buster: Cloudflare may cache /status, and a stale commit here would
  // make --expect-deployed wait on an old worker version until timeout.
  const url = `${statusUrl}?cb=${Date.now()}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000), cache: 'no-store' });
  if (!res.ok) throw new Error(`${statusUrl} returned HTTP ${res.status}`);
  return parseDeployedCommit(await res.text());
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Wait until /status reports `expected` (the commit just deployed by the
 * workflow). Cloudflare propagates a new Worker version asynchronously; reading
 * too early would compare migrations against the PREVIOUS deployed commit and
 * wrongly reject a migration shipped in this same deploy. Fail closed on
 * timeout. When no expectation is given, return whatever /status reports.
 */
/**
 * Compare the commit /status reports with the one the workflow just deployed.
 * Both are full 40-char SHAs now, but accept either a short prefix on either
 * side for compatibility with an older worker still serving during rollout.
 */
export function matchesDeployed(seen, expected) {
  if (!expected) return true;
  const s = String(seen).toLowerCase();
  const e = String(expected).toLowerCase();
  return e.startsWith(s) || s.startsWith(e);
}

async function waitForDeployedCommit(expected) {
  const deadline = Date.now() + 90_000;
  for (;;) {
    const seen = await fetchDeployedCommit();
    if (matchesDeployed(seen, expected)) return seen;
    if (Date.now() >= deadline) {
      throw new Error(`/status still reports ${seen} after 90s; expected ${expected}`);
    }
    console.log(`  waiting for /status to report ${expected} (currently ${seen})...`);
    await sleep(5_000);
  }
}

const CONFIG_FIELDS = [
  ['dbName', 'DEPLOY_DB_NAME', '--db-name'],
  ['statusUrl', 'DEPLOY_STATUS_URL', '--status-url'],
  ['baselineKey', 'DEPLOY_BASELINE_KEY', '--baseline-key'],
  ['wranglerConfig', 'DEPLOY_WRANGLER_CONFIG', '--wrangler-config'],
  ['migrateCmd', 'DEPLOY_MIGRATE_CMD', '--migrate-cmd'],
];

/**
 * Resolve the deployment config from env vars, with CLI flags winning.
 * Exported for unit tests. Every value is required and none has a built-in
 * default — a default would silently target another deployment — so a
 * missing or empty value throws naming exactly what to set.
 */
export function resolveDeployConfig(env = {}, argv = []) {
  const config = { expectDeployed: null };
  for (const [field, envName] of CONFIG_FIELDS) config[field] = env[envName] || '';
  const flagToField = Object.fromEntries(CONFIG_FIELDS.map(([field, , flag]) => [flag, field]));
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--expect-deployed') config.expectDeployed = argv[++i] ?? null;
    else if (a in flagToField) config[flagToField[a]] = argv[++i] ?? '';
    else throw new Error(`unknown argument: ${a}`);
  }
  const missing = CONFIG_FIELDS
    .filter(([field]) => !config[field])
    .map(([, envName, flag]) => `${envName} (or ${flag})`);
  if (missing.length) {
    throw new Error(
      `missing deployment config: ${missing.join(', ')}. `
      + 'Set the DEPLOY_* environment variables (the deploy workflow resolves them per target) '
      + 'or pass the matching flags. There is no built-in default, so this gate cannot '
      + 'silently run against another deployment.',
    );
  }
  return config;
}

async function main() {
  const config = resolveDeployConfig(process.env, process.argv.slice(2));
  ({ wranglerConfig, dbName, statusUrl, baselineKey, migrateCmd } = config);
  const { expectDeployed } = config;

  // 1. Lag — reuse the same parser and diff as `npm run db:lag`.
  let applied;
  try {
    applied = queryApplied();
  } catch (e) {
    die(`could not read applied migrations from ${dbName}: ${e.message}`);
  }
  const migDir = join(ROOT, 'migrations');
  if (!existsSync(migDir)) die(`migrations directory not found: ${migDir}`);
  const repoFiles = readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();

  // Baseline: names recorded in d1_migrations that legitimately no longer
  // exist in the repo (pre-rebuild squashes). Without it those would look
  // like out-of-band "extra" migrations and block every deploy.
  let acceptedExtra = [];
  try {
    const baseline = JSON.parse(readFileSync(join(ROOT, 'scripts', 'migration-lag-baseline.json'), 'utf8'));
    acceptedExtra = baseline[baselineKey]?.acceptedExtra ?? [];
  } catch (e) {
    die(`could not read migration baseline: ${e.message}`);
  }
  const diff = diffMigrations({ repoFiles, applied, acceptedExtra });
  const pending = diff.missing;

  // Database ahead of the repo is not safe to deploy onto: someone applied
  // SQL out of band, or this checkout predates production (SOP §3).
  if (diff.extra.length || diff.staleAccepted.length) {
    die(`database is ahead of this checkout — out-of-band migrations: ${diff.extra.join(', ') || 'none'}; stale baseline entries: ${diff.staleAccepted.join(', ') || 'none'}`);
  }

  if (pending.length === 0) {
    console.log(`✓ guarded migration: all ${repoFiles.length} committed migration(s) already applied — nothing to do.`);
    return;
  }

  // 2. Ordering — the deployed worker must already carry each migration's commit.
  let deployed;
  try {
    deployed = await waitForDeployedCommit(expectDeployed);
  } catch (e) {
    die(`could not confirm the deployed commit from ${statusUrl}: ${e.message}`);
  }

  const introducedBy = (file) => {
    const r = spawnSync('git', ['log', '--format=%H', '-1', '--', `migrations/${file}`], {
      cwd: ROOT, encoding: 'utf8',
    });
    if (r.status !== 0 || !r.stdout) return null;
    return r.stdout.trim().split('\n')[0];
  };
  const isAncestor = (commit) => {
    const r = spawnSync('git', ['merge-base', '--is-ancestor', commit, deployed], { cwd: ROOT });
    return r.status === 0;
  };
  const ordering = checkOrdering(pending, { introducedBy, isAncestor });

  // 3. Record a rollback bookmark BEFORE applying (read-only; no downtime).
  let bookmark = null;
  try {
    // -c is required: without it wrangler reads the placeholder dev database
    // from wrangler.jsonc, and the bookmark would point at the wrong DB.
    const r = run(['wrangler', 'd1', 'time-travel', 'info', dbName, '-c', wranglerConfig]);
    bookmark = extractBookmark(`${r.out}\n${r.err}`);
  } catch (e) {
    die(`could not record a Time Travel bookmark for ${dbName}: ${e.message}`);
  }

  console.log(renderPreflight({ pending, deployed, ordering, bookmark }));

  if (!ordering.pass) {
    die('ordering check failed — deploy the code that introduces each migration FIRST, then re-run this workflow to apply it.');
  }

  // 4. Apply — only after both preflight checks passed.
  console.log(`Applying ${pending.length} migration(s) to ${dbName}...`);
  try {
    // migrateCmd is an npm script invocation: a script name, optionally
    // followed by ` -- <args>` (the consolidated db:migrate takes its
    // environment that way). Split it so npm receives name and args apart.
    const [migrateScript, ...migrateArgs] = migrateCmd.split(/\s+--\s+/);
    const r = spawnSync('npm', ['run', migrateScript, ...(migrateArgs.length ? ['--', ...migrateArgs.join(' -- ').split(/\s+/)] : [])], {
      cwd: ROOT, encoding: 'utf8', stdio: 'inherit',
    });
    if (r.status !== 0) {
      die(`${migrateCmd} exited ${r.status}. The code is already deployed (Expand phase) — re-run this workflow (or apply manually) once the migration is corrected; the deploy step will be a no-op.`);
    }
  } catch (e) {
    die(`migration failed: ${e.message}`);
  }

  // 5. Confirm convergence (fail-closed: a half-applied migration is not OK).
  try {
    const after = queryApplied();
    const remaining = diffMigrations({ repoFiles, applied: after }).missing;
    if (remaining.length) die(`migrations still pending after apply: ${remaining.join(', ')}`);
    console.log(`✓ guarded migration: ${pending.length} applied, database now in sync.`);
  } catch (e) {
    die(`could not verify post-migration state: ${e.message}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => die(e.stack ?? e.message));
}
