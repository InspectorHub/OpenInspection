#!/usr/bin/env node
/**
 * Lockfile registry + integrity guard.
 *
 * Fails (exit 1) when `package-lock.json` records a registry entry that is not
 * provably fetched from the public npm registry with an integrity hash:
 *
 *   - `resolved` missing, or not an https URL on registry.npmjs.org — a
 *     mirror host, an http URL, a git/file/link spec, or no URL at all;
 *   - `integrity` missing or not a well-formed SRI hash of the right length;
 *   - `version` missing on a registry entry.
 *
 * ## Why this is a gate and not a note
 *
 * Whichever registry you install from is the one npm writes into every
 * `resolved` field, and it does so silently. A contributor behind a regional
 * mirror produces a correct, working lockfile whose URLs point at that mirror,
 * and nothing in the normal loop complains -- the install succeeded, the tests
 * pass, the diff looks like noise in a file nobody reads line by line.
 *
 * This is a PUBLIC repository. Its lockfile is what every contributor and the
 * CI runner install from, so a mirror host committed here sends them all to an
 * origin they did not choose and may not be able to reach. Measured 2026-09-09:
 * 843 of 1024 entries had drifted onto one, accumulated over an unknown number
 * of ordinary commits, and the only reason it surfaced at all was someone
 * reading the file for an unrelated reason.
 *
 * The blind spot this gate used to have: an entry with no `resolved`, or one
 * whose `resolved` was not http(s), was counted as "not a finding" and never
 * examined, and `integrity` was not checked at all. A git/file dependency or
 * a stripped hash therefore passed a gate whose whole subject is provenance.
 * The only entries exempt now are the ones with a proof instead of a URL:
 *
 *   - the root project (`""`) and workspace packages (`packages/*` entries,
 *     plus their `node_modules/<name>` links with `link: true` pointing at a
 *     workspace entry that exists in the lockfile);
 *   - bundled dependencies (`inBundle: true`): npm ships those inside the
 *     parent package's tarball, so they have no `resolved`/`integrity` of
 *     their own to record. The exemption is not the flag alone — the parent
 *     entry must exist, must list the name in `bundleDependencies`, and must
 *     itself carry an official-host `resolved` plus a valid `integrity`, so
 *     the parent hash is the provenance for the bundled contents. (The six
 *     `@tailwindcss/oxide-wasm32-wasi` bundled entries are this case; adding
 *     invented `resolved`/`integrity` lines for them would be wrong, because
 *     npm does not fetch them separately and the next install would strip
 *     the lines again.)
 *
 * ## What it does NOT do
 *
 * It does not tell you which registry to install FROM. Installing through a
 * mirror is faster on many networks and is nobody's business but yours; the
 * tarballs are byte-identical, which is why the fix below is a safe textual
 * substitution rather than a re-resolve. The invariant is only about what gets
 * COMMITTED.
 *
 * Do not "fix" a failure by deleting the lockfile and reinstalling. On Windows
 * that re-resolves optional dependencies for the host platform only and drops
 * the linux binaries the ubuntu CI runner needs -- swapping a cosmetic problem
 * for a broken build.
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The one host a published lockfile may name. */
export const OFFICIAL_HOST = 'registry.npmjs.org';

/** SRI algorithms npm writes, with the digest length each must decode to. */
const SRI_LENGTHS = { sha1: 20, sha256: 32, sha384: 48, sha512: 64 };

/** A well-formed SRI hash: known algorithm, base64 digest of exact length. */
export function isValidIntegrity(value) {
    if (typeof value !== 'string') return false;
    const match = /^(sha1|sha256|sha384|sha512)-([A-Za-z0-9+/]+={0,2})$/.exec(value);
    if (!match) return false;
    return Buffer.from(match[2], 'base64').length === SRI_LENGTHS[match[1]];
}

/** Package name from a lockfile path (`node_modules/@scope/name` -> `@scope/name`). */
export function packageNameOf(path) {
    const marker = 'node_modules/';
    const at = path.lastIndexOf(marker);
    return at === -1 ? null : path.slice(at + marker.length);
}

/** Parent package path, or null at the top level (`a/node_modules/b` -> `a`). */
function parentPathOf(path) {
    const marker = '/node_modules/';
    const at = path.lastIndexOf(marker);
    return at === -1 ? null : path.slice(0, at);
}

/**
 * Audit a parsed lockfile. Returns counts plus one finding per violation, so
 * a caller (or a spec) can assert on the exact set rather than an exit code.
 */
export function auditLockfile(lock) {
    const packages = (lock && typeof lock === 'object' && lock.packages) || {};
    const findings = [];
    const counts = { registry: 0, workspace: 0, bundled: 0, total: 0 };

    const isWorkspaceEntry = (path) => path.startsWith('packages/') && !path.includes('node_modules');

    // A registry entry proves itself with an official https URL + SRI hash.
    // Returns the list of problems (empty when proven), shared by the entry
    // itself and by a bundled entry checking its parent.
    const registryProblems = (pkg) => {
        const problems = [];
        if (typeof pkg.version !== 'string' || pkg.version.length === 0) {
            problems.push('no version recorded');
        }
        const url = pkg.resolved;
        if (typeof url !== 'string' || url.length === 0) {
            problems.push('no resolved URL — npm would fetch it from whatever registry is configured, unverified');
        } else {
            let parsed = null;
            try { parsed = new URL(url); } catch { /* reported below */ }
            if (!parsed) {
                problems.push('resolved is not a URL');
            } else if (parsed.protocol !== 'https:') {
                problems.push(`resolved is not https (${parsed.protocol}//${parsed.host})`);
            } else if (parsed.username || parsed.password) {
                // Never echo the URL here: it carries the credential.
                problems.push('resolved contains embedded credentials — a public lockfile must not carry or send them');
            } else if (parsed.search || parsed.hash) {
                problems.push('resolved carries a query or fragment — a tarball URL has neither');
            } else if (parsed.host !== OFFICIAL_HOST) {
                problems.push(`resolved names ${parsed.host}, not ${OFFICIAL_HOST}`);
            }
        }
        if (!isValidIntegrity(pkg.integrity)) {
            problems.push(pkg.integrity === undefined
                ? 'no integrity hash — the tarball is not verified against the lockfile'
                : `integrity is not a well-formed SRI hash (${String(pkg.integrity).slice(0, 40)})`);
        }
        return problems;
    };

    for (const [path, pkg] of Object.entries(packages)) {
        counts.total += 1;
        if (!pkg || typeof pkg !== 'object') {
            findings.push({ path, problem: 'entry is not an object' });
            continue;
        }
        if (path === '') continue; // the root project itself
        if (isWorkspaceEntry(path)) {
            counts.workspace += 1;
            if (pkg.resolved !== undefined || pkg.integrity !== undefined) {
                findings.push({ path, problem: 'workspace entry carries resolved/integrity — it is not fetched from a registry' });
            }
            continue;
        }
        if (pkg.link === true) {
            // A workspace link is exempt only when it points at a workspace
            // entry the lockfile itself contains; any other link target is an
            // unprovenanced local path wearing a link flag.
            const target = typeof pkg.resolved === 'string' ? packages[pkg.resolved] : null;
            if (typeof pkg.resolved === 'string' && isWorkspaceEntry(pkg.resolved) && target
                && target.name === packageNameOf(path)) {
                counts.workspace += 1;
            } else if (target && isWorkspaceEntry(pkg.resolved)) {
                findings.push({ path, problem: `link entry resolves to ${pkg.resolved}, whose package name is ${String(target.name)}, not ${packageNameOf(path)}` });
            } else {
                findings.push({ path, problem: `link entry points at ${String(pkg.resolved)}, not a workspace entry in this lockfile` });
            }
            continue;
        }
        if (pkg.inBundle === true && pkg.resolved === undefined && pkg.integrity === undefined) {
            const parentPath = parentPathOf(path);
            const parent = parentPath === null ? null : packages[parentPath];
            const name = packageNameOf(path);
            if (!parent) {
                findings.push({ path, problem: 'inBundle entry has no parent package entry to carry its provenance' });
            } else if (!Array.isArray(parent.bundleDependencies) || !parent.bundleDependencies.includes(name)) {
                findings.push({ path, problem: `inBundle entry is not listed in ${parentPath} bundleDependencies` });
            } else {
                // Bundles nest: a bundled package may itself bundle its
                // dependencies, each level recorded inBundle with no URL of
                // its own. Walk to the first non-bundled ancestor, requiring
                // every level to list the next in bundleDependencies; that
                // ancestor's hash is the provenance for the whole subtree.
                let proofPath = parentPath;
                let proof = parent;
                while (proof.inBundle === true && proof.resolved === undefined && proof.integrity === undefined) {
                    const ancestorPath = parentPathOf(proofPath);
                    const ancestor = ancestorPath === null ? null : packages[ancestorPath];
                    if (!ancestor || !Array.isArray(ancestor.bundleDependencies)
                        || !ancestor.bundleDependencies.includes(packageNameOf(proofPath))) {
                        proof = null;
                        break;
                    }
                    proofPath = ancestorPath;
                    proof = ancestor;
                }
                const parentProblems = proof ? registryProblems(proof) : ['no registry-provenanced ancestor'];
                if (parentProblems.length > 0) {
                    findings.push({ path, problem: `bundled under ${proofPath}, which is itself unproven: ${parentProblems.join('; ')}` });
                } else {
                    counts.bundled += 1;
                }
            }
            continue;
        }
        counts.registry += 1;
        for (const problem of registryProblems(pkg)) findings.push({ path, problem });
    }

    // Anti-blindness: a lockfile with no registry entries examined is a shape
    // this gate does not understand, not a clean bill of health.
    if (counts.registry === 0) {
        findings.push({ path: '(lockfile)', problem: 'no registry entries examined — the lockfile shape is not what this gate knows how to read' });
    }
    return { counts, findings };
}

function main() {
    const lockPath = join(ROOT, 'package-lock.json');
    if (!existsSync(lockPath)) {
        console.error('[lockfile-registry] package-lock.json not found — refusing to report a pass.');
        process.exit(1);
    }

    let lock;
    try {
        lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    } catch (e) {
        console.error(`[lockfile-registry] could not parse package-lock.json: ${e.message}`);
        process.exit(1);
    }

    const { counts, findings } = auditLockfile(lock);

    console.log('[lockfile-registry]');
    console.log(`  entries examined       : ${counts.total}`);
    console.log(`  registry (https ${OFFICIAL_HOST} + integrity) : ${counts.registry}`);
    console.log(`  workspace links        : ${counts.workspace}`);
    console.log(`  bundled (parent hash)  : ${counts.bundled}`);
    console.log(`  findings               : ${findings.length}`);

    if (findings.length === 0) {
        console.log('  OK — every registry entry names the official host and carries an integrity hash.');
        return;
    }

    console.error('\n  ✘ this is a public repository; its lockfile is what contributors and CI install from.');
    for (const f of findings.slice(0, 25)) console.error(`      ${f.path}: ${f.problem}`);
    if (findings.length > 25) console.error(`      … and ${findings.length - 25} more`);
    console.error('\n  For a mirror host the fix is a textual substitution, NOT a reinstall: the');
    console.error('  tarballs are byte-identical, so only the host changes and every integrity');
    console.error('  hash still verifies:');
    console.error(`      sed -i 's|https://<mirror-host>/|https://${OFFICIAL_HOST}/|g' package-lock.json`);
    console.error('\n  For a missing resolved/integrity, re-resolve that entry against the official');
    console.error('  registry (`npm install --package-lock-only --registry=https://registry.npmjs.org`)');
    console.error('  and check the diff names only the entries you meant to repair.');
    console.error('\n  Do NOT delete the lockfile and reinstall: on Windows that re-resolves optional');
    console.error('  deps for the host platform and drops the linux binaries CI needs.');
    process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
