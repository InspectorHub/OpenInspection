#!/usr/bin/env node
/**
 * Database commands, grouped by job with the environment as an argument:
 *
 *   npm run db:migrate [-- local|remote|saas-remote|saas-guarded] [args...]
 *   npm run db:lag     [-- remote|local|saas] [args...]
 *   npm run db:schema  -- check|generate [args...]
 *
 * Defaults preserve the old bare scripts: `db:migrate` applies to local D1,
 * `db:lag` compares against the resolved config's remote D1. The saas forms
 * select wrangler.saas.jsonc; `saas-guarded` is the deploy workflow's
 * guarded migration (scripts/deploy-migrations.mjs), whose own arguments
 * (for example --expect-deployed <sha>) are forwarded untouched.
 */
import { runBin, runScript, stripSeparator, unknownName } from './lib/dispatch.mjs';

const [job, ...rest] = process.argv.slice(2);
const args = stripSeparator(rest);
const SAAS = { WRANGLER_CONFIG: 'wrangler.saas.jsonc' };

if (job === 'migrate') {
    const [env = 'local', ...forwarded] = args;
    switch (env) {
        case 'local':
            runScript('wrangler.mjs', ['d1', 'migrations', 'apply', 'DB', '--local', ...forwarded]);
            break;
        case 'remote':
            runScript('wrangler.mjs', ['d1', 'migrations', 'apply', 'DB', '--remote', ...forwarded]);
            break;
        case 'saas-remote':
            runScript('wrangler.mjs', ['d1', 'migrations', 'apply', 'DB', '--remote', ...forwarded], SAAS);
            break;
        case 'saas-guarded':
            runScript('deploy-migrations.mjs', forwarded);
            break;
        default:
            unknownName('db:migrate environment', env, ['local', 'remote', 'saas-remote', 'saas-guarded']);
    }
} else if (job === 'lag') {
    const [env = 'remote', ...forwarded] = args;
    switch (env) {
        case 'remote':
            runScript('check-migration-lag.mjs', forwarded);
            break;
        case 'local':
            runScript('check-migration-lag.mjs', ['--local', '--label', 'local-d1', ...forwarded]);
            break;
        case 'saas':
            runScript('check-migration-lag.mjs', ['--label', 'saas', ...forwarded], SAAS);
            break;
        default:
            unknownName('db:lag environment', env, ['remote', 'local', 'saas']);
    }
} else if (job === 'schema') {
    const [action, ...forwarded] = args;
    if (action === 'check') runScript('verify-migration-equivalence.mjs', forwarded);
    else if (action === 'generate') runBin('drizzle-kit', ['generate', ...forwarded]);
    else unknownName('db:schema action', action ?? '(none)', ['check', 'generate']);
} else {
    console.error('usage: node scripts/db.mjs <migrate|lag|schema> [args...]  (via npm run db:migrate / db:lag / db:schema)');
    process.exit(2);
}
