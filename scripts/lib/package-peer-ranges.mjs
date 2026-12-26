/**
 * Sibling peer-range conformance for the published workspace packages.
 *
 * A package that declares a peer dependency on a sibling package must accept
 * the sibling version named in the checked-out `.release-please-manifest.json`.
 * On an ordinary PR that manifest holds the last released versions; on a
 * release PR it holds the versions about to be released, which is the run
 * that matters: it is the last moment a missed widening can be caught before
 * a package ships that `ERESOLVE`s against its own latest siblings.
 *
 * This is the only gate on that invariant. A consumer installing with
 * `legacy-peer-deps=true` never sees the conflict — npm silently installs
 * the out-of-range combination — so a green consumer install proves nothing
 * about these ranges.
 *
 * Optional peers are checked too. Optional means the consumer may omit the
 * sibling; it does not make an out-of-range sibling installable for the
 * consumers who do install both.
 *
 * Range support is deliberately the subset this repository writes, plus the
 * obvious neighbours: `||` alternatives of space-separated comparators, each
 * `^`, `~`, `>=`, `<=`, `>`, `<`, `=` or bare, with `x`/`*` wildcards in any
 * position. Caret follows npm semantics, including the 0.x rules
 * (`^0.6.0` := `>=0.6.0 <0.7.0`, `^0.0.3` := `>=0.0.3 <0.0.4`). Anything
 * outside that subset throws rather than reading as a pass: a range this
 * checker cannot parse is a range nobody verified. Prerelease versions and
 * comparators are rejected the same way — this repository releases no
 * prereleases, and silently dropping the suffix would accept combinations
 * npm rejects (`0.6.0` against exact `0.6.0-rc.1`, `0.6.0-rc.1` against
 * `^0.6.0`). Build metadata (`+...`) is ignored, as npm ignores it.
 */

/** Parse `1.2.3` (build metadata ignored, prerelease rejected) into [major, minor, patch]. */
export function parseVersion(version) {
    const m = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(String(version).trim());
    if (!m) throw new Error(`unparseable version "${version}"`);
    return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** -1 / 0 / 1 comparison of two [major, minor, patch] tuples. */
export function compareVersions(a, b) {
    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
    }
    return 0;
}

/**
 * One comparator (`^0.6.0`, `>=1.2`, `0.6.x`, `*`) as a [low, high) interval
 * plus an optional exact point. Returns a predicate over version tuples.
 */
function comparatorPredicate(token) {
    if (token === '*' || token === 'x' || token === 'X') return () => true;
    const m = /^(\^|~|>=|<=|>|<|=)?v?(0|[1-9]\d*|x|X|\*)(?:\.(0|[1-9]\d*|x|X|\*))?(?:\.(0|[1-9]\d*|x|X|\*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(token);
    if (!m) throw new Error(`unparseable range comparator "${token}"`);
    const [, op = '', rawMajor, rawMinor, rawPatch] = m;
    const wild = (v) => v === undefined || v === 'x' || v === 'X' || v === '*';
    // npm: `<*` and `>*` match no version; every other wildcard-major
    // comparator (`*`, `>=*`, `<=*`, `=*`, `^*`, `~*`) matches all.
    if (wild(rawMajor)) return op === '<' || op === '>' ? () => false : () => true;
    const major = Number(rawMajor);
    const minor = wild(rawMinor) ? null : Number(rawMinor);
    const patch = wild(rawPatch) ? null : Number(rawPatch);
    const low = [major, minor ?? 0, patch ?? 0];

    switch (op) {
        case '^': {
            // npm caret: the leftmost non-zero component is the one that may
            // not change; wildcards widen to the first specified component.
            let high;
            if (minor === null) high = [major + 1, 0, 0];
            else if (major > 0) high = [major + 1, 0, 0];
            else if (minor > 0 || patch === null) high = [0, minor + 1, 0];
            else high = [0, 0, patch + 1];
            return (v) => compareVersions(v, low) >= 0 && compareVersions(v, high) < 0;
        }
        case '~': {
            const high = minor === null ? [major + 1, 0, 0] : [major, minor + 1, 0];
            return (v) => compareVersions(v, low) >= 0 && compareVersions(v, high) < 0;
        }
        case '>=':
            return (v) => compareVersions(v, low) >= 0;
        case '>': {
            // `>1.2` means >=1.3.0 in npm; `>1.2.3` is the plain comparison.
            if (patch !== null) return (v) => compareVersions(v, low) > 0;
            const floor = minor === null ? [major + 1, 0, 0] : [major, minor + 1, 0];
            return (v) => compareVersions(v, floor) >= 0;
        }
        case '<=': {
            if (patch !== null) return (v) => compareVersions(v, low) <= 0;
            const ceil = minor === null ? [major + 1, 0, 0] : [major, minor + 1, 0];
            return (v) => compareVersions(v, ceil) < 0;
        }
        case '<':
            return (v) => compareVersions(v, low) < 0;
        case '=':
        case '': {
            if (minor === null) return (v) => v[0] === major;
            if (patch === null) return (v) => v[0] === major && v[1] === minor;
            return (v) => compareVersions(v, low) === 0;
        }
        default:
            throw new Error(`unparseable range comparator "${token}"`);
    }
}

/** Whether `version` satisfies an npm-style `range` (`||` alternatives of ANDed comparators). */
export function satisfiesRange(version, range) {
    const v = parseVersion(version);
    const alternatives = String(range).split('||').map((s) => s.trim());
    if (alternatives.some((s) => s === '')) throw new Error(`unparseable range "${range}"`);
    // Parse every comparator in every alternative before evaluating any of
    // them: short-circuit evaluation would never parse an invalid comparator
    // sitting behind a matching alternative or a non-matching comparator,
    // and an unparsed comparator is an unverified one.
    const parsed = alternatives.map((alt) => alt.split(/\s+/).map(comparatorPredicate));
    return parsed.some((predicates) => predicates.every((predicate) => predicate(v)));
}

const isPlainObject = (v) => {
    if (v === null || typeof v !== 'object') return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
};

/**
 * Pure. Validates the release manifest against the published package table and
 * reports every sibling peer edge that excludes its sibling's manifest version.
 *
 * `packages` is the release-packages table shape ({slug: {name, dir,
 * manifestKey}}), `packageJsonBySlug` the parsed package.json per slug, and
 * `manifest` the parsed .release-please-manifest.json. Returns
 * { checked, findings } where checked counts the sibling peer edges examined
 * (zero is valid once no package peers on a sibling) and each finding is
 * { slug, peer, range, manifestVersion, optional }. Fail-closed comes from the
 * structural checks below: non-empty package table, exact manifest key set,
 * parseable version per package, and a well-formed package.json (including
 * `peerDependencies` / `peerDependenciesMeta` shape) per package.
 */
export function peerRangeFindings(packages, packageJsonBySlug, manifest) {
    const entries = Object.values(packages);
    if (entries.length === 0) throw new Error('package table is empty');
    const byName = new Map(entries.map((p) => [p.name, p]));
    const expectedKeys = new Set(entries.map((p) => p.manifestKey));
    const actualKeys = new Set(Object.keys(manifest).filter((k) => k.startsWith('packages/')));
    if (expectedKeys.size !== actualKeys.size || [...expectedKeys].some((k) => !actualKeys.has(k))) {
        throw new Error('manifest package keys do not match the published package table');
    }
    for (const pkg of entries) {
        const version = manifest[pkg.manifestKey];
        if (typeof version !== 'string') {
            throw new Error(`manifest has no version for ${pkg.manifestKey}`);
        }
        parseVersion(version);
    }
    const findings = [];
    let checked = 0;
    for (const pkg of Object.values(packages)) {
        const json = packageJsonBySlug[pkg.slug];
        if (!json) throw new Error(`no package.json supplied for ${pkg.slug}`);
        if (!isPlainObject(json)) throw new Error(`${pkg.slug} package.json must be an object`);
        if (json.peerDependencies !== undefined) {
            if (!isPlainObject(json.peerDependencies)) {
                throw new Error(`${pkg.slug} peerDependencies must be an object`);
            }
            for (const [peer, range] of Object.entries(json.peerDependencies)) {
                if (typeof range !== 'string') {
                    throw new Error(`${pkg.slug} peerDependencies.${peer} must be a string`);
                }
            }
        }
        if (json.peerDependenciesMeta !== undefined) {
            if (!isPlainObject(json.peerDependenciesMeta)) {
                throw new Error(`${pkg.slug} peerDependenciesMeta must be an object`);
            }
            for (const [peer, meta] of Object.entries(json.peerDependenciesMeta)) {
                if (!isPlainObject(meta)) {
                    throw new Error(`${pkg.slug} peerDependenciesMeta.${peer} must be an object`);
                }
                if (meta.optional !== undefined && typeof meta.optional !== 'boolean') {
                    throw new Error(`${pkg.slug} peerDependenciesMeta.${peer}.optional must be a boolean`);
                }
            }
        }
        for (const [peer, range] of Object.entries(json.peerDependencies ?? {})) {
            const sibling = byName.get(peer);
            if (!sibling) continue;
            checked += 1;
            const manifestVersion = manifest[sibling.manifestKey];
            if (typeof manifestVersion !== 'string') {
                throw new Error(`manifest has no version for ${sibling.manifestKey} (${peer})`);
            }
            if (!satisfiesRange(manifestVersion, range)) {
                findings.push({
                    slug: pkg.slug,
                    peer,
                    range,
                    manifestVersion,
                    optional: json.peerDependenciesMeta?.[peer]?.optional === true,
                });
            }
        }
    }
    return { checked, findings };
}
