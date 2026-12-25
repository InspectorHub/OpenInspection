/**
 * Upgrading a starter template a workspace already has — but only a copy
 * nobody has touched.
 *
 * The bundled-content sweep inserts what is missing and stamps the workspace
 * current. That leaves one gap: a starter template seeded by an older release
 * keeps its old schema forever, because the name already exists and the stamp
 * says the workspace is up to date. When the seed itself gains something the
 * copy needs (the embedded rating system that matches its own rating words),
 * an untouched copy should gain it too.
 *
 * "Untouched" is proven, not guessed: the stored schema must be exactly the
 * current seed schema with the newly embedded rating system removed — that
 * is byte-for-byte the schema the previous release seeded, compared
 * canonically so key order does not matter. Anything else — an edited item, a
 * renamed section, a schema an older seed wrote that differs in any other
 * way, a rating system the workspace chose for the template — is not
 * provably pristine and is left exactly as it is. The cost of a false
 * negative is the status quo (the template keeps asking for its rating
 * standard to be confirmed); the cost of a false positive would be silently
 * overwriting a customer's template, so the comparison errs strict.
 */

/** Key-order-independent JSON, so a stored schema compares by content. */
function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value !== null && typeof value === 'object') {
        const entries = Object.entries(value as Record<string, unknown>)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
    }
    return JSON.stringify(value) ?? 'undefined';
}

/**
 * Whether `storedSchema` is a pristine copy of the previous seed: identical
 * to `seedSchema` except that it lacks the embedded `ratingSystem` the seed
 * now carries. A copy that already has the rating system is current, not
 * pristine-old, and returns false — which is what makes the sweep idempotent.
 */
export function isPristinePreRatingSystemCopy(storedSchema: unknown, seedSchema: unknown): boolean {
    if (storedSchema === null || typeof storedSchema !== 'object' || Array.isArray(storedSchema)) return false;
    if (seedSchema === null || typeof seedSchema !== 'object' || Array.isArray(seedSchema)) return false;
    const seed = seedSchema as Record<string, unknown>;
    if (!('ratingSystem' in seed)) return false;
    if ('ratingSystem' in (storedSchema as Record<string, unknown>)) return false;
    const previousSeed = { ...seed };
    delete previousSeed.ratingSystem;
    return canonical(storedSchema) === canonical(previousSeed);
}
