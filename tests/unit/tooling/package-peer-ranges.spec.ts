/**
 * Sibling peer-range gate: positive and negative controls.
 *
 * The failure this guards is silent for legacy-peer-deps consumers, so the
 * checker itself needs both directions proven: a range that excludes the
 * manifest version must be reported, and the widened range must pass. The
 * last test runs the real tree, so the gate cannot be green in CI while red
 * here (or the reverse).
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error - plain .mjs script, no type declarations
import { PACKAGES } from '../../../scripts/lib/release-packages.mjs';
// @ts-expect-error - plain .mjs script, no type declarations
import { peerRangeFindings, satisfiesRange } from '../../../scripts/lib/package-peer-ranges.mjs';

const ROOT = resolve(__dirname, '..', '..', '..');
const readJson = (p: string) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

describe('satisfiesRange', () => {
  it('applies 0.x caret semantics', () => {
    expect(satisfiesRange('0.6.0', '^0.6.0')).toBe(true);
    expect(satisfiesRange('0.6.9', '^0.6.0')).toBe(true);
    expect(satisfiesRange('0.7.0', '^0.6.0')).toBe(false);
    expect(satisfiesRange('0.5.9', '^0.6.0')).toBe(false);
    expect(satisfiesRange('0.0.3', '^0.0.3')).toBe(true);
    expect(satisfiesRange('0.0.4', '^0.0.3')).toBe(false);
  });

  it('applies major caret and tilde semantics', () => {
    expect(satisfiesRange('1.9.0', '^1.2.3')).toBe(true);
    expect(satisfiesRange('2.0.0', '^1.2.3')).toBe(false);
    expect(satisfiesRange('1.2.9', '~1.2.3')).toBe(true);
    expect(satisfiesRange('1.3.0', '~1.2.3')).toBe(false);
  });

  it('reads || alternatives, the shape this repository writes', () => {
    const range = '^0.2.0 || ^0.3.0 || ^0.4.0';
    expect(satisfiesRange('0.4.0', range)).toBe(true);
    expect(satisfiesRange('0.5.0', range)).toBe(false);
    expect(satisfiesRange('0.6.0', `${range} || ^0.5.0 || ^0.6.0`)).toBe(true);
  });

  it('handles comparators, wildcards and exact versions', () => {
    expect(satisfiesRange('0.6.0', '>=0.5.0 <0.7.0')).toBe(true);
    expect(satisfiesRange('0.7.0', '>=0.5.0 <0.7.0')).toBe(false);
    expect(satisfiesRange('0.6.3', '0.6.x')).toBe(true);
    expect(satisfiesRange('0.7.0', '0.6.x')).toBe(false);
    expect(satisfiesRange('9.9.9', '*')).toBe(true);
    expect(satisfiesRange('0.6.0', '0.6.0')).toBe(true);
    expect(satisfiesRange('0.6.1', '0.6.0')).toBe(false);
  });

  it('matches npm on wildcard-major comparators', () => {
    expect(satisfiesRange('0.6.0', '<*')).toBe(false);
    expect(satisfiesRange('0.6.0', '>*')).toBe(false);
    expect(satisfiesRange('0.6.0', '>=*')).toBe(true);
    expect(satisfiesRange('0.6.0', '<=*')).toBe(true);
  });

  it('throws on a range it cannot parse instead of passing it', () => {
    expect(() => satisfiesRange('0.6.0', '^00.6.0')).toThrow(/unparseable/);
    expect(() => satisfiesRange('00.6.0', '^0.6.0')).toThrow(/unparseable/);
    expect(() => satisfiesRange('0.6.0', 'latest')).toThrow(/unparseable/);
    expect(() => satisfiesRange('0.6.0', '^0.6.0 ||')).toThrow(/unparseable/);
    expect(() => satisfiesRange('not-a-version', '^0.6.0')).toThrow(/unparseable/);
  });

  it('rejects prerelease versions and comparators instead of dropping the suffix', () => {
    expect(() => satisfiesRange('0.6.0', '0.6.0-rc.1')).toThrow(/unparseable/);
    expect(() => satisfiesRange('0.6.0-rc.1', '^0.6.0')).toThrow(/unparseable/);
    expect(satisfiesRange('0.6.0+build.1', '^0.6.0')).toBe(true);
    expect(() => satisfiesRange('0.6.0+foo..bar', '^0.6.0')).toThrow(/unparseable/);
    expect(() => satisfiesRange('0.6.0', '0.6.0+foo..bar')).toThrow(/unparseable/);
    expect(() => satisfiesRange('0.6.0+.foo', '^0.6.0')).toThrow(/unparseable/);
    expect(() => satisfiesRange('0.6.0+foo.', '^0.6.0')).toThrow(/unparseable/);
  });

  it('parses the complete range before evaluating it', () => {
    expect(() => satisfiesRange('0.6.0', '^0.6.0 || ^00.7.0')).toThrow(/unparseable/);
    expect(() => satisfiesRange('0.6.0', '<0.5.0 ^00.7.0')).toThrow(/unparseable/);
  });
});

describe('peerRangeFindings', () => {
  const manifest = {
    'packages/field-ui': '0.17.0',
    'packages/offline-package': '0.4.0',
    'packages/data-package': '0.1.1',
    'packages/hub-ui': '0.3.1',
  };
  const jsons = (hubPeers: Record<string, string>) => ({
    'field-ui': { peerDependencies: { react: '^19.0.0' } },
    'offline-package': {},
    'data-package': {},
    'hub-ui': {
      peerDependencies: hubPeers,
      peerDependenciesMeta: { '@inspectorhub/field-ui': { optional: true } },
    },
  });

  it('reports a sibling range that excludes the manifest version, optional or not', () => {
    const { checked, findings } = peerRangeFindings(PACKAGES, jsons({
      '@inspectorhub/field-ui': '^0.14.0 || ^0.15.0 || ^0.16.0',
      react: '^19.0.0',
    }), manifest);
    expect(checked).toBe(1);
    expect(findings).toEqual([
      {
        slug: 'hub-ui',
        peer: '@inspectorhub/field-ui',
        range: '^0.14.0 || ^0.15.0 || ^0.16.0',
        manifestVersion: '0.17.0',
        optional: true,
      },
    ]);
  });

  it('passes once the range is widened to the manifest version', () => {
    const { checked, findings } = peerRangeFindings(PACKAGES, jsons({
      '@inspectorhub/field-ui': '^0.14.0 || ^0.15.0 || ^0.16.0 || ^0.17.0',
    }), manifest);
    expect(checked).toBe(1);
    expect(findings).toEqual([]);
  });

  it('fails closed when the manifest package keys do not match the published table', () => {
    expect(() => peerRangeFindings(PACKAGES, jsons({
      '@inspectorhub/field-ui': '^0.6.0',
    }), {})).toThrow(/manifest package keys do not match/);
    // A stale entry for an unpublished package must not slip through.
    expect(() => peerRangeFindings(PACKAGES, jsons({}), {
      ...manifest,
      'packages/shared-ui': '0.7.0',
    })).toThrow(/manifest package keys do not match/);
  });

  it('fails closed on an empty table or an unparseable manifest version', () => {
    expect(() => peerRangeFindings({}, {}, {})).toThrow(/package table is empty/);
    expect(() => peerRangeFindings(PACKAGES, jsons({}), {
      ...manifest,
      'packages/hub-ui': '',
    })).toThrow(/unparseable version/);
    expect(() => peerRangeFindings(PACKAGES, jsons({}), {
      ...manifest,
      'packages/field-ui': 'not-a-version',
    })).toThrow(/unparseable version/);
  });

  it('fails closed on malformed peerDependencies or peerDependenciesMeta', () => {
    const withHub = (hubJson: unknown) => ({ ...jsons({}), 'hub-ui': hubJson });
    expect(() => peerRangeFindings(PACKAGES, withHub({ peerDependencies: null }), manifest))
      .toThrow(/hub-ui peerDependencies must be an object/);
    expect(() => peerRangeFindings(PACKAGES, withHub({ peerDependencies: [] }), manifest))
      .toThrow(/hub-ui peerDependencies must be an object/);
    expect(() => peerRangeFindings(PACKAGES, withHub({ peerDependencies: { react: 19 } }), manifest))
      .toThrow(/hub-ui peerDependencies\.react must be a string/);
    expect(() => peerRangeFindings(PACKAGES, withHub({ peerDependenciesMeta: [] }), manifest))
      .toThrow(/hub-ui peerDependenciesMeta must be an object/);
    expect(() => peerRangeFindings(PACKAGES, withHub({ peerDependenciesMeta: { '@inspectorhub/field-ui': null } }), manifest))
      .toThrow(/peerDependenciesMeta\.@inspectorhub\/field-ui must be an object/);
    expect(() => peerRangeFindings(PACKAGES, withHub({ peerDependenciesMeta: { '@inspectorhub/field-ui': { optional: 'yes' } } }), manifest))
      .toThrow(/peerDependenciesMeta\.@inspectorhub\/field-ui\.optional must be a boolean/);
    expect(() => peerRangeFindings(PACKAGES, withHub(new Date()), manifest))
      .toThrow(/hub-ui package\.json must be an object/);
  });

  it('holds on the real tree: no internal sibling peer edges remain', () => {
    const realManifest = readJson('.release-please-manifest.json');
    const realJsons: Record<string, unknown> = {};
    for (const pkg of Object.values(PACKAGES) as Array<{ slug: string; dir: string }>) {
      realJsons[pkg.slug] = readJson(join(pkg.dir, 'package.json'));
    }
    const { checked, findings } = peerRangeFindings(PACKAGES, realJsons, realManifest);
    expect(checked).toBe(0);
    expect(findings).toEqual([]);
  });
});
