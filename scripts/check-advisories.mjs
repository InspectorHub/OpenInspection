#!/usr/bin/env node
/**
 * Dependency-advisory gate (pre-push and CI).
 *
 * WHY THIS EXISTS, given GitHub already runs Dependabot.
 *
 * Dependabot is a server-side scan, and its scan lags the advisory. Measured on
 * 2026-08-08 against this project's own alerts:
 *
 *   dompurify  advisory published 2026-08-07 15:30Z -> alert created 08-08 00:01Z   (8.5 hours)
 *   nanoid     advisory published 2026-07-29 15:31Z -> alert created 08-08 00:18Z   (10 days)
 *
 * A release that reads "Dependabot: 0 open" is therefore reading "GitHub has not
 * scanned this yet", not "there is nothing to find". On the same day, `npm audit`
 * against the official registry reported a HIGH advisory in two of the three
 * repositories while both showed zero open Dependabot alerts. This gate closes
 * that window by asking the registry directly, at push time.
 *
 * THE FAILURE MODE THIS GUARDS AGAINST IN ITSELF.
 *
 * "The audit found nothing" and "the audit could not look" produce the same empty
 * result. This project has repeatedly shipped gates that were blind to their own
 * subject, so this one refuses to report success unless it can prove it examined
 * a real dependency tree:
 *
 *   - the registry must return parseable JSON that is an audit report,
 *   - the report must account for a non-zero number of dependencies,
 *   - a transport error, a timeout, or an endpoint that does not implement audit
 *     is a FAILURE, never a pass.
 *
 * That last one is not hypothetical. This machine's npm registry is a mirror
 * (registry.npmmirror.com) that answers /-/npm/v1/security/* with
 * "[NOT_IMPLEMENTED]", so an audit run without an explicit --registry silently
 * checks nothing. The registry is pinned below for exactly that reason.
 *
 * Usage:
 *   node scripts/check-advisories.mjs [--level=high] [--registry=<url>]
 *
 * Escape hatch (offline, or the registry is down):
 *   SKIP_ADVISORY_AUDIT=1 git push
 * It prints a loud notice. It exists so a genuine outage does not wedge a push —
 * not so a red result can be waved through. The hatch is LOCAL ONLY: in CI
 * (CI / GITHUB_ACTIONS set) SKIP_ADVISORY_AUDIT=1 is a failure, and
 * --registry must name the official registry exactly, so a workflow edit
 * cannot quietly point the audit at an endpoint that answers "clean" or
 * skip it altogether. Locally a non-official registry stays available for a
 * private mirror that implements audit, subject to the shell-safety check
 * below.
 */

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export const OFFICIAL_REGISTRY = 'https://registry.npmjs.org';

// Ordered weakest-first; everything at or above the level fails the gate.
export const ORDER = ['info', 'low', 'moderate', 'high', 'critical'];

/** True when the environment says this is a CI run, not a developer push. */
export function isCiEnv(env = process.env) {
    const set = (v) => typeof v === 'string' && v !== '' && v !== 'false' && v !== '0';
    return set(env.CI) || set(env.GITHUB_ACTIONS);
}

/**
 * The skip hatch is a local escape, never a CI one: returns the problem
 * string when SKIP_ADVISORY_AUDIT is set in CI, else null.
 */
export function skipProblem(env = process.env) {
    if (env.SKIP_ADVISORY_AUDIT === '1' && isCiEnv(env)) {
        return 'SKIP_ADVISORY_AUDIT=1 is set in CI — the advisory audit may not be skipped where it is the gate. Remove the variable from the workflow.';
    }
    return null;
}

// Characters that must never reach the shell spawn below, in either shell:
// POSIX metacharacters, quoting, globbing, and the Windows cmd.exe set
// (%VAR% expansion and ^ escaping are the pair a URL path can carry past a
// plain `new URL()` check). A registry URL needs none of them; percent
// encoding included, since a registry base URL has nothing to encode.
const SHELL_METACHARS = /[\s"'`$&;|<>(){}[\]!#*?~\\^%]/;

/**
 * Validate a --registry value. Returns the problem string, or null when the
 * value may reach the spawn. In CI the value must be the official registry
 * exactly; locally any http(s) URL without credentials, query, fragment or
 * shell metacharacters is accepted.
 */
export function registryProblem(value, { ci = false } = {}) {
    if (typeof value !== 'string' || value.length === 0) return '--registry must be an http(s) URL (got an empty value)';
    // Messages never echo the raw value: it may carry credentials, and a
    // validation error that prints them to a log is its own leak. The host
    // is enough to identify the mistake.
    const shown = value.replace(/\/\/[^/@]*@/, '//<redacted>@');
    if (SHELL_METACHARS.test(value)) {
        return `--registry contains shell metacharacters and will not be passed to a shell (got "${shown}")`;
    }
    let url;
    try {
        url = new URL(value);
    } catch {
        return `--registry must be an http(s) URL (got "${shown}")`;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        return `--registry must be an http(s) URL (got "${shown}")`;
    }
    if (url.username || url.password || url.search || url.hash) {
        return `--registry must not carry credentials, a query or a fragment (got "${shown}")`;
    }
    if (ci && value.replace(/\/+$/, '') !== OFFICIAL_REGISTRY) {
        return `--registry in CI must be ${OFFICIAL_REGISTRY} exactly (got "${shown}") — a workflow may not point the audit at another endpoint`;
    }
    return null;
}

function argValue(argv, flag) {
    const hit = argv.find((a) => a.startsWith(`${flag}=`));
    return hit ? hit.slice(flag.length + 1) : undefined;
}

function die(message, detail) {
    console.error(`[advisories] FAIL — ${message}`);
    if (detail) console.error(String(detail).trim().split('\n').slice(0, 12).join('\n'));
    process.exit(1);
}

function main() {
    const argv = process.argv.slice(2);
    const unknown = argv.filter((a) => !a.startsWith('--registry=') && !a.startsWith('--level='));
    if (unknown.length > 0) die(`unknown argument(s): ${unknown.join(', ')} (expected --level=<level> and/or --registry=<url>)`);

    const ci = isCiEnv();
    const skip = skipProblem();
    if (skip) die(skip);
    if (process.env.SKIP_ADVISORY_AUDIT === '1') {
        console.warn('[advisories] SKIPPED by SKIP_ADVISORY_AUDIT=1 — this push was NOT checked against the advisory database.');
        return;
    }

    const registry = argValue(argv, '--registry') ?? OFFICIAL_REGISTRY;
    const level = argValue(argv, '--level') ?? 'high';
    const timeoutMs = Number(process.env.ADVISORY_AUDIT_TIMEOUT_MS ?? 90_000);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
        die(`ADVISORY_AUDIT_TIMEOUT_MS must be a positive number (got "${process.env.ADVISORY_AUDIT_TIMEOUT_MS}")`);
    }
    if (!ORDER.includes(level)) {
        die(`--level must be one of ${ORDER.join(', ')} (got "${level}")`);
    }
    const problem = registryProblem(registry, { ci });
    if (problem) die(problem);

    // npm audit exits NON-ZERO both when it finds vulnerabilities and when the
    // request fails, so the exit code cannot distinguish them. Capture stdout and
    // decide from the payload.
    //
    // `shell: true` is required, not cosmetic: npm on Windows is `npm.cmd`, and
    // since Node 20 spawning a .cmd without a shell throws EINVAL. Without it this
    // gate fails on every Windows push — for the wrong reason, which is no better
    // than passing for the wrong reason. registry is metachar-validated above because it
    // reaches a shell here.
    let raw;
    try {
        raw = execFileSync(
            'npm',
            ['audit', '--json', `--registry=${registry}`],
            { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], shell: true },
        );
    } catch (err) {
        if (err.signal === 'SIGTERM' || err.code === 'ETIMEDOUT') {
            die(`the registry did not answer within ${timeoutMs}ms (${registry}). ${ci ? 'Re-run the job; the audit may not be skipped in CI.' : 'Offline? Re-run, or push with SKIP_ADVISORY_AUDIT=1 and say so.'}`);
        }
        raw = err.stdout ?? '';
        if (!raw) die(`could not run npm audit against ${registry}`, err.stderr ?? err.message);
    }

    let report;
    try {
        report = JSON.parse(raw);
    } catch {
        die(`${registry} did not return an audit report. A mirror that does not implement /-/npm/v1/security/* answers here, and an unparsed answer is NOT a clean result.`, raw);
    }

    if (report.error) {
        die(`the registry refused the audit request (${registry}).`, JSON.stringify(report.error));
    }

    // Anti-blindness: an audit that examined nothing looks exactly like an audit
    // that found nothing. Demand evidence that a real tree was walked.
    const depTotal = report?.metadata?.dependencies?.total;
    if (typeof depTotal !== 'number' || depTotal <= 0) {
        die('the report accounts for zero dependencies, so it did not examine this project. Refusing to report success on an empty scan.', raw.slice(0, 800));
    }

    const counts = report?.metadata?.vulnerabilities;
    if (!counts || typeof counts.total !== 'number') {
        die('the report carries no vulnerability tally, so its shape is not one this gate understands.', raw.slice(0, 800));
    }

    const threshold = ORDER.indexOf(level);
    const offending = ORDER.slice(threshold).filter((s) => (counts[s] ?? 0) > 0);
    const offendingTotal = offending.reduce((n, s) => n + counts[s], 0);

    if (offendingTotal === 0) {
        const below = ORDER.slice(0, threshold).map((s) => `${s} ${counts[s] ?? 0}`).join(', ');
        console.log(`[advisories] OK — ${depTotal} dependencies checked against ${registry}; nothing at or above "${level}". Below threshold: ${below}.`);
        return;
    }

    console.error(`[advisories] FAIL — ${offendingTotal} advisory/advisories at or above "${level}" (${depTotal} dependencies checked).`);
    for (const [name, v] of Object.entries(report.vulnerabilities ?? {})) {
        if (ORDER.indexOf(v.severity) < threshold) continue;
        const via = (v.via ?? []).find((x) => typeof x === 'object');
        console.error(`  - ${name} ${v.range ?? ''} [${v.severity}] ${via?.title ?? ''}`);
        if (via?.url) console.error(`      ${via.url}`);
        if (v.isDirect === false) console.error('      transitive — a direct `npm update <pkg>` may already be in range; otherwise add an npm "overrides" entry');
    }
    console.error('');
    console.error('⚠️  Do NOT fix this by deleting package-lock.json on Windows: re-resolving drops the');
    console.error('    linux binaries and breaks the ubuntu runner. Update in place and check the count');
    console.error('    of "linux" entries in the lockfile is unchanged.');
    process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
