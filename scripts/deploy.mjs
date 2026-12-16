#!/usr/bin/env node
// Deploy orchestrator. Exists because chaining `cross-env ... npm run <step>`
// inside an npm script breaks on Windows in this workspace repo: the nested
// npm.cmd resolves its prefix to the project directory and then looks for
// node_modules/npm/bin/npm-cli.js, which does not exist. Running the steps
// from Node avoids the nested npm.cmd entirely: npm scripts are invoked
// through the running npm's own CLI entry (npm_execpath), and wrangler is
// resolved from node_modules/.bin directly.
//
// Usage: node scripts/deploy.mjs <saas|standalone|workflow> [--dry-run]
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = process.argv[2];
const dryRun = process.argv.includes('--dry-run');

const SAAS_ENV = { WRANGLER_CONFIG: 'wrangler.saas.jsonc' };

// Each step: an npm script name (with optional args after `--`), or
// { wrangler: [...] } for the deploy itself.
// env is merged over process.env for that step only.
const PLANS = {
  // npm run deploy:saas
  saas: [
    { script: 'build', env: SAAS_ENV },
    { script: 'db:lag', args: ['saas'] },
    { wrangler: ['deploy', '-c', 'build/server/wrangler.json'] },
    { script: 'jwt:ensure', env: SAAS_ENV },
  ],
  // npm run deploy
  standalone: [
    { script: 'build' },
    { script: 'db:migrate', args: ['remote'] },
    { script: 'db:lag' },
    { wrangler: ['deploy', '-c', 'build/server/wrangler.json'] },
    { script: 'jwt:ensure' },
    { script: 'setup-code:ensure' },
  ],
  // npm run deploy:standalone:workflow (migrations applied by the workflow)
  workflow: [
    { script: 'build' },
    { script: 'db:lag' },
    { wrangler: ['deploy', '-c', 'build/server/wrangler.json'] },
    { script: 'jwt:ensure' },
    { script: 'setup-code:ensure' },
  ],
};

const plan = PLANS[target];
if (!plan) {
  console.error(`usage: node scripts/deploy.mjs <${Object.keys(PLANS).join('|')}> [--dry-run]`);
  process.exit(2);
}

function run(label, command, args, env) {
  console.log(`[deploy:${target}] ${label}`);
  if (dryRun) return;
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...env },
    // .cmd shims in node_modules/.bin need a shell on Windows.
    shell: process.platform === 'win32',
  });
  if (result.error) {
    console.error(`[deploy:${target}] ${label} failed to start: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[deploy:${target}] ${label} exited with ${result.status ?? result.signal}`);
    process.exit(result.status ?? 1);
  }
}

for (const step of plan) {
  if (step.script) {
    // npm_execpath is set by npm when this runs via `npm run deploy:*` and
    // points at the real npm-cli.js, bypassing npm.cmd prefix resolution.
    const npmCli = process.env.npm_execpath;
    const scriptArgs = step.args?.length ? ['--', ...step.args] : [];
    const label = `npm run ${step.script}${scriptArgs.length ? ` -- ${step.args.join(' ')}` : ''}`;
    if (npmCli && existsSync(npmCli)) {
      run(label, process.execPath, [npmCli, 'run', step.script, ...scriptArgs], step.env);
    } else {
      run(label, 'npm', ['run', step.script, ...scriptArgs], step.env);
    }
  } else {
    const bin = join(
      root,
      'node_modules',
      '.bin',
      process.platform === 'win32' ? 'wrangler.cmd' : 'wrangler',
    );
    run(`wrangler ${step.wrangler.join(' ')}`, existsSync(bin) ? bin : 'wrangler', step.wrangler);
  }
}

console.log(`[deploy:${target}] done`);
