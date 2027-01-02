/**
 * Negative controls for the dependency gates: lockfile provenance
 * (scripts/check-lockfile-registry.mjs), the override registry
 * (scripts/check-dependency-overrides.mjs) and the advisory gate's
 * registry/skip validation (scripts/check-advisories.mjs).
 *
 * Each gate's failure mode is a false green — an entry it does not examine
 * reading as an entry that passed — so every exemption is paired with the
 * planted violation that must still be caught: a missing resolved, a
 * non-https spec, a stripped integrity hash, a bundled entry whose parent
 * does not vouch for it, an unregistered or open-range override, a
 * deviation class the lockfile does not compute, a shell metacharacter in
 * the registry URL, and the skip hatch set in CI.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const load = async (rel: string) => import(/* @vite-ignore */ pathToFileURL(path.join(ROOT, rel)).href);

type Finding = { path: string; problem: string };
interface LockfileMod {
    auditLockfile: (lock: unknown) => { counts: Record<string, number>; findings: Finding[] };
    isValidIntegrity: (value: unknown) => boolean;
}
interface OverridesMod {
    auditOverrides: (pkg: unknown, lock: unknown, registry: unknown, opts?: { today: Date }) =>
        { problems: string[]; computed: Map<string, string>; leaves: unknown[] };
    satisfiesRange: (version: string, range: string) => boolean | null;
    isBoundedSpec: (spec: unknown) => boolean;
    flattenOverrides: (overrides: unknown) => Array<{ path: string; target: string; spec: string }>;
}
interface AdvisoriesMod {
    registryProblem: (value: string, opts?: { ci: boolean }) => string | null;
    skipProblem: (env: Record<string, string>) => string | null;
    isCiEnv: (env: Record<string, string>) => boolean;
}

let lockfile: LockfileMod;
let overrides: OverridesMod;
let advisories: AdvisoriesMod;

beforeAll(async () => {
    lockfile = await load('scripts/check-lockfile-registry.mjs') as LockfileMod;
    overrides = await load('scripts/check-dependency-overrides.mjs') as OverridesMod;
    advisories = await load('scripts/check-advisories.mjs') as AdvisoriesMod;
});

const SRI = `sha512-${Buffer.alloc(64).toString('base64')}`;
const registryEntry = (name: string, version = '1.0.0') => ({
    version,
    resolved: `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${version}.tgz`,
    integrity: SRI,
});

describe('lockfile registry gate', () => {
    const clean = {
        packages: {
            '': { name: 'root', version: '1.0.0' },
            'packages/local': { name: 'local', version: '0.1.0' },
            'node_modules/local': { resolved: 'packages/local', link: true },
            'node_modules/real': registryEntry('real'),
            'node_modules/parent': { ...registryEntry('parent'), bundleDependencies: ['bundled-child'] },
            'node_modules/parent/node_modules/bundled-child': { version: '2.0.0', inBundle: true },
        },
    };

    it('passes a lockfile whose every entry carries proof', () => {
        const { counts, findings } = lockfile.auditLockfile(clean);
        expect(findings).toEqual([]);
        expect(counts).toMatchObject({ registry: 2, workspace: 2, bundled: 1 });
    });

    it('flags a registry entry with no resolved and no integrity', () => {
        const lock = structuredClone(clean);
        lock.packages['node_modules/real'] = { version: '1.0.0' } as never;
        const { findings } = lockfile.auditLockfile(lock);
        expect(findings.map((f) => f.problem).join(' ')).toMatch(/no resolved URL/);
        expect(findings.map((f) => f.problem).join(' ')).toMatch(/no integrity hash/);
    });

    it('flags non-https and mirror resolved URLs instead of skipping them', () => {
        for (const resolved of [
            'git+https://github.com/example/real.git',
            'file:../real.tgz',
            'http://registry.npmjs.org/real/-/real-1.0.0.tgz',
            'https://registry.npmmirror.com/real/-/real-1.0.0.tgz',
        ]) {
            const lock = structuredClone(clean);
            lock.packages['node_modules/real'] = { version: '1.0.0', resolved, integrity: SRI };
            const { findings } = lockfile.auditLockfile(lock);
            expect(findings.length, resolved).toBeGreaterThan(0);
        }
    });

    it('flags a missing or malformed integrity hash on an official URL', () => {
        for (const integrity of [undefined, 'sha512-tooshort', 'md5-abcdef', '']) {
            const lock = structuredClone(clean);
            lock.packages['node_modules/real'] = { ...registryEntry('real'), integrity } as never;
            expect(lockfile.auditLockfile(lock).findings.length, String(integrity)).toBeGreaterThan(0);
        }
        expect(lockfile.isValidIntegrity(SRI)).toBe(true);
        expect(lockfile.isValidIntegrity(`sha1-${Buffer.alloc(20).toString('base64')}`)).toBe(true);
        expect(lockfile.isValidIntegrity(`sha512-${Buffer.alloc(20).toString('base64')}`)).toBe(false);
    });

    it('exempts a bundled entry only when the parent vouches for it', () => {
        const unlisted = structuredClone(clean);
        unlisted.packages['node_modules/parent'] = registryEntry('parent') as never;
        expect(lockfile.auditLockfile(unlisted).findings.map((f) => f.problem).join(' '))
            .toMatch(/not listed in .* bundleDependencies/);

        const mirrorParent = structuredClone(clean);
        mirrorParent.packages['node_modules/parent'] = {
            version: '1.0.0',
            resolved: 'https://registry.npmmirror.com/parent/-/parent-1.0.0.tgz',
            integrity: SRI,
            bundleDependencies: ['bundled-child'],
        };
        const problems = lockfile.auditLockfile(mirrorParent).findings.map((f) => f.problem).join(' ');
        expect(problems).toMatch(/itself unproven/);
    });

    it('flags credentials or a query embedded in resolved, without echoing them', () => {
        for (const resolved of [
            'https://user:secret@registry.npmjs.org/real/-/real-1.0.0.tgz',
            'https://registry.npmjs.org/real/-/real-1.0.0.tgz?token=secret',
        ]) {
            const lock = structuredClone(clean);
            lock.packages['node_modules/real'] = { version: '1.0.0', resolved, integrity: SRI };
            const { findings } = lockfile.auditLockfile(lock);
            expect(findings.length, resolved).toBeGreaterThan(0);
            expect(findings.map((f) => f.problem).join(' ')).not.toContain('secret');
        }
    });

    it('accepts nested bundles proven by the outer tarball, and only those', () => {
        const nested = structuredClone(clean);
        nested.packages['node_modules/parent'] = { ...registryEntry('parent'), bundleDependencies: ['mid'] } as never;
        (nested.packages as Record<string, unknown>)['node_modules/parent/node_modules/mid'] = { version: '1.0.0', inBundle: true, bundleDependencies: ['bundled-child'] } as never;
        (nested.packages as Record<string, unknown>)['node_modules/parent/node_modules/mid/node_modules/bundled-child'] = { version: '2.0.0', inBundle: true } as never;
        delete (nested.packages as Record<string, unknown>)['node_modules/parent/node_modules/bundled-child'];
        expect(lockfile.auditLockfile(nested).findings).toEqual([]);
        const broken = structuredClone(nested);
        (broken.packages as Record<string, unknown>)['node_modules/parent/node_modules/mid'] = { version: '1.0.0', inBundle: true } as never;
        expect(lockfile.auditLockfile(broken).findings.length).toBeGreaterThan(0);
    });

    it('flags a link entry pointing outside the workspace set', () => {
        const lock = structuredClone(clean);
        lock.packages['node_modules/local'] = { resolved: '../outside', link: true };
        expect(lockfile.auditLockfile(lock).findings.map((f) => f.problem).join(' '))
            .toMatch(/not a workspace entry/);
        const relabeled = structuredClone(clean);
        relabeled.packages['packages/local'] = { name: 'someone-else', version: '0.1.0' };
        expect(lockfile.auditLockfile(relabeled).findings.map((f) => f.problem).join(' '))
            .toMatch(/whose package name is someone-else/);
    });

    it('refuses to pass a lockfile with no registry entries examined', () => {
        expect(lockfile.auditLockfile({ packages: { '': {} } }).findings.length).toBeGreaterThan(0);
        expect(lockfile.auditLockfile({}).findings.length).toBeGreaterThan(0);
    });

    it('passes the committed lockfile, bundled entries included', () => {
        const real = JSON.parse(readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
        const { counts, findings } = lockfile.auditLockfile(real);
        expect(findings).toEqual([]);
        expect(counts.bundled).toBe(6);
        expect(counts.registry).toBeGreaterThan(1000);
    });
});

describe('override registry gate', () => {
    it('evaluates the range grammar the lockfile contains, failing closed outside it', () => {
        const cases: Array<[string, string, boolean | null]> = [
            ['1.2.3', '^1.0.0', true], ['2.0.0', '^1.0.0', false],
            ['0.2.9', '^0.2.3', true], ['0.3.0', '^0.2.3', false],
            ['0.0.3', '^0.0.3', true], ['0.0.4', '^0.0.3', false],
            ['1.2.9', '~1.2.3', true], ['1.3.0', '~1.2.3', false],
            ['8.5.23', '^8.5.34', false], ['8.5.34', '^8.5.18', true],
            ['1.5.0', '>=1.0.0 <2.0.0', true], ['2.0.0', '>=1.0.0 <2.0.0', false],
            ['3.1.5', '^3.1.2 || ^11.0.0', true], ['5.0.0', '^3.1.2 || ^11.0.0', false],
            ['1.2.3', '1.2.x', true], ['1.3.0', '1.2.x', false],
            ['1.5.0', '1.0.0 - 2.0.0', true], ['2.5.0', '1.0.0 - 2.0.0', false],
            ['5.20261209.1', '5.20261209.1', true],
            ['1.0.0', 'workspace:*', null], ['1.0.0', 'file:../x', null], ['1.0.0', '', null],
            // Wildcard-major comparators follow npm: >=/<=/^/~ admit all, >/< admit none.
            ['1.2.3', '>=*', true], ['1.2.3', '<=*', true], ['1.2.3', '^*', true],
            ['1.2.3', '>*', false], ['1.2.3', '<*', false], ['0.0.0', '<*', false],
            // Prerelease same-tuple rule.
            ['2.0.0-beta', '^1.0.0', false], ['1.0.0-beta', '*', false],
            ['1.0.0-beta.2', '>=1.0.0-beta.1 <1.0.0', true],
            ['1.0.1-beta', '>=1.0.0-beta.1 <2.0.0', false],
            // Malformed versions fail closed.
            ['01.2.3', '*', null], ['1.2.3-01', '*', null], ['1.2.3-', '*', null], ['1.2.3+', '*', null],
        ];
        for (const [version, range, expected] of cases) {
            expect(overrides.satisfiesRange(version, range), `${version} vs ${range}`).toBe(expected);
        }
    });

    it('accepts only bounded override specs', () => {
        for (const spec of ['^1.2.3', '~1.2.3', '1.2.3', '$zod', '$@scope/name']) {
            expect(overrides.isBoundedSpec(spec), spec).toBe(true);
        }
        for (const spec of ['>=1.2.3', '>1.2.3', '*', 'latest', 'https://example.com/x.tgz', 'git+https://example.com/x.git', '^1 || ^2']) {
            expect(overrides.isBoundedSpec(spec), spec).toBe(false);
        }
    });

    const pkg = {
        dependencies: { zod: '4.0.0' },
        overrides: {
            crossed: '^2.0.0',
            within: '^1.0.0',
            dormant: '^3.0.0',
            zod: '$zod',
            'holder-a': { nested: '^5.0.0' },
        },
    };
    const lock = {
        packages: {
            '': { name: 'root' },
            'node_modules/crossed': { version: '2.1.0' },
            'node_modules/within': { version: '1.4.0' },
            'node_modules/zod': { version: '4.0.0' },
            'node_modules/nested': { version: '5.0.1' },
            'node_modules/user-a': { version: '1.0.0', dependencies: { crossed: '^1.0.0', within: '^1.0.0' } },
            'node_modules/holder-a': { version: '1.0.0', dependencies: { nested: '^4.0.0' } },
        },
    };
    const entry = (spec: string, deviation: string) => ({
        spec, deviation, reason: 'a reason long enough to be a reason; remove when done', owner: 'maintainers', reviewBy: '2999-01-01',
    });
    const registry = {
        overrides: {
            crossed: entry('^2.0.0', 'crosses-declared-range'),
            within: entry('^1.0.0', 'within-declared-ranges'),
            dormant: entry('^3.0.0', 'dormant'),
            zod: entry('$zod', 'root-pin'),
            'holder-a>nested': entry('^5.0.0', 'crosses-declared-range'),
        },
    };

    it('classifies root-pin, dormant, crosses and within from the lockfile', () => {
        const { problems, computed } = overrides.auditOverrides(pkg, lock, registry);
        expect(problems).toEqual([]);
        expect(Object.fromEntries(computed)).toEqual({
            crossed: 'crosses-declared-range',
            within: 'within-declared-ranges',
            dormant: 'dormant',
            zod: 'root-pin',
            'holder-a>nested': 'crosses-declared-range',
        });
    });

    it('flags an unregistered override and a stale registry entry', () => {
        const missing = structuredClone(registry);
        delete (missing.overrides as Record<string, unknown>).crossed;
        expect(overrides.auditOverrides(pkg, lock, missing).problems.join(' ')).toMatch(/not registered/);
        const stale = structuredClone(registry);
        (stale.overrides as Record<string, unknown>).gone = entry('^1.0.0', 'dormant');
        expect(overrides.auditOverrides(pkg, lock, stale).problems.join(' ')).toMatch(/stale registry entry/);
    });

    it('flags an open-range spec, a spec mismatch and a wrong deviation class', () => {
        const open = structuredClone(pkg);
        open.overrides.crossed = '>=2.0.0';
        expect(overrides.auditOverrides(open, lock, registry).problems.join(' ')).toMatch(/not bounded/);
        const wrongClass = structuredClone(registry);
        wrongClass.overrides.crossed.deviation = 'within-declared-ranges';
        expect(overrides.auditOverrides(pkg, lock, wrongClass).problems.join(' ')).toMatch(/computed "crosses-declared-range"/);
        const wrongSpec = structuredClone(registry);
        wrongSpec.overrides.within.spec = '^1.1.0';
        expect(overrides.auditOverrides(pkg, lock, wrongSpec).problems.join(' ')).toMatch(/registry spec/);
    });

    it('flags an installed copy the override spec does not admit, and a passed review date', () => {
        const staleLock = structuredClone(lock);
        staleLock.packages['node_modules/within'] = { version: '2.0.0' };
        expect(overrides.auditOverrides(pkg, staleLock, registry).problems.join(' '))
            .toMatch(/does not satisfy the override spec/);
        const { problems } = overrides.auditOverrides(pkg, lock, registry, { today: new Date('2999-01-02T00:00:00Z') });
        expect(problems.join(' ')).toMatch(/review date .* has passed/);
        const noExit = structuredClone(registry);
        noExit.overrides.within.reason = 'a reason long enough to be a reason';
        expect(overrides.auditOverrides(pkg, lock, noExit).problems.join(' ')).toMatch(/no exit condition/);
    });

    it('resolves a $ pin against a root optional dependency', () => {
        const optPkg = { optionalDependencies: { zod: '4.0.0' }, overrides: { zod: '$zod' } };
        const optRegistry = { overrides: { zod: entry('$zod', 'root-pin') } };
        expect(overrides.auditOverrides(optPkg, lock, optRegistry).problems).toEqual([]);
    });

    it('passes the committed package.json, lockfile and registry together', () => {
        const realPkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
        const realLock = JSON.parse(readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
        const realRegistry = JSON.parse(readFileSync(path.join(ROOT, 'scripts/override-registry.json'), 'utf8'));
        const { problems, leaves } = overrides.auditOverrides(realPkg, realLock, realRegistry);
        expect(problems).toEqual([]);
        expect(leaves.length).toBeGreaterThan(0);
        // No open-range override may come back.
        for (const leaf of overrides.flattenOverrides(realPkg.overrides)) {
            expect(overrides.isBoundedSpec(leaf.spec), leaf.path).toBe(true);
        }
    });
});

describe('advisory gate validation', () => {
    it('rejects shell metacharacters in the registry URL, including the Windows pair', () => {
        for (const value of [
            'https://registry.npmjs.org/%PATH%',
            'https://example.com/a^b',
            'https://example.com/a;b',
            'https://example.com/a&b',
            'https://example.com/$(id)',
            'https://example.com/`id`',
            'https://example.com/a b',
            "https://example.com/a'b",
            'https://example.com/a|b',
        ]) {
            expect(advisories.registryProblem(value), value).toMatch(/metacharacters/);
        }
    });

    it('rejects credentials, query, fragment and non-http schemes', () => {
        for (const value of [
            'https://user:pass@registry.npmjs.org',
            'https://registry.npmjs.org/?x=1',
            'https://registry.npmjs.org/#frag',
            'ftp://registry.npmjs.org',
            'not a url',
        ]) {
            expect(advisories.registryProblem(value), value).not.toBeNull();
        }
    });

    it('pins the registry to the official host in CI and only there', () => {
        expect(advisories.registryProblem('https://registry.npmjs.org', { ci: true })).toBeNull();
        expect(advisories.registryProblem('https://registry.npmjs.org/', { ci: true })).toBeNull();
        expect(advisories.registryProblem('https://registry.npmmirror.com', { ci: true })).toMatch(/in CI must be/);
        expect(advisories.registryProblem('http://registry.npmjs.org', { ci: true })).toMatch(/in CI must be/);
        expect(advisories.registryProblem('https://registry.npmmirror.com')).toBeNull();
        expect(advisories.registryProblem('http://localhost:4873')).toBeNull();
    });

    it('never echoes credentials back in a validation message', () => {
        const problem = advisories.registryProblem('https://user:secret@registry.npmjs.org/%PATH%');
        expect(problem).not.toContain('secret');
        expect(advisories.registryProblem('https://user:secret@registry.npmjs.org')).not.toContain('secret');
    });

    it('makes the skip hatch a failure in CI and a notice locally', () => {
        expect(advisories.skipProblem({ SKIP_ADVISORY_AUDIT: '1', CI: 'true' })).toMatch(/may not be skipped/);
        expect(advisories.skipProblem({ SKIP_ADVISORY_AUDIT: '1', GITHUB_ACTIONS: 'true' })).toMatch(/may not be skipped/);
        expect(advisories.skipProblem({ SKIP_ADVISORY_AUDIT: '1' })).toBeNull();
        expect(advisories.skipProblem({ CI: 'true' })).toBeNull();
        expect(advisories.isCiEnv({ CI: 'false' })).toBe(false);
        expect(advisories.isCiEnv({ CI: '0' })).toBe(false);
        expect(advisories.isCiEnv({})).toBe(false);
    });
});
