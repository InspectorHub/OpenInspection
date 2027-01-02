/**
 * The skipped-e2e-surface census, shared by the two gates that enforce it:
 * check-e2e-spec-coverage.mjs (the specs it collects) and
 * check-architecture-ratchet.mjs (the shrink-only census). One counter and
 * one cap source, because the two used to disagree by construction: the
 * e2e gate stripped comments and compared against caps hardcoded in its
 * own source (47 / 2), while the ratchet counted raw text — comments
 * included — against the same numbers in its baseline. The caps therefore
 * described neither count, and raising one copy silently bypassed the
 * other. Now both count comment-stripped text with this function and both
 * read the caps from scripts/architecture-ratchet-baseline.json, so a cap
 * change is one reviewed baseline edit.
 */
import { stripComments } from './route-source.mjs';

/**
 * Count skip hits over source texts: every `test.skip`/`describe.skip`,
 * and the fully-skipped suites among them. Comments are stripped with the
 * scanner in route-source.mjs — a spec explaining its skip in prose is not
 * skipped surface, and a regex stripper would eat code after a `/*`
 * inside a string.
 */
export function countE2eSkips(texts) {
    let skipHits = 0;
    let describeSkips = 0;
    for (const text of texts) {
        const stripped = stripComments(text);
        skipHits += (stripped.match(/\b(test|describe)\.skip\b/g) ?? []).length;
        describeSkips += (stripped.match(/\bdescribe\.skip\b/g) ?? []).length;
    }
    return { skipHits, describeSkips };
}

/**
 * The caps, from the ratchet baseline object. Throws on a missing or
 * non-numeric entry: a cap this function cannot read must fail the gate,
 * never default to a number typed here.
 */
export function e2eSkipCaps(baseline) {
    const caps = { skipHits: baseline?.e2eSkipHits, describeSkips: baseline?.e2eDescribeSkip };
    for (const [key, value] of Object.entries(caps)) {
        if (!Number.isInteger(value) || value < 0) {
            throw new Error(`architecture-ratchet-baseline.json: e2e skip cap ${key} is ${String(value)}, not a non-negative integer`);
        }
    }
    return caps;
}
