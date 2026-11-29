/**
 * Submit-guard verdicts (Rules A + C evaluation), split from
 * scripts/check-submit-guard.mjs to keep that file under the file-size cap.
 *
 * Pure functions so the spec can test them without a file tree.
 * `AWAITING_CEILING_PATH` is computed here the same way the checker
 * computes it, so the failure text names the identical path.
 */
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffBaseline } from './symbol-baseline.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const AWAITING_CEILING_PATH = join(__dirname, '..', 'submit-guard-awaiting-ceiling.json');

export /** Client surfaces only. The posture is about what the BROWSER does. */
const SCAN_ROOTS = ['app', 'packages/field-ui/src'];

export /**
 * The floor. `app/` holds ~680 non-test sources; a scan that sees fewer than
 * this is looking at the wrong tree (a bad cwd, a renamed directory, a broken
 * walk) and must not be allowed to report success.
 */
const MIN_FILES = 300;

/**
 * The baseline holds two populations and they must not be confused:
 *
 *   EXEMPT   — this call is not a user-initiated mutation (a read, an effect, a
 *              poll, a queue drain), or the hook's `Record<string,string>`
 *              signature cannot carry its payload (FormData / JSON bodies).
 *              These stay forever, and the reason says which.
 *   AWAITING — a genuine user mutation that has not been converted to
 *              useGuardedSubmit yet. Frozen so the ratchet still catches NEW raw
 *              submits while the conversion lands directory by directory.
 *
 * They are told apart by this marker in the reason text, and BOTH counts are
 * printed on every run. A single undifferentiated number would let the debt sit
 * here indefinitely reading as "audited".
 */
const CONVERSION_DEBT = /AWAITING #106 CONVERSION/;

// ---------------------------------------------------------------------------
// RULE C — the AWAITING ratchet.
// ---------------------------------------------------------------------------

/**
 * The declared conversion debt, counted per source file.
 *
 * Read from the BASELINE, not from the hits: converting a call site leaves its
 * baseline entry behind as a stale key until someone runs `--update`, and the
 * debt is what the file DECLARES. Counting hits instead would make every
 * conversion red until the flag was run, which is the friction that teaches
 * people to run `--update` without reading it.
 *
 * @param {Record<string,string>} baseline
 * @returns {Map<string, number>} relpath -> awaiting entries in that file
 */
export function awaitingByFile(baseline) {
    const out = new Map();
    for (const [key, reason] of Object.entries(baseline)) {
        if (!CONVERSION_DEBT.test(String(reason ?? ''))) continue;
        const file = key.split('::')[0];
        out.set(file, (out.get(file) ?? 0) + 1);
    }
    return out;
}

function sum(values) {
    let t = 0;
    for (const v of values) t += v;
    return t;
}

/**
 * The ratchet's verdict, as a pure function.
 *
 * @param {{ awaiting: Map<string,number>, ceiling: Record<string,number> | null }} input
 *   `ceiling` is null when the file is missing or unparseable — which is a
 *   FAILURE, never "nothing to check". A gate that cannot read its own frozen
 *   copy knows nothing, and knowing nothing must not read as green.
 * @returns {{ ok: boolean, awaitingTotal: number, ceilingTotal: number,
 *             over: string[], under: string[], failures: string[] }}
 */
export function evaluateAwaitingRatchet({ awaiting, ceiling }) {
    const failures = [];
    const awaitingTotal = sum(awaiting.values());
    if (ceiling === null || typeof ceiling !== 'object' || Array.isArray(ceiling)) {
        return {
            ok: false,
            awaitingTotal,
            ceilingTotal: 0,
            over: [],
            under: [],
            failures: [
                `the awaiting ceiling at ${AWAITING_CEILING_PATH} is missing or is not a JSON object. ` +
                'It is committed and seeded by hand; restore it from git rather than regenerating it, ' +
                'because a regenerated ceiling freezes whatever debt happens to be there today. ' +
                'Refusing to report success on a ratchet whose frozen copy could not be read.',
            ],
        };
    }

    const bad = Object.entries(ceiling).filter(
        ([, n]) => !Number.isInteger(n) || n < 0,
    );
    if (bad.length > 0) {
        failures.push(
            'the awaiting ceiling holds values that are not non-negative integers: ' +
            bad.map(([f, n]) => `${f} = ${JSON.stringify(n)}`).join(', ') +
            '. An unreadable entry is a failure, not a zero.',
        );
    }

    const ceilingTotal = sum(Object.values(ceiling).filter((n) => Number.isInteger(n) && n >= 0));
    const files = [...new Set([...awaiting.keys(), ...Object.keys(ceiling)])].sort();
    const over = files.filter((f) => (awaiting.get(f) ?? 0) > (ceiling[f] ?? 0));
    const under = files.filter((f) => (awaiting.get(f) ?? 0) < (ceiling[f] ?? 0));

    // The detector-broke check, and the reason it is not folded into the
    // `under` branch: a marker that stops matching reads as a completed
    // burn-down, and "the debt is gone" is the single most attractive wrong
    // answer this gate can give.
    if (awaitingTotal === 0 && ceilingTotal > 0) {
        failures.push(
            `the AWAITING marker matched ZERO baseline entries while the ceiling still holds ${ceilingTotal}. ` +
            'Either every site was converted — in which case delete this ratchet by hand, deliberately — ' +
            `or the marker text (${CONVERSION_DEBT.source}) no longer matches what the baseline says. ` +
            'Refusing to read an empty result as a finished burn-down.',
        );
    } else if (awaitingTotal > ceilingTotal) {
        failures.push(
            `the conversion backlog GREW: ${awaitingTotal} awaiting against a ceiling of ${ceilingTotal}. ` +
            'A new baseline entry may be exempt with a stated reason; it may not be AWAITING. ' +
            `Over their frozen count: ${over.map((f) => `${f} (${awaiting.get(f) ?? 0} > ${ceiling[f] ?? 0})`).join(', ')}.`,
        );
    } else if (awaitingTotal < ceilingTotal) {
        failures.push(
            `the awaiting ceiling has gone slack: ${awaitingTotal} awaiting against a ceiling of ${ceilingTotal}, ` +
            `so ${ceilingTotal - awaitingTotal} free slot(s) are being held open for new debt. ` +
            'Run `npm run lint:submit-guard -- --update` to tighten it. Below their frozen count: ' +
            `${under.map((f) => `${f} (${awaiting.get(f) ?? 0} < ${ceiling[f] ?? 0})`).join(', ')}.`,
        );
    }

    return { ok: failures.length === 0, awaitingTotal, ceilingTotal, over, under, failures };
}

/**
 * The verdict, as a pure function so it can be tested without a file tree.
 *
 * @param {{ hits: Map<string,string>, baseline: Record<string,string>, scannedCount: number, minFiles?: number }} input
 * @returns {{ ok: boolean, violations: string[], stale: string[], reasonless: string[], failures: string[] }}
 */
export function evaluate({
    hits,
    baseline,
    scannedCount,
    minFiles = MIN_FILES,
    busyConsumers = 0,
    busyViolations = [],
    rawSites = null,
}) {
    const failures = [];
    // A key that two different call sites share is a hole, not a tidy number:
    // the second site inherits the first's baseline entry and is never reported.
    if (rawSites !== null && rawSites !== hits.size) {
        failures.push(
            `${rawSites} call sites collapsed into ${hits.size} baseline keys. Two sites sharing ` +
            'one key means the second inherits the first\'s exemption and is never reported. ' +
            'Widen callSignature() until every site is distinct.'
        );
    }
    if (scannedCount < minFiles) {
        failures.push(
            `scanned only ${scannedCount} files under ${SCAN_ROOTS.join(', ')}; that is too few to be ` +
            'this application, so the gate is looking at the wrong tree. ' +
            'Refusing to report success on a scan that examined nothing.'
        );
    }
    if (hits.size === 0) {
        failures.push(
            'found ZERO fetcher.submit call sites. The baseline is non-empty by construction, so ' +
            'either the detector broke or the walk saw nothing. ' +
            'Refusing to report success on a scan that examined nothing.'
        );
    }
    // Rule B's own fail-closed floor. Zero consumers means the hook was renamed
    // or moved and the rule is scanning nothing — which reads exactly like a
    // clean tree.
    if (busyConsumers === 0) {
        failures.push(
            'the busy rule checked ZERO useGuardedSubmit consumer files. The hook was renamed, ' +
            'moved, or is imported under another name, so rule B is scanning nothing. ' +
            'Refusing to report success on a scan that examined nothing.'
        );
    }
    const { violations, stale } = diffBaseline(hits, new Set(Object.keys(baseline)));
    const reasonless = Object.keys(baseline)
        .filter((k) => !String(baseline[k] ?? '').trim())
        .sort();
    return {
        ok:
            failures.length === 0 &&
            violations.length === 0 &&
            reasonless.length === 0 &&
            busyViolations.length === 0,
        violations,
        stale,
        reasonless,
        failures,
    };
}
