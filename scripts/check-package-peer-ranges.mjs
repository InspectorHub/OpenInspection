#!/usr/bin/env node
/**
 * Sibling peer-range gate: every published package's peer range on a sibling
 * package must include the sibling version in the checked-out
 * `.release-please-manifest.json`.
 *
 * ## Why this is a gate and not a note
 *
 * Peer widening is manual (release-please's node-workspace plugin is
 * configured with `updatePeerDependencies: false`, because its automatic
 * rewrite collapses the deliberate multi-version `||` ranges to a single
 * caret), and a missed widening is silent everywhere it would hurt: the
 * package publishes fine, and a consumer with `legacy-peer-deps=true`
 * installs the out-of-range combination without a word. The failure only
 * surfaces for a strict consumer as an `ERESOLVE` against the latest
 * siblings — after the release.
 *
 * On an ordinary PR this compares against the last released versions. On a
 * release PR the manifest holds the versions about to be released, so that
 * run is the authoritative one: it fails before the combined packages PR can
 * merge with a range that excludes a sibling version in the same round.
 *
 * The fix for a failure is to widen the range in the declaring package's
 * package.json (append the new caret alternative, keep the old ones) in a
 * code PR, then let the release PR regenerate.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGES, ROOT } from './lib/release-packages.mjs';
import { peerRangeFindings } from './lib/package-peer-ranges.mjs';

function readJson(path) {
    return JSON.parse(readFileSync(path, 'utf8'));
}

function main() {
    const manifest = readJson(join(ROOT, '.release-please-manifest.json'));
    const packageJsonBySlug = {};
    for (const pkg of Object.values(PACKAGES)) {
        packageJsonBySlug[pkg.slug] = readJson(join(ROOT, ...pkg.dir.split('/'), 'package.json'));
    }

    let result;
    try {
        result = peerRangeFindings(PACKAGES, packageJsonBySlug, manifest);
    } catch (e) {
        console.error(`[package-peer-ranges] ${e.message} — refusing to report a pass.`);
        process.exit(1);
    }
    const { checked, findings } = result;

    console.log('[package-peer-ranges]');
    console.log(`  sibling peer edges examined : ${checked}`);
    console.log(`  excluding manifest version  : ${findings.length}`);

    if (checked === 0) {
        console.error('  ✘ no sibling peer edges found at all — the package table or the');
        console.error('    package.json files are not the shape this gate knows how to read.');
        console.error('    Refusing to report a pass on a tree it did not measure.');
        process.exit(1);
    }
    if (findings.length === 0) {
        console.log('  OK — every sibling peer range includes the manifest version.');
        return;
    }

    console.error('\n  ✘ these peer ranges exclude the sibling version in the manifest.');
    console.error('    Merging a release PR in this state publishes a package that');
    console.error('    ERESOLVEs against its own latest siblings for strict consumers.');
    for (const f of findings) {
        console.error(`\n  ${f.slug} -> ${f.peer}${f.optional ? ' (optional)' : ''}`);
        console.error(`      range            : ${f.range}`);
        console.error(`      manifest version : ${f.manifestVersion}`);
    }
    console.error('\n  Fix: widen the range in the declaring package\'s package.json');
    console.error('  (append the new caret alternative, keep the old ones) in a code PR,');
    console.error('  then let the release PR regenerate.');
    process.exit(1);
}

main();
