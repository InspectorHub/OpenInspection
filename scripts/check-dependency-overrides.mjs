#!/usr/bin/env node
/**
 * Dependency-override registry guard.
 *
 * Every leaf of `overrides` in package.json must be registered in
 * scripts/override-registry.json with the exact spec, a reason, an owner and
 * a review date — and the registry's recorded deviation class must match what
 * this gate computes from the lockfile:
 *
 *   root-pin                 `$name` — pinned to the root declaration
 *   dormant                  no installed copy; the override only guards a
 *                            future transitive arrival
 *   crosses-declared-range   some holder declares a range the installed copy
 *                            does not satisfy (the override is forcing it)
 *   within-declared-ranges   every holder's declared range admits the copy
 *
 * ## Why
 *
 * An override is a deliberate deviation from what some package declared it
 * works with. Unregistered, nobody can tell which ones cross a holder's
 * range (and therefore need consumer testing and an exit condition) from
 * which ones merely floor a version inside every declared range. The
 * registry is that record; this gate keeps it from drifting away from
 * package.json or from the lockfile it describes. docs/develop/
 * dependency-policy.md carries the handling rules the reasons refer to.
 *
 * Specs must also be BOUNDED: a caret/tilde/exact version or a `$` root pin.
 * An open range (`>=x`) re-resolves across majors on the next plain
 * `npm install` — the lockfile pins `npm ci`, but the first contributor to
 * run install inherits a major nobody tested. URLs, git/file specs, `*` and
 * dist-tags are rejected for the same reason: an override must name a
 * version line a reviewer can see.
 *
 * The semver subset below is deliberate: it covers the range grammar this
 * lockfile actually contains (caret, tilde, exact, comparators, `||`,
 * partial versions, hyphen ranges) and fails closed — an unparseable holder
 * range is a finding, never a silent "within range".
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { isRealDate } from './lib/baseline-review.mjs';
import { packageNameOf } from './check-lockfile-registry.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEVIATIONS = ['root-pin', 'dormant', 'crosses-declared-range', 'within-declared-ranges'];

// ── Minimal semver ──────────────────────────────────────────────────────────

const NUM = '(?:0|[1-9]\\d*)';
const PRE_ID = '(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)';

export function parseVersion(value) {
    if (typeof value !== 'string') return null;
    // Strict semver: no leading-zero core or numeric prerelease components,
    // no empty dot-separated prerelease/build identifiers. A malformed
    // version must fail closed, not parse as a nearby valid one.
    const m = new RegExp(`^v?(${NUM})\\.(${NUM})\\.(${NUM})(?:-(${PRE_ID}(?:\\.${PRE_ID})*))?(?:\\+[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*)?$`).exec(value.trim());
    if (!m) return null;
    return { core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : [] };
}

function compareVersions(a, b) {
    for (let i = 0; i < 3; i += 1) if (a.core[i] !== b.core[i]) return a.core[i] < b.core[i] ? -1 : 1;
    if (a.pre.length === 0 && b.pre.length === 0) return 0;
    if (a.pre.length === 0) return 1; // release > prerelease
    if (b.pre.length === 0) return -1;
    for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i += 1) {
        if (a.pre[i] === undefined) return -1;
        if (b.pre[i] === undefined) return 1;
        const an = /^\d+$/.test(a.pre[i]) ? Number(a.pre[i]) : null;
        const bn = /^\d+$/.test(b.pre[i]) ? Number(b.pre[i]) : null;
        if (an !== null && bn !== null) { if (an !== bn) return an < bn ? -1 : 1; } else if (an !== null) return -1;
        else if (bn !== null) return 1;
        else if (a.pre[i] !== b.pre[i]) return a.pre[i] < b.pre[i] ? -1 : 1;
    }
    return 0;
}

const ver = (core, pre = []) => ({ core, pre });

/** One comparator token -> list of [op, version] bounds, or null if unknown. */
function comparatorBounds(token) {
    const m = new RegExp(`^(\\^|~|>=|<=|>|<|=)?v?(${NUM}|[xX*])(?:\\.(${NUM}|[xX*]))?(?:\\.(${NUM}|[xX*]))?(?:-(${PRE_ID}(?:\\.${PRE_ID})*))?$`).exec(token);
    if (!m) return null;
    const [, op = '', rawMajor, rawMinor, rawPatch, pre] = m;
    const wild = (s) => s === undefined || s === 'x' || s === 'X' || s === '*';
    if (wild(rawMajor)) {
        // npm semantics for a wildcard major: >=, <=, ^, ~ and = admit
        // everything; > and < admit nothing (<0.0.0-0).
        return op === '>' || op === '<' ? [['<', ver([0, 0, 0], ['0'])]] : [];
    }
    const major = Number(rawMajor);
    const minor = wild(rawMinor) ? null : Number(rawMinor);
    const patch = wild(rawPatch) ? null : Number(rawPatch);
    const floor = ver([major, minor ?? 0, patch ?? 0], pre ? pre.split('.') : []);
    switch (op) {
        case '': case '=':
            if (minor === null) return [['>=', floor], ['<', ver([major + 1, 0, 0])]];
            if (patch === null) return [['>=', floor], ['<', ver([major, minor + 1, 0])]];
            return [['=', floor]];
        case '^': {
            const ceiling = major > 0 || minor === null
                ? ver([major + 1, 0, 0])
                : minor > 0 || patch === null ? ver([0, minor + 1, 0]) : ver([0, 0, patch + 1]);
            return [['>=', floor], ['<', ceiling]];
        }
        case '~':
            return [['>=', floor], ['<', minor === null ? ver([major + 1, 0, 0]) : ver([major, minor + 1, 0])]];
        case '>=': return [['>=', floor]];
        case '<': return [['<', floor]];
        case '>':
            if (minor === null) return [['>=', ver([major + 1, 0, 0])]];
            if (patch === null) return [['>=', ver([major, minor + 1, 0])]];
            return [['>', floor]];
        case '<=':
            if (minor === null) return [['<', ver([major + 1, 0, 0])]];
            if (patch === null) return [['<', ver([major, minor + 1, 0])]];
            return [['<=', floor]];
        default: return null;
    }
}

/**
 * Does `version` satisfy `range`? true / false, or null when the range uses
 * grammar outside the supported subset (callers must fail closed on null).
 */
export function satisfiesRange(version, range) {
    const parsed = parseVersion(version);
    if (!parsed || typeof range !== 'string' || range.trim() === '') return null;
    for (const alternative of range.split('||')) {
        const text = alternative.trim();
        if (text === '') return null;
        const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(text);
        const tokens = hyphen ? [`>=${hyphen[1]}`, `<=${hyphen[2]}`] : text.split(/\s+/);
        let ok = true;
        const preTuples = [];
        for (const token of tokens) {
            const bounds = comparatorBounds(token);
            if (bounds === null) return null;
            for (const [, bound] of bounds) {
                if (bound.pre.length > 0) preTuples.push(bound.core.join('.'));
            }
            for (const [op, bound] of bounds) {
                const cmp = compareVersions(parsed, bound);
                const pass = op === '>=' ? cmp >= 0 : op === '<=' ? cmp <= 0
                    : op === '>' ? cmp > 0 : op === '<' ? cmp < 0 : cmp === 0;
                if (!pass) ok = false;
            }
        }
        // npm's prerelease rule: a prerelease version satisfies a comparator
        // set only when some comparator in the set carries a prerelease with
        // the same [major, minor, patch] tuple. Without it, 2.0.0-beta
        // would read as inside ^1.0.0 by ordering alone.
        if (ok && parsed.pre.length > 0 && !preTuples.includes(parsed.core.join('.'))) ok = false;
        if (ok) return true;
    }
    return false;
}

/** A bounded override spec: `$root-pin`, or caret/tilde/exact full version. */
export function isBoundedSpec(spec) {
    if (typeof spec !== 'string') return false;
    if (/^\$[A-Za-z0-9@/_.-]+$/.test(spec)) return true;
    const m = /^[\^~]?(.+)$/.exec(spec);
    return m !== null && parseVersion(m[1]) !== null && !spec.includes('||');
}

// ── Override flattening ─────────────────────────────────────────────────────

/** `foo@^1` / `@scope/foo@^1` -> { name, selector }; plain name -> selector null. */
function splitSelector(key) {
    const at = key.lastIndexOf('@');
    if (at <= 0) return { name: key, selector: null };
    return { name: key.slice(0, at), selector: key.slice(at + 1) };
}

/**
 * Flatten nested overrides into leaves:
 * { path, parent: {name, selector} | null, target, spec }.
 * A `.` key overrides the parent package itself.
 */
export function flattenOverrides(overrides, prefix = [], parent = null, out = []) {
    for (const [key, value] of Object.entries(overrides ?? {})) {
        if (typeof value === 'string') {
            const target = key === '.' && parent ? parent.name : splitSelector(key).name;
            out.push({ path: [...prefix, key].join('>'), parent, target, spec: value });
        } else if (value && typeof value === 'object') {
            flattenOverrides(value, [...prefix, key], splitSelector(key), out);
        } else {
            out.push({ path: [...prefix, key].join('>'), parent, target: splitSelector(key).name, spec: value });
        }
    }
    return out;
}

// ── Audit ───────────────────────────────────────────────────────────────────

const DEP_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies'];

export function auditOverrides(pkg, lock, registry, { today = new Date() } = {}) {
    const problems = [];
    const packages = (lock && typeof lock === 'object' && lock.packages) || {};
    const leaves = flattenOverrides(pkg?.overrides ?? {});
    const registered = (registry && typeof registry === 'object' && registry.overrides) || {};
    const todayIso = today.toISOString().slice(0, 10);
    const computed = new Map();

    const leafPaths = new Set(leaves.map((l) => l.path));
    for (const path of Object.keys(registered)) {
        if (!leafPaths.has(path)) problems.push(`${path}: registered but no such override in package.json — delete the stale registry entry`);
    }

    // The copy a holder actually resolves: nearest node_modules/<target>
    // walking up from the holder's own path to the root.
    const resolvedCopy = (holderPath, target) => {
        let dir = holderPath;
        for (;;) {
            const candidate = dir === '' ? `node_modules/${target}` : `${dir}/node_modules/${target}`;
            if (packages[candidate] && packages[candidate].link !== true) return { path: candidate, version: packages[candidate].version };
            if (dir === '') return null;
            const at = dir.lastIndexOf('/node_modules/');
            dir = at === -1 ? '' : dir.slice(0, at);
        }
    };

    for (const leaf of leaves) {
        const entry = registered[leaf.path];
        if (!entry) {
            problems.push(`${leaf.path}: override is not registered in scripts/override-registry.json`);
        } else {
            if (entry.spec !== leaf.spec) problems.push(`${leaf.path}: registry spec "${entry.spec}" != package.json spec "${leaf.spec}"`);
            if (typeof entry.reason !== 'string' || entry.reason.trim().length < 20) {
                problems.push(`${leaf.path}: registry entry needs a reason (why this override exists, and its exit condition)`);
            } else if (!/\b(remove|delete)\b/i.test(entry.reason)) {
                problems.push(`${leaf.path}: registry reason states no exit condition — say when the override is removed or deleted`);
            }
            if (typeof entry.owner !== 'string' || entry.owner.trim().length < 3) {
                problems.push(`${leaf.path}: registry entry has no owner`);
            }
            if (typeof entry.reviewBy !== 'string' || !isRealDate(entry.reviewBy)) {
                problems.push(`${leaf.path}: registry entry has no reviewBy date (YYYY-MM-DD)`);
            } else if (entry.reviewBy < todayIso) {
                problems.push(`${leaf.path}: review date ${entry.reviewBy} has passed — re-decide the override or re-date it with a fresh reason`);
            }
            if (!DEVIATIONS.includes(entry.deviation)) {
                problems.push(`${leaf.path}: registry deviation must be one of ${DEVIATIONS.join(', ')}`);
            }
        }
        if (!isBoundedSpec(leaf.spec)) {
            problems.push(`${leaf.path}: spec "${String(leaf.spec)}" is not bounded — use a caret/tilde/exact version or a $ root pin, never an open range, tag or URL`);
            continue;
        }

        // Holders: packages declaring the target. A scoped override only
        // governs copies resolved by holders of the parent name (matching
        // the parent version selector when one is written).
        const holders = [];
        for (const [holderPath, holder] of Object.entries(packages)) {
            if (!holder || typeof holder !== 'object') continue;
            if (leaf.parent) {
                if (packageNameOf(holderPath) !== leaf.parent.name) continue;
                if (leaf.parent.selector && satisfiesRange(holder.version, leaf.parent.selector) !== true) continue;
            }
            for (const field of DEP_FIELDS) {
                const range = holder[field]?.[leaf.target];
                if (typeof range === 'string') holders.push({ holderPath, field, range });
            }
        }

        const relevant = new Map(); // copy path -> version
        let crosses = false;
        for (const holder of holders) {
            const copy = resolvedCopy(holder.holderPath, leaf.target);
            if (!copy) {
                if (holder.field === 'dependencies') {
                    problems.push(`${leaf.path}: ${holder.holderPath || '(root)'} declares ${leaf.target} "${holder.range}" but the lockfile has no copy for it`);
                }
                continue;
            }
            relevant.set(copy.path, copy.version);
            const satisfied = satisfiesRange(copy.version, holder.range);
            if (satisfied === null) {
                problems.push(`${leaf.path}: cannot parse holder range "${holder.range}" (${holder.holderPath || '(root)'}, ${holder.field}) — refusing to classify it as within range`);
            } else if (!satisfied) {
                crosses = true;
            }
        }
        if (!leaf.parent) {
            // A global override governs every installed copy, including ones
            // no holder in the lockfile declares (bundled/optional arrivals).
            for (const [path, entryPkg] of Object.entries(packages)) {
                if (packageNameOf(path) === leaf.target && entryPkg?.link !== true && entryPkg?.inBundle !== true) {
                    relevant.set(path, entryPkg.version);
                }
            }
        }

        const isRootPin = typeof leaf.spec === 'string' && leaf.spec.startsWith('$');
        const deviation = isRootPin ? 'root-pin'
            : relevant.size === 0 ? 'dormant'
                : crosses ? 'crosses-declared-range' : 'within-declared-ranges';
        computed.set(leaf.path, deviation);
        if (entry && DEVIATIONS.includes(entry.deviation) && entry.deviation !== deviation) {
            problems.push(`${leaf.path}: registry deviation "${entry.deviation}" != computed "${deviation}" — the lockfile moved; update the registry entry and its reason`);
        }

        // The override must actually be in effect on the copies it governs.
        if (isRootPin) {
            const rootName = leaf.spec.slice(1);
            const rootSpec = pkg.dependencies?.[rootName] ?? pkg.devDependencies?.[rootName] ?? pkg.optionalDependencies?.[rootName];
            if (typeof rootSpec !== 'string') {
                problems.push(`${leaf.path}: $ pin names ${rootName}, which the root package does not declare`);
            } else {
                for (const [path, version] of relevant) {
                    if (satisfiesRange(version, rootSpec) !== true) {
                        problems.push(`${leaf.path}: installed ${path}@${version} does not match the root declaration "${rootSpec}"`);
                    }
                }
            }
        } else {
            for (const [path, version] of relevant) {
                if (satisfiesRange(version, leaf.spec) !== true) {
                    problems.push(`${leaf.path}: installed ${path}@${version} does not satisfy the override spec "${leaf.spec}" — the lockfile is stale or the override is not applying`);
                }
            }
        }
    }

    return { problems, computed, leaves };
}

function readJson(path, label) {
    if (!existsSync(path)) {
        console.error(`[overrides] ${label} not found — refusing to report a pass.`);
        process.exit(1);
    }
    try {
        return JSON.parse(readFileSync(path, 'utf8'));
    } catch (e) {
        console.error(`[overrides] could not parse ${label}: ${e.message}`);
        process.exit(1);
    }
}

function main() {
    const pkg = readJson(join(ROOT, 'package.json'), 'package.json');
    const lock = readJson(join(ROOT, 'package-lock.json'), 'package-lock.json');
    const registry = readJson(join(ROOT, 'scripts/override-registry.json'), 'scripts/override-registry.json');
    const { problems, computed, leaves } = auditOverrides(pkg, lock, registry);

    const byDeviation = {};
    for (const d of computed.values()) byDeviation[d] = (byDeviation[d] ?? 0) + 1;
    console.log('[overrides]');
    console.log(`  override leaves        : ${leaves.length}`);
    for (const d of DEVIATIONS) console.log(`  ${d.padEnd(24)} : ${byDeviation[d] ?? 0}`);
    console.log(`  findings               : ${problems.length}`);

    if (problems.length === 0) {
        console.log('  OK — every override is bounded, registered, and classified as the lockfile computes it.');
        return;
    }
    for (const p of problems) console.error(`      ${p}`);
    process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
