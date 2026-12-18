// @ts-expect-error -- plain .mjs helper, no types alongside it (same as the other tooling specs).
import * as mod from '../../../scripts/deploy-migrations.mjs';
import { describe, it, expect } from 'vitest';

const parseDeployedCommit = mod.parseDeployedCommit as (b: string) => string;
const extractBookmark = mod.extractBookmark as (t: string) => string;
const checkOrdering = mod.checkOrdering as (
    pending: string[],
    deps: { introducedBy: (f: string) => string | null; isAncestor: (c: string) => boolean },
) => { pass: boolean; ok: { file: string; commit: string }[]; rejected: { file: string; reason: string }[] };
const renderPreflight = mod.renderPreflight as (a: {
    pending: string[]; deployed: string;
    ordering: { pass: boolean; rejected: { file: string; reason: string }[] };
    bookmark: string | null;
}) => string;
const matchesDeployed = mod.matchesDeployed as (seen: string, expected: string | null) => boolean;
const resolveDeployConfig = mod.resolveDeployConfig as (
    env?: Record<string, string>,
    argv?: string[],
) => {
    dbName: string; statusUrl: string; baselineKey: string;
    wranglerConfig: string; migrateCmd: string; expectDeployed: string | null;
};

describe('matchesDeployed', () => {
    it('matches a 7-char /status short SHA against the full workflow SHA', () => {
        expect(matchesDeployed('1943a24', '1943a2417ff4a1b2c3d4e5f6a7b8c9d0e1f2a3b4')).toBe(true);
    });

    it('matches case-insensitively', () => {
        expect(matchesDeployed('1943A24', '1943a2417ff4')).toBe(true);
    });

    it('rejects a genuinely different commit', () => {
        expect(matchesDeployed('aaaaaaa', '1943a2417ff4')).toBe(false);
    });

    it('accepts anything when no expectation is given', () => {
        expect(matchesDeployed('whatever', null)).toBe(true);
    });
});

describe('parseDeployedCommit', () => {
    it('reads the commit from a healthy openinspection /status body', () => {
        expect(parseDeployedCommit(JSON.stringify({ status: 'ok', app: 'openinspection-core', commit: '1943a24' })))
            .toBe('1943a24');
    });

    it('accepts the full 40-char commit now returned by /status', () => {
        const full = '1943a2417ff4a1b2c3d4e5f6a7b8c9d0e1f2a3b4';
        expect(parseDeployedCommit(JSON.stringify({
            status: 'ok', app: 'openinspection-core', commit: full, shortCommit: full.slice(0, 7),
        }))).toBe(full);
    });

    it.each([
        ['not json', 'not-json'],
        ['wrong app', JSON.stringify({ status: 'ok', app: 'portal', commit: '1943a24' })],
        ['not ok', JSON.stringify({ status: 'degraded', app: 'openinspection-core', commit: '1943a24' })],
        ['missing commit', JSON.stringify({ status: 'ok', app: 'openinspection-core' })],
        ['malformed commit', JSON.stringify({ status: 'ok', app: 'openinspection-core', commit: 'not-a-sha' })],
    ])('fails closed on %s', (_label, body) => {
        expect(() => parseDeployedCommit(body)).toThrow();
    });
});

describe('extractBookmark', () => {
    it('pulls the bookmark out of wrangler time-travel info output', () => {
        const out = "🚧 Time Traveling...\n⚠️ The current bookmark is '00002504-0000-0000-0000-abc'.\n";
        expect(extractBookmark(out)).toBe('00002504-0000-0000-0000-abc');
    });

    it('fails closed when no bookmark is present', () => {
        expect(() => extractBookmark('no bookmark here')).toThrow();
    });
});

describe('checkOrdering (SOP §3)', () => {
    const deps = (commits: Record<string, string | null>, ancestors: string[] = Object.values(commits).filter(Boolean) as string[]) => ({
        introducedBy: (f: string) => commits[f] ?? null,
        isAncestor: (c: string) => ancestors.includes(c),
    });

    it('passes when every pending migration commit is in the deployed worker', () => {
        const r = checkOrdering(['a.sql', 'b.sql'], deps({ 'a.sql': 'aaa1111', 'b.sql': 'bbb2222' }));
        expect(r.pass).toBe(true);
        expect(r.ok).toHaveLength(2);
        expect(r.rejected).toHaveLength(0);
    });

    it('rejects a migration whose introducing commit is not deployed', () => {
        const r = checkOrdering(['a.sql', 'b.sql'], deps(
            { 'a.sql': 'aaa1111', 'b.sql': 'bbb2222' },
            ['aaa1111'],
        ));
        expect(r.pass).toBe(false);
        expect(r.rejected).toHaveLength(1);
        expect(r.rejected[0].file).toBe('b.sql');
        expect(r.rejected[0].reason).toContain('not in the deployed worker');
    });

    it('rejects a migration with no introducing commit (unreadable history)', () => {
        const r = checkOrdering(['a.sql'], deps({}));
        expect(r.pass).toBe(false);
        expect(r.rejected[0].reason).toContain('no commit introduced');
    });

    it('rejects when a migration file cannot be resolved at all', () => {
        const r = checkOrdering(['a.sql'], {
            introducedBy: () => null,
            isAncestor: () => true,
        });
        expect(r.pass).toBe(false);
    });

    it('passes trivially with no pending migrations', () => {
        expect(checkOrdering([], deps({})).pass).toBe(true);
    });
});

describe('renderPreflight', () => {
    it('always shows both the pending list and the ordering verdict', () => {
        const text = renderPreflight({
            pending: ['a.sql'],
            deployed: '1943a24',
            ordering: { pass: false, rejected: [{ file: 'a.sql', reason: 'not deployed' }] },
            bookmark: 'bm-123',
        });
        expect(text).toContain('1943a24');
        expect(text).toContain('a.sql');
        expect(text).toContain('FAIL');
        expect(text).toContain('bm-123');
    });
});

describe('resolveDeployConfig', () => {
    const ENV = {
        DEPLOY_DB_NAME: 'my-inspections-db',
        DEPLOY_STATUS_URL: 'https://inspect.example.com/status',
        DEPLOY_BASELINE_KEY: 'local-d1',
        DEPLOY_WRANGLER_CONFIG: 'wrangler.local.jsonc',
        DEPLOY_MIGRATE_CMD: 'db:migrate -- remote',
    };

    it('reads the deployment config from the DEPLOY_* env vars', () => {
        expect(resolveDeployConfig(ENV, [])).toEqual({
            dbName: 'my-inspections-db',
            statusUrl: 'https://inspect.example.com/status',
            baselineKey: 'local-d1',
            wranglerConfig: 'wrangler.local.jsonc',
            migrateCmd: 'db:migrate -- remote',
            expectDeployed: null,
        });
    });

    it('lets CLI flags win over env vars and carries --expect-deployed', () => {
        const config = resolveDeployConfig(ENV, [
            '--db-name', 'other-db', '--expect-deployed', 'abc1234',
        ]);
        expect(config.dbName).toBe('other-db');
        expect(config.expectDeployed).toBe('abc1234');
    });

    it('has no built-in default: an empty env names every missing value', () => {
        expect(() => resolveDeployConfig({}, [])).toThrow(
            /missing deployment config: DEPLOY_DB_NAME \(or --db-name\), DEPLOY_STATUS_URL \(or --status-url\), DEPLOY_BASELINE_KEY \(or --baseline-key\), DEPLOY_WRANGLER_CONFIG \(or --wrangler-config\), DEPLOY_MIGRATE_CMD \(or --migrate-cmd\)/,
        );
    });

    it('treats empty-string env values as missing, not as a target', () => {
        expect(() => resolveDeployConfig({ ...ENV, DEPLOY_DB_NAME: '' }, []))
            .toThrow(/missing deployment config: DEPLOY_DB_NAME/);
    });

    it('rejects unknown arguments', () => {
        expect(() => resolveDeployConfig(ENV, ['--bogus'])).toThrow(/unknown argument: --bogus/);
    });
});
