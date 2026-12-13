// @ts-expect-error -- plain .mjs helper, no types alongside it (same as other tooling specs).
import * as mod from '../../../scripts/lib/cloudflare-patch.mjs';
import { describe, it, expect } from 'vitest';

const patchWranglerConfig = mod.patchWranglerConfig as (
    toml: string,
    config: { dbName: string; d1Id: string; kvId: string; oauthKvId: string; workerName: string; bucketName: string },
) => string;

const TEMPLATE = `{
  "name": "openinspection",
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "openinspection-db",
      "database_id": "00000000-0000-0000-0000-000000000000",
      "migrations_dir": "migrations"
    }
  ],
  "kv_namespaces": [
    { "binding": "TENANT_CACHE", "id": "00000000000000000000000000000000" },
    { "binding": "OAUTH_KV", "id": "00000000000000000000000000000001" }
  ],
  "r2_buckets": [
    { "binding": "PHOTOS", "bucket_name": "openinspection-photos" }
  ]
}`;

const CFG = {
    dbName: 'fixture-custom-db',
    d1Id: '11111111-2222-4333-8444-555555555555',
    kvId: '22222222333344445555666677778888',
    oauthKvId: '33333333444455556666777788889999',
    workerName: 'fixture-worker',
    bucketName: 'fixture-custom-photos',
};

describe('patchWranglerConfig — custom names (the setup bug)', () => {
    const out = patchWranglerConfig(TEMPLATE, CFG);

    it('patches the top-level worker name', () => {
        expect(out).toContain('"name": "fixture-worker"');
        expect(out).not.toMatch(/^\s*"name": "openinspection",/m);
    });

    it('patches database_name (not just database_id)', () => {
        expect(out).toContain('"database_name": "fixture-custom-db"');
        expect(out).not.toContain('"database_name": "openinspection-db"');
    });

    it('patches database_id', () => {
        expect(out).toContain(`"database_id": "${CFG.d1Id}"`);
        expect(out).not.toContain('00000000-0000-0000-0000-000000000000');
    });

    it('patches TENANT_CACHE id', () => {
        expect(out).toContain(`{ "binding": "TENANT_CACHE", "id": "${CFG.kvId}" }`);
    });

    it('patches OAUTH_KV id (previously always left as a placeholder)', () => {
        expect(out).toContain(`{ "binding": "OAUTH_KV", "id": "${CFG.oauthKvId}" }`);
        expect(out).not.toContain('00000000000000000000000000000001');
    });

    it('does not swap TENANT_CACHE and OAUTH_KV ids', () => {
        const tenant = out.match(/"binding": "TENANT_CACHE", "id": "([^"]+)"/)?.[1];
        const oauth = out.match(/"binding": "OAUTH_KV", "id": "([^"]+)"/)?.[1];
        expect(tenant).toBe(CFG.kvId);
        expect(oauth).toBe(CFG.oauthKvId);
    });

    it('patches the PHOTOS bucket name', () => {
        expect(out).toContain(`"bucket_name": "${CFG.bucketName}"`);
        expect(out).not.toContain('"bucket_name": "openinspection-photos"');
    });

    it('leaves workflow / DO / rate-limiter names untouched', () => {
        // Only the top-level name should change; nested `name` fields are not
        // worker names. The template has none, but adding one proves the regex
        // does not greedily rewrite them.
        const withNested = TEMPLATE.replace('"migrations_dir"', '"name": "sign-completion-workflow",\n      "migrations_dir"');
        const patched = patchWranglerConfig(withNested, CFG);
        expect(patched).toContain('"name": "sign-completion-workflow"');
        expect(patched).toContain('"name": "fixture-worker"');
    });
});

describe('patchWranglerConfig — fallback paths and safety', () => {
    it('does not write the D1 id into SINGLE_TENANT_ID when the DB binding is missing', () => {
        const bad = TEMPLATE.replace('"binding": "DB",\n      ', ''); // break the DB binding name
        const out = patchWranglerConfig(bad, CFG);
        expect(out).not.toContain(`"SINGLE_TENANT_ID": "${CFG.d1Id}"`);
        expect(out).toContain(`"database_id": "${CFG.d1Id}"`);
    });

    it('inserts values containing $& / $1 literally (no replacement-pattern pollution)', () => {
        const tricky = { ...CFG, workerName: 'a$&b', dbName: 'db$1', oauthKvId: 'x$&y' };
        const out = patchWranglerConfig(TEMPLATE, tricky);
        expect(out).toContain('"name": "a$&b"');
        expect(out).toContain('"database_name": "db$1"');
        expect(out).toContain('"id": "x$&y"');
    });

    it('does not swap the two KV ids when binding blocks are reordered', () => {
        const reordered = TEMPLATE.replace(
            '{ "binding": "TENANT_CACHE", "id": "00000000000000000000000000000000" },\n    { "binding": "OAUTH_KV", "id": "00000000000000000000000000000001" }',
            '{ "binding": "OAUTH_KV", "id": "00000000000000000000000000000001" },\n    { "binding": "TENANT_CACHE", "id": "00000000000000000000000000000000" }',
        );
        const out = patchWranglerConfig(reordered, CFG);
        expect(out.match(/"binding": "TENANT_CACHE", "id": "([^"]+)"/)?.[1]).toBe(CFG.kvId);
        expect(out.match(/"binding": "OAUTH_KV", "id": "([^"]+)"/)?.[1]).toBe(CFG.oauthKvId);
    });

    it('fallback patches by binding name even when the array is reordered', () => {
        // Break the normal binding-block match (extra wrapper text) so the
        // by-name array fallback is exercised; reverse the array order too.
        const broken = TEMPLATE.replace(
            '{ "binding": "TENANT_CACHE", "id": "00000000000000000000000000000000" },\n    { "binding": "OAUTH_KV", "id": "00000000000000000000000000000001" }',
            '{ "id": "00000000000000000000000000000000", "binding": "TENANT_CACHE" },\n    { "id": "00000000000000000000000000000001", "binding": "OAUTH_KV" }',
        );
        const out = patchWranglerConfig(broken, CFG);
        // id-before-binding objects: assert each object block carries the right id.
        const tenantObj = out.match(/\{[^{}]*"binding"\s*:\s*"TENANT_CACHE"[^{}]*\}/)?.[0] ?? '';
        const oauthObj = out.match(/\{[^{}]*"binding"\s*:\s*"OAUTH_KV"[^{}]*\}/)?.[0] ?? '';
        expect(tenantObj).toContain(`"id": "${CFG.kvId}"`);
        expect(oauthObj).toContain(`"id": "${CFG.oauthKvId}"`);
    });

    it('leaves queue names untouched (account-shared, deliberately not per-deployment)', () => {
        const withQueues = TEMPLATE.replace('"r2_buckets"', '"queues": { "producers": [{ "queue": "openinspection-cron", "binding": "CRON_QUEUE" }] },\n  "r2_buckets"');
        const out = patchWranglerConfig(withQueues, CFG);
        expect(out).toContain('"queue": "openinspection-cron"');
    });
});

describe('patchWranglerConfig — default names', () => {
    const defaultCfg = {
        dbName: 'openinspection-db',
        d1Id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        kvId: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        oauthKvId: 'cccccccccccccccccccccccccccccccc',
        workerName: 'openinspection',
        bucketName: 'openinspection-photos',
    };
    const out = patchWranglerConfig(TEMPLATE, defaultCfg);

    it('still patches all IDs even when names are unchanged', () => {
        expect(out).toContain(`"database_id": "${defaultCfg.d1Id}"`);
        expect(out).toContain(`{ "binding": "TENANT_CACHE", "id": "${defaultCfg.kvId}" }`);
        expect(out).toContain(`{ "binding": "OAUTH_KV", "id": "${defaultCfg.oauthKvId}" }`);
    });

    it('is idempotent', () => {
        expect(patchWranglerConfig(out, defaultCfg)).toBe(out);
    });
});
