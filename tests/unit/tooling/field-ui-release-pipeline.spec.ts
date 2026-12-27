import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
// @ts-expect-error - plain .mjs script, no type declarations
import { hasReleaseCommit, isReleaseCommitSubject, main as checkReleasePush } from '../../../scripts/check-release-push.mjs';
// @ts-expect-error - plain .mjs script, no type declarations
import { checkCoherence, formatReport, parsePackJson } from '../../../scripts/release-check-field-ui.mjs';
// @ts-expect-error - plain .mjs script, no type declarations
import { PACKAGE_NAME, STAGED, dirtyLines, isOfficialRegistry, parseRegistry, publishTarget, versionExists, versionsEqual } from '../../../scripts/publish-field-ui.mjs';

const OFFICIAL_REGISTRY = 'https://registry.npmjs.org';

const ROOT = resolve(__dirname, '..', '..', '..');
type Exec = (cmd: string, args: string[]) => { status: number; stdout: string; stderr: string };

describe('release-check coherence', () => {
  it('passes when manifest and package agree, with or without a matching tag', () => {
    expect(checkCoherence({ manifestVersion: '0.1.0', packageVersion: '0.1.0' })).toEqual([]);
    expect(checkCoherence({ manifestVersion: '0.1.0', packageVersion: '0.1.0', tag: 'field-ui-v0.1.0' })).toEqual([]);
  });

  it('names the mismatch between manifest and package.json', () => {
    const problems: string[] = checkCoherence({ manifestVersion: '0.2.0', packageVersion: '0.1.0' });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/says 0\.2\.0 but .* says 0\.1\.0/);
  });

  it('names a tag that does not match the package version', () => {
    const problems: string[] = checkCoherence({ manifestVersion: '0.1.0', packageVersion: '0.1.0', tag: 'field-ui-v0.1.1' });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/tag is field-ui-v0\.1\.1 .*expected field-ui-v0\.1\.0/);
  });

  it('reports a missing version or manifest entry instead of passing', () => {
    expect(checkCoherence({ packageVersion: '0.1.0' }).length).toBeGreaterThan(0);
    expect(checkCoherence({ manifestVersion: '0.1.0' }).length).toBeGreaterThan(0);
  });

  it('the repository itself is coherent right now', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'packages', 'field-ui', 'package.json'), 'utf8'));
    const manifest = JSON.parse(readFileSync(join(ROOT, '.release-please-manifest.json'), 'utf8'));
    expect(checkCoherence({ manifestVersion: manifest['packages/field-ui'], packageVersion: pkg.version })).toEqual([]);
  });
});

describe('release-check coherence for offline-package', () => {
  const slug = 'offline-package';

  it('passes when manifest, package and tag agree on the offline-package prefix', () => {
    expect(checkCoherence({ slug, manifestVersion: '0.1.0', packageVersion: '0.1.0' })).toEqual([]);
    expect(checkCoherence({ slug, manifestVersion: '0.1.0', packageVersion: '0.1.0', tag: 'offline-package-v0.1.0' })).toEqual([]);
  });

  it('fails a field-ui tag and a version mismatch, naming the offline-package files', () => {
    const wrongTag: string[] = checkCoherence({ slug, manifestVersion: '0.1.0', packageVersion: '0.1.0', tag: 'field-ui-v0.1.0' });
    expect(wrongTag).toHaveLength(1);
    expect(wrongTag[0]).toMatch(/expected offline-package-v0\.1\.0/);
    const skew: string[] = checkCoherence({ slug, manifestVersion: '0.2.0', packageVersion: '0.1.0' });
    expect(skew).toHaveLength(1);
    expect(skew[0]).toContain('packages/offline-package/package.json');
    expect(skew[0]).toContain('.release-please-manifest.json');
  });

  it('the default slug is still field-ui (a field-ui tag passes without naming a slug)', () => {
    expect(checkCoherence({ manifestVersion: '0.1.0', packageVersion: '0.1.0', tag: 'field-ui-v0.1.0' })).toEqual([]);
    expect(checkCoherence({ manifestVersion: '0.1.0', packageVersion: '0.1.0', tag: 'offline-package-v0.1.0' })).toHaveLength(1);
  });

  it('the repository itself is coherent right now', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'packages', 'offline-package', 'package.json'), 'utf8'));
    const manifest = JSON.parse(readFileSync(join(ROOT, '.release-please-manifest.json'), 'utf8'));
    expect(checkCoherence({ slug, manifestVersion: manifest['packages/offline-package'], packageVersion: pkg.version })).toEqual([]);
  });
});

describe('release-check report', () => {
  const sample = JSON.stringify([
    {
      name: '@x/y',
      version: '1.0.0',
      filename: 'x-y-1.0.0.tgz',
      size: 100,
      unpackedSize: 300,
      integrity: 'sha512-abc',
      shasum: 'def',
      files: [
        { path: 'package.json', size: 10 },
        { path: 'LICENSE', size: 20 },
      ],
    },
  ]);

  it('parses npm pack output, sorts the files, and keeps the sha512', () => {
    const pack = parsePackJson(sample);
    expect(pack.files.map((f: { path: string }) => f.path)).toEqual(['LICENSE', 'package.json']);
    expect(pack.integrity).toBe('sha512-abc');
    expect(formatReport(pack)).toContain('sha512 sha512-abc');
    expect(formatReport(pack, { markdown: true })).toContain('| `LICENSE` | 20 |');
  });

  it('rejects output with no files or no sha512, instead of reporting an empty pass', () => {
    expect(() => parsePackJson('[]')).toThrow(/no files/);
    expect(() => parsePackJson(JSON.stringify([{ name: 'a', version: '1', files: [] }]))).toThrow(/no files/);
    expect(() => parsePackJson(JSON.stringify([{ name: 'a', version: '1', files: [{ path: 'a', size: 1 }] }]))).toThrow(/sha512/);
    expect(() => parsePackJson(JSON.stringify([{ name: 'a', version: '1', integrity: 'sha1-x', files: [{ path: 'a', size: 1 }] }]))).toThrow(/sha512/);
  });
});

describe('publish helper checks', () => {
  it('reads a registry setting, treating unset values as null', () => {
    expect(parseRegistry('https://registry.npmjs.org/\n')).toBe('https://registry.npmjs.org');
    expect(parseRegistry('undefined\n')).toBeNull();
    expect(parseRegistry('null')).toBeNull();
    expect(parseRegistry('')).toBeNull();
    expect(isOfficialRegistry('https://registry.npmjs.org/')).toBe(true);
    expect(isOfficialRegistry('https://registry.npmmirror.com/')).toBe(false);
    expect(isOfficialRegistry(null)).toBe(false);
  });

  it('compares versions strictly', () => {
    expect(versionsEqual('0.1.0', '0.1.0')).toBe(true);
    expect(versionsEqual('0.1.0', '0.1.1')).toBe(false);
    expect(versionsEqual('', '')).toBe(false);
    expect(versionsEqual(undefined, undefined)).toBe(false);
  });

  it('lists dirty lines and ignores blank ones', () => {
    expect(dirtyLines('')).toEqual([]);
    expect(dirtyLines('\n')).toEqual([]);
    expect(dirtyLines(' M a\n?? b\n')).toEqual([' M a', '?? b']);
  });

  it('versionExists: true when the registry returns the version, false on E404, throws on anything else', () => {
    const calls: string[][] = [];
    const exec =
      (r: { status: number; stdout?: string; stderr?: string }): Exec =>
      (_cmd, args) => {
        calls.push(args);
        return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
      };
    expect(versionExists(exec({ status: 0, stdout: '0.1.0\n' }), '@x/y', '0.1.0')).toBe(true);
    expect(versionExists(exec({ status: 1, stderr: 'npm error code E404\nnpm error 404 Not Found' }), '@x/y', '0.1.0')).toBe(false);
    expect(() => versionExists(exec({ status: 1, stderr: 'npm error code ENOTFOUND' }), '@x/y', '0.1.0')).toThrow(/could not read/);
    expect(() => versionExists(exec({ status: 1, stderr: '' }), '@x/y', '0.1.0')).toThrow(/exit 1/);
    // Every lookup names the registry explicitly.
    // The value that follows --registry is exactly the official registry (an exact comparison, not a substring match).
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((a) => a[a.indexOf('--registry') + 1] === OFFICIAL_REGISTRY)).toBe(true);
  });

  it('versionExists does not treat a different version string as published', () => {
    const exec: Exec = () => ({ status: 0, stdout: '0.0.9\n', stderr: '' });
    expect(versionExists(exec, '@x/y', '0.1.0')).toBe(false);
  });

  it('the helper refuses to run in CI and publishes only with --confirm', () => {
    const src = readFileSync(join(ROOT, 'scripts', 'publish-field-ui.mjs'), 'utf8');
    expect(src).toMatch(/if \(process\.env\.CI\)/);
    expect(src).toContain("process.argv.includes('--confirm')");
    expect(src).toMatch(/if \(!confirm\) \{[\s\S]*return;/);
  });
});

describe('publish helper target', () => {
  it('defaults to field-ui and keeps the exports the older callers read', () => {
    expect(PACKAGE_NAME).toBe('@inspectorhub/field-ui');
    expect(STAGED).toBe(join(ROOT, 'packages', 'field-ui', '.publish'));
    expect(publishTarget()).toMatchObject({ name: '@inspectorhub/field-ui', staged: STAGED });
  });

  it('points at the offline-package directory for --package offline-package', () => {
    const t = publishTarget('offline-package');
    expect(t.name).toBe('@inspectorhub/offline-package');
    expect(t.staged).toBe(join(ROOT, 'packages', 'offline-package', '.publish'));
    expect(t.sourceManifest).toBe(join(ROOT, 'packages', 'offline-package', 'package.json'));
    expect(t.stageCommand).toContain('stage -- offline-package');
  });
});

const loadWorkflow = (f: string) => parse(readFileSync(join(ROOT, '.github', 'workflows', f), 'utf8'));
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Every hardening point of the field-ui workflow must hold for each published package.
describe.each([
  { slug: 'field-ui', file: 'publish-field-ui.yml', prefix: 'field-ui-v', name: '@inspectorhub/field-ui' },
  { slug: 'offline-package', file: 'publish-offline-package.yml', prefix: 'offline-package-v', name: '@inspectorhub/offline-package' },
  { slug: 'data-package', file: 'publish-data-package.yml', prefix: 'data-package-v', name: '@inspectorhub/data-package' },
])('publish workflow: $slug', ({ slug, file, prefix, name }) => {
  const publish = loadWorkflow(file);

  it('publish: concurrency group without cancellation, dry_run input, guards kept, id-token only on publish', () => {
    expect(publish.concurrency).toEqual({ group: `publish-${slug}`, 'cancel-in-progress': false });
    expect(publish.on.workflow_dispatch.inputs.dry_run).toMatchObject({ type: 'boolean', default: false });
    for (const job of ['build', 'publish']) {
      expect(publish.jobs[job].if).toContain("github.repository == 'InspectorHub/OpenInspection'");
      expect(publish.jobs[job].if).toContain("github.ref_type == 'tag'");
      expect(publish.jobs[job].if).toContain(`startsWith(github.ref_name, '${prefix}')`);
    }
    expect(publish.jobs.build.permissions['id-token']).toBeUndefined();
    expect(publish.jobs.publish.permissions['id-token']).toBe('write');
  });

  it('publish: exactly two jobs; the publish job checks out only .nvmrc and runs no npm ci, the build job does both', () => {
    expect(Object.keys(publish.jobs).sort()).toEqual(['build', 'publish']);
    const uses = (job: string) => publish.jobs[job].steps.map((s: { uses?: string }) => s.uses ?? '');
    const runs = (job: string) => publish.jobs[job].steps.map((s: { run?: string }) => s.run ?? '').join('\n');
    expect(uses('build').some((u: string) => u.startsWith('actions/checkout'))).toBe(true);
    expect(runs('build')).toContain('npm ci');
    // setup-node's node-version-file needs .nvmrc on disk; the publish job
    // sparse-checks-out that one file and nothing else, so no repository or
    // dependency code runs next to the publish identity.
    const checkouts = publish.jobs.publish.steps.filter((s: { uses?: string }) => s.uses?.startsWith('actions/checkout'));
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0].with).toMatchObject({
      'persist-credentials': false,
      'sparse-checkout': '.nvmrc',
      'sparse-checkout-cone-mode': false,
    });
    expect(runs('publish')).not.toContain('npm ci');
    expect(publish.jobs.publish.needs).toBe('build');
  });

  it('publish: the tag must equal the package version, and the tarball must be this package', () => {
    const build = publish.jobs.build.steps.map((s: { run?: string }) => s.run ?? '').join('\n');
    expect(build).toContain(`expected="${prefix}$(node -p "require('./packages/${slug}/package.json').version")"`);
    const run: string = publish.jobs.publish.steps.find((x: { run?: string }) => x.run?.includes('does not name')).run;
    expect(run).toContain(`"${name}"`);
  });

  it('publish: the tarball-versus-tag check reads the version after the LAST @ of a scoped name', () => {
    const step = publish.jobs.publish.steps.find((x: { run?: string }) => x.run?.includes('does not name'));
    expect(step, 'the tag check step must exist').toBeDefined();
    const run: string = step.run;
    // The scoped name starts with an @: stripping up to the FIRST @ leaves "inspectorhub/<slug>@0.2.0", so the
    // check refused every real release (it did, on the first CI publish).
    expect(run).toContain('${packed##*@}');
    expect(run).not.toContain('${packed#*@}');
    // Run the real condition in bash when bash is available (CI always has it).
    const probe = spawnSync('bash', ['-c', 'echo ok'], { encoding: 'utf8' });
    if (probe.status !== 0 || probe.stdout.trim() !== 'ok') return;
    const cond = new RegExp(`^\\s*if (\\[ "${escapeRe(prefix)}.*\\]); then$`, 'm').exec(run)?.[1];
    expect(cond, 'the condition line must be found').toBeDefined();
    const verdict = (packed: string, ref: string) =>
      spawnSync('bash', ['-c', `packed='${packed}'; GITHUB_REF_NAME='${ref}'; if ${cond}; then echo MISMATCH; else echo MATCH; fi`], { encoding: 'utf8' }).stdout.trim();
    expect(verdict(`${name}@0.2.0`, `${prefix}0.2.0`)).toBe('MATCH');
    expect(verdict(`${name}@0.2.0`, `${prefix}0.2.1`)).toBe('MISMATCH');
    expect(verdict(`@other/${slug}@0.2.0`, `${prefix}0.2.0`)).toBe('MISMATCH');
  });

  it('publish: the post-publish visibility check waits up to 5 minutes and warns instead of failing the job', () => {
    const steps = publish.jobs.publish.steps;
    const step = steps.find((x: { name?: string }) => x.name === 'Check the registry shows the version');
    expect(step, 'the visibility check step must exist').toBeDefined();
    const run: string = step.run;
    // 30 attempts x 10 seconds = 5 minutes.
    expect(run).toContain('seq 1 30');
    expect(run).toContain('sleep 10');
    // The publish already succeeded: a version that is slow to appear is a warning, never a failed run.
    expect(run).toContain('::warning::');
    expect(run).not.toMatch(/exit 1/);
    expect(step.if).toContain('!inputs.dry_run');
    // It must come after the publish step itself.
    const names = steps.map((x: { name?: string }) => x.name);
    expect(names.indexOf('Check the registry shows the version')).toBeGreaterThan(names.indexOf('Publish the scanned tarball'));
  });

  it('publish: the publish step is skipped for dry runs and for an already published version', () => {
    const steps = publish.jobs.publish.steps;
    const step = steps.find((s: { name?: string }) => s.name === 'Publish the scanned tarball');
    expect(step.if).toContain('inputs.dry_run');
    expect(step.if).toContain("steps.exists.outputs.published != 'true'");
    expect(steps.some((s: { id?: string }) => s.id === 'exists')).toBe(true);
    expect(step.run).toContain('npm publish "$1" --provenance --access public');
  });

  it('publish: the build job runs the release check with --require-extra, for its own package', () => {
    const run = publish.jobs.build.steps.map((s: { run?: string }) => s.run ?? '').join('\n');
    expect(run).toContain(`release:check -- ${slug} --require-extra`);
    // Not the other package's check.
    const other = slug === 'field-ui' ? 'offline-package' : 'field-ui';
    expect(run).not.toContain(`release:check -- ${other}`);
  });

  it('release-please dispatches this exact workflow file for this package', () => {
    const rp = loadWorkflow('release-please.yml');
    const step = rp.jobs['release-please'].steps.find((s: { name?: string }) => s.name === `Publish ${name}`);
    expect(step, 'the dispatch step must exist').toBeDefined();
    expect(step.if).toContain(`steps.release.outputs['packages/${slug}--release_created'] == 'true'`);
    expect(step.env.TAG).toContain(`packages/${slug}--tag_name`);
    expect(step.run).toContain(`gh workflow run ${file} `);
  });
});

describe('workflows: ci', () => {
  it('the build job runs all four release checks WITHOUT --require-extra', () => {
    const ci = loadWorkflow('ci.yml');
    const run = ci.jobs.build.steps.map((s: { run?: string }) => s.run ?? '').join('\n');
    expect(run).toContain('npm run release:check -- field-ui');
    expect(run).toContain('npm run release:check -- offline-package');
    expect(run).toContain('npm run release:check -- data-package');
    expect(run).not.toContain('npm run release:check -- shared-ui');
    expect(run).toContain('npm run release:check -- hub-ui');
    expect(run).not.toContain('--require-extra');
    expect(ci.jobs.verify.needs).toContain('build');
  });

  it('lightweight detection covers merge_group as well as pull_request', () => {
    const ci = loadWorkflow('ci.yml');
    const detect = ci.jobs.changes.steps.find((s: { id?: string }) => s.id === 'detect');
    expect(detect).toBeDefined();
    expect(detect.env.EVENT_NAME).toBe('${{ github.event_name }}');
    expect(detect.env.PR_BASE_SHA).toContain('github.event.pull_request.base.sha');
    expect(detect.env.MG_BASE_SHA).toContain('github.event.merge_group.base_sha');
    expect(detect.env.MG_HEAD_SHA).toContain('github.event.merge_group.head_sha');
    // Exact mappings: a substring match would also accept a miswired step
    // reference, which leaves the output empty and silently disables the
    // skip these outputs drive.
    expect(ci.jobs.changes.outputs).toEqual({
      'docs-only': '${{ steps.detect.outputs.docs-only }}',
      'release-only': '${{ steps.detect.outputs.release-only }}',
      lightweight: '${{ steps.detect.outputs.lightweight }}',
      dependabot: '${{ steps.dependabot.outputs.dependabot }}',
    });
    const dependabotStep = ci.jobs.changes.steps.find((s: { id?: string }) => s.id === 'dependabot');
    expect(dependabotStep).toBeDefined();
    expect(dependabotStep.env.MG_HEAD_REF).toBe('${{ github.event.merge_group.head_ref }}');
    expect(dependabotStep.env.MG_BASE_SHA).toBe('${{ github.event.merge_group.base_sha }}');
    expect(dependabotStep.env.MG_HEAD_SHA).toBe('${{ github.event.merge_group.head_sha }}');
    expect(dependabotStep.run).toContain('dependabot[bot]');
    expect(dependabotStep.run).toContain('merge_group');
    // A merge group can batch several pull requests and head_ref names only
    // the last one, so every introduced commit's author email is scanned,
    // and the last pull request's author is still looked up. Detection
    // failures fail closed instead of reading as "not Dependabot".
    expect(dependabotStep.run).toContain('set -eu');
    expect(dependabotStep.run).toContain('DEPENDABOT_AUTHOR_EMAIL="49699333+dependabot[bot]@users.noreply.github.com"');
    expect(dependabotStep.run).toContain('git log --format=%ae "$MG_BASE_SHA..$MG_HEAD_SHA"');
    expect(dependabotStep.run).toContain('gh api "repos/$REPO/pulls/$pr_number"');
    expect(dependabotStep.run).not.toContain('|| true');
    for (const token of [
      'set -eu',
      'case "$EVENT_NAME" in',
      'git merge-base',
      'git diff --name-only --no-renames "$MERGE_BASE...$HEAD_SHA"',
      'docs/impact-map.json',
      'version_only',
      'manifest_valid',
      '.release-please-manifest.json)',
      'exit 1',
    ]) {
      expect(detect.run).toContain(token);
    }
    // Recursive key sorting would mask a conditional-export key reorder.
    expect(detect.run).not.toContain('Object.keys(v).sort()');
    expect(detect.run).toContain('manifest_valid || release_only=false');
    expect(detect.run).toContain('version_only "$f" || release_only=false');
  });

  it('heavy jobs skip only on lightweight, while build, peer gate and docs drift still run', () => {
    const ci = loadWorkflow('ci.yml');
    for (const name of ['typecheck-app', 'lint-eslint', 'lint-gates', 'test-unit', 'test-contract', 'test-workers', 'test-web', 'e2e']) {
      expect(ci.jobs[name].if).toBe("${{ needs.changes.outputs.lightweight != 'true' && needs.changes.outputs.dependabot != 'true' }}");
    }
    // build, actionlint, package-peer-ranges and docs-drift stay active even
    // for lightweight candidates; verify must include all four. Dependabot
    // PRs skip all of them and are dispatched manually instead.
    const alwaysOnMergeGroup = "${{ (github.event_name == 'merge_group' || needs.changes.outputs.docs-only != 'true') && needs.changes.outputs.dependabot != 'true' }}";
    expect(ci.jobs.build.if).toBe(alwaysOnMergeGroup);
    expect(ci.jobs.actionlint.if).toBe(alwaysOnMergeGroup);
    expect(ci.jobs['package-peer-ranges'].if).toBe("${{ needs.changes.outputs.dependabot != 'true' }}");
    expect(ci.jobs['docs-drift'].if).toBe("${{ needs.changes.outputs.dependabot != 'true' }}");
    // Only `changes` in needs: a heavy-job dependency would let GitHub's
    // implicit success() skip docs-drift on lightweight candidates.
    expect(ci.jobs['docs-drift'].needs).toBe('changes');
    const driftStep = ci.jobs['docs-drift'].steps.find((s: { run?: string }) => s.run);
    expect(driftStep.if).toBe("${{ needs.changes.outputs.lightweight == 'true' }}");
    expect(driftStep.run).toContain('npm run gate -- modes-doc');
    expect(driftStep.run).toContain('npm run gate -- env-doc');
    expect([...ci.jobs.verify.needs].sort()).toEqual(Object.keys(ci.jobs).filter(j => j !== 'verify').sort());
    const verifyIf = ci.jobs.verify.steps.find((s: { name?: string }) => s.name === 'Fail if any check did not succeed').if.replace(/\s+/g, ' ');
    expect(verifyIf).toBe("contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled') || (contains(needs.*.result, 'skipped') && needs.changes.outputs.lightweight != 'true')");
    expect(verifyIf).not.toContain('github.head_ref');
  });
});

describe('workflows: gitleaks', () => {
  it('dependabot detection matches ci.yml exactly and fails closed', () => {
    const ci = loadWorkflow('ci.yml');
    const gitleaks = loadWorkflow('gitleaks.yml');
    expect(gitleaks.jobs.changes.outputs).toEqual({
      dependabot: '${{ steps.detect.outputs.dependabot }}',
    });
    // Full history in the detection job: the merge-group author scan needs
    // base_sha..head_sha present locally.
    const checkout = gitleaks.jobs.changes.steps.find((s: { uses?: string }) => s.uses?.startsWith('actions/checkout@'));
    expect(checkout).toBeDefined();
    expect(checkout.with['fetch-depth']).toBe(0);
    const ciStep = ci.jobs.changes.steps.find((s: { id?: string }) => s.id === 'dependabot');
    const detectStep = gitleaks.jobs.changes.steps.find((s: { id?: string }) => s.id === 'detect');
    expect(detectStep).toBeDefined();
    // The detection script is duplicated across the two workflows; lock the
    // copies together so they cannot drift apart.
    expect(detectStep.env).toEqual(ciStep.env);
    expect(detectStep.run).toBe(ciStep.run);
    expect(detectStep.run).toContain('git log --format=%ae "$MG_BASE_SHA..$MG_HEAD_SHA"');
    expect(detectStep.run).not.toContain('|| true');
  });

  it('the scan job runs and fails when detection failed, and skips only for Dependabot pull requests', () => {
    const gitleaks = loadWorkflow('gitleaks.yml');
    // always(): a failed detection job must not leave this required check
    // skipped, which the merge queue can count as passing.
    // The result test is load-bearing: a Dependabot merge group writes
    // dependabot=true and then fails detection, so the output alone would
    // skip this job exactly when it must fail. A successful Dependabot
    // pull-request detection still skips it.
    expect(gitleaks.jobs.gitleaks.if).toBe("always() && (needs.changes.result != 'success' || needs.changes.outputs.dependabot != 'true')");
    const first = gitleaks.jobs.gitleaks.steps[0];
    expect(first.name).toBe('Fail if Dependabot detection did not succeed');
    expect(first.if).toBe("${{ needs.changes.result != 'success' }}");
    expect(first.run).toContain('exit 1');
  });

  it('a manual dispatch scans the commits the branch introduces over main', () => {
    const gitleaks = loadWorkflow('gitleaks.yml');
    const step = gitleaks.jobs.gitleaks.steps.find((s: { name?: string }) => s.name === 'Scan introduced commits');
    expect(step).toBeDefined();
    expect(step.run).toContain('set -eu');
    expect(step.run).toContain('workflow_dispatch)');
    expect(step.run).toContain('git merge-base origin/main HEAD');
    expect(step.run).toContain('RANGE="${MERGE_BASE}..HEAD"');
    // Dispatched on main itself the range is empty and only the tree is
    // scanned, like the schedule; a merge base that cannot be found fails
    // closed instead. The two cases stay separate branches.
    expect(step.run).toContain('Dispatch ref introduces no commits over origin/main; tree scan only.');
    expect(step.run).toContain('schedule)');
    expect(step.run).toContain('No introduced-commit range for schedule; tree scan only.');
    expect(step.run).toContain('cannot find a merge base with origin/main');
  });
});

describe('release-please configuration', () => {
  const config = JSON.parse(readFileSync(join(ROOT, 'release-please-config.json'), 'utf8'));

  it('the root package excludes all published packages, and each has its own component and tag prefix', () => {
    // shared-ui stays excluded from root commits but is bundled into field-ui
    // and hub-ui, so it is no longer an independently published package.
    expect(config.packages['.']['exclude-paths']).toEqual(['packages/field-ui', 'packages/offline-package', 'packages/data-package', 'packages/shared-ui', 'packages/hub-ui']);
    for (const slug of ['field-ui', 'offline-package', 'data-package', 'hub-ui']) {
      expect(config.packages[`packages/${slug}`]).toMatchObject({ component: slug, 'include-component-in-tag': true, 'bump-minor-pre-major': true });
    }
    expect(config.packages['packages/shared-ui']).toBeUndefined();
  });

  it('the combined release PR title identifies the npm package group', () => {
    // The combined PR has no root candidate, so ${component} is empty and
    // ${version} would be too — keep the title explicit about what it releases.
    expect(config['group-pull-request-title-pattern']).toBe('chore${scope}: release${component} npm packages');
  });

  it('always-update refreshes all open Release PRs and a merged Release PR auto-triggers the release', () => {
    // Without always-update, release-please only rewrites an existing PR when
    // its release notes change, leaving .release-please-manifest.json skewed
    // across the app PR and the combined npm PR (#625 after #676). Rewriting
    // every PR branch pushes to Release PR branches, not main, so it cannot loop.
    // Maintainers dispatch once to open/refresh the PR; merging it lands a
    // release-please merge commit on main that triggers the second run to cut
    // the tag and dispatch publish-*.yml.
    expect(config['always-update']).toBe(true);
    const rp = loadWorkflow('release-please.yml');
    expect(Object.keys(rp.on)).toEqual(['workflow_dispatch', 'push']);
    expect(rp.on.push).toEqual({ branches: ['main'] });
    // Pin the whole gate: a manual dispatch always runs, and a push runs only
    // when the cheap subject check recognized a Release PR commit in ANY commit
    // of the push (merge queue batches can land the Release PR before head).
    // The matcher is a script executed by the tests below, not inline shell.
    expect(rp.jobs.check_subject.if).toBe("github.event_name == 'push'");
    expect(rp.jobs.check_subject.outputs.release).toBe('${{ steps.subject.outputs.release }}');
    const [checkoutStep, subjectStep] = rp.jobs.check_subject.steps;
    expect(checkoutStep.uses).toContain('actions/checkout@');
    // The script reads $GITHUB_EVENT_PATH instead of a serialized env var so a
    // large push payload cannot hit Linux's per-environment-string limit.
    expect(subjectStep.env).toBeUndefined();
    expect(subjectStep.run).toBe('node scripts/check-release-push.mjs');
    expect(rp.jobs['release-please'].needs).toBe('check_subject');
    expect(rp.jobs['release-please'].if.replace(/\s+/g, ' ').trim()).toBe(
      "github.event_name == 'workflow_dispatch' || (!cancelled() && needs.check_subject.result == 'success' && needs.check_subject.outputs.release == 'true')",
    );
    // Job-level concurrency: a skipped job does not enter the group, so an
    // unrelated push to main cannot cancel or replace a pending release run.
    expect(rp.concurrency).toBeUndefined();
    expect(rp.jobs['release-please'].concurrency).toEqual({ group: 'release-please-${{ github.ref }}', 'cancel-in-progress': false });
    expect(rp.jobs['release-please'].environment).toBe('release');
  });
});

describe('release-please push subject matcher (real script)', () => {
  const merge = (n: number, branch: string) => `Merge pull request #${n} from ${branch}`;
  const RP_BRANCH = 'InspectorHub/release-please--branches--main';

  it('accepts only release-please squash and exact-owner merge subjects', () => {
    expect(isReleaseCommitSubject('chore(main): release npm packages')).toBe(true);
    expect(isReleaseCommitSubject('chore(main): release 2.12.1')).toBe(true);
    expect(isReleaseCommitSubject('chore(main): release field-ui 0.18.1')).toBe(true);
    // GitHub's squash merge appends " (#<n>)" to the PR title.
    expect(isReleaseCommitSubject('chore(main): release npm packages (#676)')).toBe(true);
    expect(isReleaseCommitSubject('chore(main): release openinspection 2.7.0 (#457)')).toBe(true);
    expect(isReleaseCommitSubject(merge(676, RP_BRANCH))).toBe(true);
    // release-please creates a `--components--<slug>` branch for a per-component PR.
    expect(isReleaseCommitSubject(merge(666, `${RP_BRANCH}--components--field-ui`))).toBe(true);
    expect(isReleaseCommitSubject(merge(621, `${RP_BRANCH}--components--openinspection`))).toBe(true);
    // Only the subject is inspected; a release commit's body does not matter.
    expect(isReleaseCommitSubject('chore(main): release npm packages\n\nCloses #123')).toBe(true);
  });

  it('rejects foreign owners, -evil suffixes, missing space and ordinary commits', () => {
    const rejected = [
      merge(1, 'important-new/release-please--branches--main'),
      merge(1, `${RP_BRANCH}-evil`),
      merge(1, `${RP_BRANCH}--components--evil/../evil`),
      merge(1, 'InspectorHub/fork/release-please--branches--main'),
      'chore(main): release-notes 1.0.0',
      'chore(main): releaseevil',
      'chore(main): release',
      'chore(main): release arbitrary text',
      'chore(main): release npm packages and more',
      `fix: quote ${merge(676, RP_BRANCH)}`,
      `Revert "${merge(676, RP_BRANCH)}"`,
      'feat: something else',
      '',
    ];
    for (const message of rejected) expect(isReleaseCommitSubject(message), message).toBe(false);
  });

  it('scans every commit in a push, so a Release PR inside a merge queue batch is not missed', () => {
    const nonRelease = { message: 'feat: unrelated change' };
    const release = { message: 'chore(main): release npm packages' };
    expect(hasReleaseCommit([nonRelease, release, nonRelease], 'feat: unrelated change')).toBe(true);
    expect(hasReleaseCommit([{ message: merge(676, RP_BRANCH) }, nonRelease], nonRelease.message)).toBe(true);
    expect(hasReleaseCommit([nonRelease, nonRelease], nonRelease.message)).toBe(false);
    // head_commit fallback alone is checked too.
    expect(hasReleaseCommit([], 'chore(main): release npm packages')).toBe(true);
    expect(hasReleaseCommit(null, 'feat: unrelated change')).toBe(false);
  });

  it('reads $GITHUB_EVENT_PATH, writes release=true|false to GITHUB_OUTPUT and fails closed on malformed JSON', () => {
    const dir = mkdtempSync(join(tmpdir(), 'oi-release-push-'));
    const output = join(dir, 'output');
    const eventPath = join(dir, 'event.json');
    const writeEvent = (payload: object) => writeFileSync(eventPath, JSON.stringify(payload));
    const env = { GITHUB_OUTPUT: output, GITHUB_EVENT_PATH: eventPath };

    writeEvent({ commits: [{ message: 'feat: x' }, { message: merge(681, RP_BRANCH) }], head_commit: { message: 'feat: x' } });
    expect(checkReleasePush([], env)).toBe(true);
    expect(readFileSync(output, 'utf8')).toBe('release=true\n');

    writeFileSync(output, '');
    writeEvent({ commits: [{ message: 'feat: x' }], head_commit: { message: 'feat: x' } });
    expect(checkReleasePush([], env)).toBe(false);
    expect(readFileSync(output, 'utf8')).toBe('release=false\n');

    writeFileSync(eventPath, '{not json');
    expect(() => checkReleasePush([], env)).toThrow(/cannot read GitHub event/);
    expect(() => checkReleasePush([], { GITHUB_OUTPUT: output })).toThrow(/GITHUB_EVENT_PATH is required/);
  });
});
