/**
 * Review metadata for census baselines.
 *
 * A baseline entry without an owner and a review date silently becomes
 * permanent: the census keeps printing the same count and nobody is ever
 * asked again. Deferred entries therefore carry `owner` and `reviewBy`
 * (YYYY-MM-DD); past that date the gate fails until somebody re-decides —
 * wire it, delete it, or consciously re-date it with a fresh reason.
 */
export function baselineReviewProblems(baseline, { deferredKind = 'deferred', today = new Date() } = {}) {
    const problems = [];
    const todayIso = today.toISOString().slice(0, 10);
    for (const [key, entry] of Object.entries(baseline)) {
        if (!entry || typeof entry !== 'object' || entry.kind !== deferredKind) continue;
        if (typeof entry.owner !== 'string' || entry.owner.trim().length < 3) {
            problems.push(`${key}: deferred entry has no owner — name who owes the wiring/deletion decision`);
        }
        if (typeof entry.reviewBy !== 'string' || !isRealDate(entry.reviewBy)) {
            problems.push(`${key}: deferred entry has no reviewBy date (YYYY-MM-DD)`);
        } else if (entry.reviewBy < todayIso) {
            problems.push(`${key}: deferred entry review date ${entry.reviewBy} has passed — wire it, delete it, or re-date it with a fresh reason`);
        }
    }
    return problems;
}

/** YYYY-MM-DD and a real calendar date (2027-02-31 is not a review date). */
export function isRealDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function oldestReviewBy(baseline) {
    const dates = Object.values(baseline)
        .filter((e) => e && typeof e === 'object' && typeof e.reviewBy === 'string')
        .map((e) => e.reviewBy)
        .sort();
    return dates[0] ?? null;
}
