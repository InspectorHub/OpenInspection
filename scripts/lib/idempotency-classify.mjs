/**
 * Idempotency-coverage classification, split from
 * scripts/check-idempotency-coverage.mjs to keep that file under the
 * file-size cap.
 *
 * One route's classification against the baseline tables, plus the
 * suite-wiring evidence check the `verified` verdict rests on.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { read } from './idempotency-parse.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..', '..');
const REPLAY_SPEC_DIR = join(ROOT, 'tests/unit/idempotency');

/** The table-driven suite. Its existence and its import are the evidence. */
export const SUITE_FILE = join(REPLAY_SPEC_DIR, 'route-coverage.spec.ts');

/**
 * Is the table-driven suite still wired to THIS walk?
 *
 * Two failures, both of which would otherwise leave every route scored
 * `verified` on evidence that no longer exists: the file is gone (renamed,
 * deleted), or it stopped importing `collect` from this script and now walks
 * some other list.
 *
 * @param {string} suiteFile
 * @returns {{ ok: boolean, reason: string | null }}
 */
export function checkSuiteWiring(suiteFile) {
    if (!existsSync(suiteFile)) {
        return {
            ok: false,
            reason:
                `the table-driven suite is MISSING at ${suiteFile}. Every route in this gate is ` +
                'scored on that file driving the real app; without it there is no evidence at all.',
        };
    }
    const src = read(suiteFile);
    if (!src.includes('check-idempotency-coverage.mjs')) {
        return {
            ok: false,
            reason:
                `${suiteFile} no longer imports collect() from check-idempotency-coverage.mjs. ` +
                'The gate and the suite must walk ONE source of paths; two walks drift, and the ' +
                'drift is invisible because both sides still report a number.',
        };
    }
    return { ok: true, reason: null };
}

/** Baseline entries whose reason is missing or blank. */
export function findReasonlessEntries(map) {
    return Object.keys(map ?? {})
        .filter((k) => !String(map[k] ?? '').trim())
        .sort();
}

/** Hono pattern match with the trailing `*` wildcard used in the baseline. */
function pathMatches(pattern, path) {
    if (pattern === path) return true;
    if (pattern.endsWith('/*')) return path.startsWith(pattern.slice(0, -1));
    if (pattern === '*') return true;
    return false;
}

/** "METHOD /path" baseline-key match, wildcard-aware. */
export function routeMatches(pattern, route) {
    const [pm, pp] = pattern.split(' ');
    const [rm, rp] = route.split(' ');
    return pm === rm && pathMatches(pp, rp);
}

/**
 * One route's classification. `suiteWired` is the whole population's evidence:
 * when it is false EVERY otherwise-ordinary route falls to `pending`, which is
 * exactly the loud failure a deleted or re-pointed suite deserves.
 *
 * @param {string} route  "METHOD /path"
 * @param {{ unreachableKeys: string[], byDesignKeys: string[], exclusionKeys: string[], suiteWired: boolean }} ctx
 * @returns {'unreachable'|'byDesign'|'excluded'|'verified'|'pending'}
 */
export function classifyRoute(route, { unreachableKeys, byDesignKeys, exclusionKeys, suiteWired }) {
    if (unreachableKeys.some(p => routeMatches(p, route))) return 'unreachable';
    if (byDesignKeys.some(p => routeMatches(p, route))) return 'byDesign';
    if (exclusionKeys.some(p => routeMatches(p, route))) return 'excluded';
    return suiteWired ? 'verified' : 'pending';
}
