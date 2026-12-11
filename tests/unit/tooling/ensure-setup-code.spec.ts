// Behavioral cover for scripts/ensure-setup-code.mjs's CI guards. The script's
// local path shells out to `npx wrangler`, so these tests exercise only the two
// guards that exit before any wrangler call — plus a source-order assertion
// that keeps the GitHub Actions guard ahead of the secret-listing helper.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const SCRIPT = join(ROOT, 'scripts', 'ensure-setup-code.mjs');
const SOURCE = readFileSync(SCRIPT, 'utf8');

// Clear both CI markers by default so a host running tests inside one of them
// cannot make the "local path" assertions flaky; each test sets its own marker.
const baseEnv: Record<string, string> = { ...process.env, WORKERS_CI: '', GITHUB_ACTIONS: '' };

const run = (extra: Record<string, string>) =>
    spawnSync(process.execPath, [SCRIPT], { cwd: ROOT, encoding: 'utf8', env: { ...baseEnv, ...extra } });

describe('ensure-setup-code — CI guards', () => {
    it('never generates or prints a setup code inside a GitHub Actions run', () => {
        const r = run({ GITHUB_ACTIONS: 'true' });
        expect(r.status).toBe(0);
        expect(r.stdout).toContain('GitHub Actions run detected');
        expect(r.stdout).not.toContain('Setup code:');
        expect(r.stdout).toContain('wrangler secret put SETUP_CODE');
    });

    it('skips under a Workers Build, where the deploy wizard owns SETUP_CODE', () => {
        const r = run({ WORKERS_CI: '1' });
        expect(r.status).toBe(0);
        expect(r.stdout).toContain('Workers Build detected');
        expect(r.stdout).not.toContain('Setup code:');
    });

    it('guards GitHub Actions before any wrangler call is reachable', () => {
        // The guard must sit ahead of existingSecretNames()/putSecret(), which
        // shell out; otherwise a public Actions log could still reach the
        // print path before the env check runs.
        expect(SOURCE.indexOf('process.env.GITHUB_ACTIONS')).toBeGreaterThanOrEqual(0);
        expect(SOURCE.indexOf('process.env.GITHUB_ACTIONS')).toBeLessThan(
            SOURCE.indexOf('function existingSecretNames'),
        );
        expect(SOURCE).toContain("Actions logs are world-readable");
    });
});
