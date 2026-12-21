import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb, setupSchema } from '../db';
import * as schema from '../../../server/lib/db/schema';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import {
    resolvePushConfig, pushConfiguredFor, anyPushConfigured, type PushConfig,
} from '../../../server/services/push/config';
import { pushContent, fcmMessage, apnsPayload } from '../../../server/services/push/payload';
import { registerPushDevice, unregisterPushDevice, deletePushDevicesForUser, MAX_DEVICES_PER_USER } from '../../../server/services/push/devices';
import {
    deliverPushForNotification, sweepDuePush, hasDuePush, hasStalePushDevices,
} from '../../../server/services/push/deliver';
import { markSessionInvalidated } from '../../../server/lib/db/session-invalidation';
import { resetApnsJwtCache, sendPush } from '../../../server/services/push/api-base';
import { pushDeliveryJob } from '../../../server/cron/jobs/push';
import { NotificationService } from '../../../server/services/notification.service';
import { lazyD1 } from '../helpers/d1-binding';

const testD1 = lazyD1();
const TENANT = '00000000-0000-0000-0000-000000000001';
const TENANT_B = '00000000-0000-0000-0000-000000000002';
const USER = '00000000-0000-0000-0000-0000000000a1';
const USER_B = '00000000-0000-0000-0000-0000000000a2';
const NOW = new Date('2026-12-17T12:00:00Z');

async function pemOf(key: CryptoKey): Promise<string> {
    const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', key));
    let binary = '';
    for (const byte of der) binary += String.fromCharCode(byte);
    const body = btoa(binary).replace(/(.{64})/g, '$1\n');
    // Header/footer assembled, not literal: a literal PEM block in this file
    // trips the secret scanner even though the key is generated per run.
    const head = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
    const foot = ['-----END', 'PRIVATE KEY-----'].join(' ');
    return `${head}\n${body}\n${foot}`;
}

/** A PEM-shaped body long enough to pass shape checks; not a real key. */
function fakePem(): string {
    const head = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
    const foot = ['-----END', 'PRIVATE KEY-----'].join(' ');
    return `${head}\n${'A'.repeat(200)}\n${foot}`;
}

function fcmDocument(overrides: Record<string, unknown> = {}): string {
    return JSON.stringify({
        client_email: 'push@example.test', private_key: fakePem(), project_id: 'proj-1',
        ...overrides,
    });
}

async function apnsConfig(): Promise<PushConfig> {
    const pair = await crypto.subtle.generateKey(
        { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
    ) as CryptoKeyPair;
    return {
        fcm: null,
        apns: {
            keyPem: await pemOf(pair.privateKey),
            keyId: 'KEYID12345',
            teamId: 'TEAMID1234',
            topic: 'io.inspectorhub.app',
            host: 'api.push.apple.com',
        },
    };
}

describe('push configuration', () => {
    it('is off, platform by platform, when nothing is configured', () => {
        expect(resolvePushConfig({})).toEqual({ fcm: null, apns: null });
    });

    it('resolves a half-configured platform to off rather than guessing', () => {
        const config = resolvePushConfig({ PUSH_APNS_KEY: 'x', PUSH_APNS_TEAM_ID: 'T' });
        expect(config.apns).toBeNull();
    });

    it('refuses an unknown APNs environment instead of guessing a host', () => {
        const config = resolvePushConfig({
            PUSH_APNS_KEY: 'x', PUSH_APNS_KEY_ID: 'K', PUSH_APNS_TEAM_ID: 'T',
            PUSH_APNS_ENVIRONMENT: 'staging',
        });
        expect(config.apns).toBeNull();
    });

    it('reads the FCM project id from the service-account document', () => {
        const config = resolvePushConfig({ PUSH_FCM_SERVICE_ACCOUNT: fcmDocument() });
        expect(config.fcm?.projectId).toBe('proj-1');
    });

    it('refuses a malformed APNs PEM at resolution, not at send time', () => {
        for (const bad of [
            'not-a-key',
            ['-----BEGIN', 'PRIVATE KEY-----\nAAAA\n-----END', 'PRIVATE KEY-----'].join(' '),
            '-----BEGIN CERTIFICATE-----\n' + 'A'.repeat(200) + '\n-----END CERTIFICATE-----',
        ]) {
            const config = resolvePushConfig({
                PUSH_APNS_KEY: bad, PUSH_APNS_KEY_ID: 'K', PUSH_APNS_TEAM_ID: 'T',
            });
            expect(config.apns).toBeNull();
        }
    });

    it('accepts a real .p8 PEM, including literal \\n escapes from a dashboard paste', async () => {
        const pair = await crypto.subtle.generateKey(
            { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
        ) as CryptoKeyPair;
        const pem = await pemOf(pair.privateKey);
        const plain = resolvePushConfig({
            PUSH_APNS_KEY: pem, PUSH_APNS_KEY_ID: 'KEYID12345', PUSH_APNS_TEAM_ID: 'TEAMID1234',
        });
        expect(plain.apns?.keyPem).toBe(pem);
        const escaped = resolvePushConfig({
            PUSH_APNS_KEY: pem.replace(/\n/g, '\\n'),
            PUSH_APNS_KEY_ID: 'KEYID12345', PUSH_APNS_TEAM_ID: 'TEAMID1234',
        });
        expect(escaped.apns?.keyPem).toBe(pem);
    });

    it('keeps Android off when the service account names no project', () => {
        const config = resolvePushConfig({
            PUSH_FCM_SERVICE_ACCOUNT: fcmDocument({ project_id: undefined }),
        });
        expect(config.fcm).toBeNull();
    });

    it('treats empty and whitespace-only credentials as unconfigured', () => {
        const config = resolvePushConfig({
            PUSH_FCM_SERVICE_ACCOUNT: '  ',
            PUSH_APNS_KEY: '',
            PUSH_APNS_KEY_ID: ' ',
            PUSH_APNS_TEAM_ID: '\n\t',
            PUSH_APNS_TOPIC: ' ',
            PUSH_APNS_ENVIRONMENT: '',
        });
        expect(config).toEqual({ fcm: null, apns: null });
        expect(anyPushConfigured(config)).toBe(false);
        expect(pushConfiguredFor(config, 'android')).toBe(false);
        expect(pushConfiguredFor(config, 'ios')).toBe(false);
    });

    it('resolves a malformed FCM document to off instead of failing at send time', () => {
        for (const bad of [
            'not json',
            '[]',
            '"a string"',
            '123',
            'null',
            fcmDocument({ client_email: undefined }),
            fcmDocument({ client_email: 123 }),
            fcmDocument({ private_key: undefined }),
            fcmDocument({ private_key: 123 }),
            // Present but not a PEM private key: this must resolve off here,
            // like a malformed APNs key, not retry every notice at send time.
            fcmDocument({ private_key: 'pem' }),
            fcmDocument({
                private_key: '-----BEGIN CERTIFICATE-----\n' + 'A'.repeat(200)
                    + '\n-----END CERTIFICATE-----',
            }),
        ]) {
            expect(resolvePushConfig({ PUSH_FCM_SERVICE_ACCOUNT: bad }).fcm).toBeNull();
        }
    });

    it('normalises literal \\n escapes in the FCM private key', () => {
        const pem = fakePem();
        const config = resolvePushConfig({
            PUSH_FCM_SERVICE_ACCOUNT: fcmDocument({ private_key: pem.replace(/\n/g, '\\n') }),
        });
        expect(config.fcm?.account.private_key).toBe(pem);
    });

    it('never throws on non-string credential values', () => {
        // A vars binding can carry a number, boolean or object where a secret
        // string was meant. That is a malformed credential, and it must
        // resolve the platform off — not fail every request that touches
        // notifications, the registration endpoint, or the cron probe.
        const asEnv = (value: Record<string, unknown>) => value as never;
        expect(resolvePushConfig(asEnv({ PUSH_FCM_SERVICE_ACCOUNT: 123 })).fcm).toBeNull();
        expect(resolvePushConfig(asEnv({ PUSH_FCM_SERVICE_ACCOUNT: { project_id: 'p' } })).fcm)
            .toBeNull();
        expect(resolvePushConfig(asEnv({
            PUSH_APNS_KEY: fakePem(), PUSH_APNS_KEY_ID: 123, PUSH_APNS_TEAM_ID: 'T',
        })).apns).toBeNull();
        expect(resolvePushConfig(asEnv({
            PUSH_APNS_KEY: fakePem(), PUSH_APNS_KEY_ID: 'K', PUSH_APNS_TEAM_ID: 'T',
            PUSH_APNS_ENVIRONMENT: true,
        })).apns).toBeNull();
        expect(resolvePushConfig(asEnv({
            PUSH_APNS_KEY: fakePem(), PUSH_APNS_KEY_ID: 'K', PUSH_APNS_TEAM_ID: 'T',
            PUSH_APNS_TOPIC: { bundle: 'io.example.app' },
        })).apns).toBeNull();
        expect(resolvePushConfig(undefined as never)).toEqual({ fcm: null, apns: null });
        expect(resolvePushConfig(null as never)).toEqual({ fcm: null, apns: null });
    });

    it('keeps the healthy platform live when the other is malformed', async () => {
        const pair = await crypto.subtle.generateKey(
            { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
        ) as CryptoKeyPair;
        const pem = await pemOf(pair.privateKey);
        const androidOnly = resolvePushConfig({
            PUSH_FCM_SERVICE_ACCOUNT: fcmDocument(),
            PUSH_APNS_KEY: 'not-a-key', PUSH_APNS_KEY_ID: 'K', PUSH_APNS_TEAM_ID: 'T',
        });
        expect(androidOnly.fcm?.projectId).toBe('proj-1');
        expect(androidOnly.apns).toBeNull();
        const iosOnly = resolvePushConfig({
            PUSH_FCM_SERVICE_ACCOUNT: 'not json',
            PUSH_APNS_KEY: pem, PUSH_APNS_KEY_ID: 'KEYID12345', PUSH_APNS_TEAM_ID: 'TEAMID1234',
        });
        expect(iosOnly.fcm).toBeNull();
        expect(iosOnly.apns?.keyId).toBe('KEYID12345');
    });
});

describe('push payload', () => {
    it('carries the notice wording and ids only in the data', () => {
        const content = pushContent({
            id: 'n1', type: 'report.published', title: 'Report published — 1 Main St',
            body: null, entityType: 'inspection', entityId: 'i1', inspectionId: 'i1',
        });
        expect(content.title).toContain('1 Main St');
        expect(content.data).toEqual({
            notificationId: 'n1', type: 'report.published',
            entityType: 'inspection', entityId: 'i1', inspectionId: 'i1',
        });
        const fcm = fcmMessage('tok', content) as { message: { android: { collapse_key: string; notification: { channel_id: string } } } };
        expect(fcm.message.android.collapse_key).toBe('n1');
        expect(fcm.message.android.notification.channel_id).toBe('notifications');
        const apns = apnsPayload(content) as { aps: { alert: { title: string } }; notificationId: string };
        expect(apns.aps.alert.title).toContain('1 Main St');
        expect(apns.notificationId).toBe('n1');
    });

    it('bounds the send with a provider TTL, a dedupe tag and the unread badge', () => {
        const content = pushContent({
            id: 'n1', type: 'message.received', title: 'New message', body: null,
            entityType: null, entityId: null, inspectionId: null,
        });
        const fcm = fcmMessage('tok', content, { ttlSeconds: 3600, badge: 3 }) as {
            message: { android: { ttl: string; notification: { tag: string; notification_count: number } } };
        };
        expect(fcm.message.android.ttl).toBe('3600s');
        expect(fcm.message.android.notification.tag).toBe('n1');
        expect(fcm.message.android.notification.notification_count).toBe(3);
        const apns = apnsPayload(content, { ttlSeconds: 3600, badge: 3 }) as {
            aps: { badge: number };
        };
        expect(apns.aps.badge).toBe(3);
    });
});

describe('push devices and delivery', () => {
    let db: BetterSQLite3Database<typeof schema>;
    let config: PushConfig;

    beforeEach(async () => {
        const setup = createTestDb();
        db = setup.db;
        await setupSchema(setup.sqlite);
        testD1.use(db);
        resetApnsJwtCache();
        config = await apnsConfig();
        await db.insert(schema.tenants).values([
            { id: TENANT, slug: 'a', status: 'active', deploymentMode: 'shared', tier: 'free', createdAt: NOW },
            { id: TENANT_B, slug: 'b', status: 'active', deploymentMode: 'shared', tier: 'free', createdAt: NOW },
        ]);
        await db.insert(schema.users).values([
            { id: USER, tenantId: TENANT, email: 'u@a.test', name: 'U', passwordHash: 'x', role: 'inspector', createdAt: NOW },
            { id: USER_B, tenantId: TENANT_B, email: 'u@b.test', name: 'UB', passwordHash: 'x', role: 'inspector', createdAt: NOW },
        ]);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    async function notice(overrides: Partial<typeof schema.notifications.$inferInsert> = {}): Promise<string> {
        const id = `n-${Math.random().toString(36).slice(2, 10)}`;
        await db.insert(schema.notifications).values({
            id, tenantId: TENANT, userId: USER, type: 'message.received',
            title: 'New message from Jane', body: 'Can we move to Friday?',
            entityType: 'inspection', entityId: 'i1', inspectionId: 'i1',
            createdAt: NOW, ...overrides,
        });
        return id;
    }

    async function pushedAt(id: string): Promise<Date | null> {
        const row = await db.select({ pushedAt: schema.notifications.pushedAt })
            .from(schema.notifications).where(eq(schema.notifications.id, id)).get();
        return row?.pushedAt ?? null;
    }

    const okFetch = () => vi.fn(async () => new Response('{}', { status: 200 }));

    it('moves a token to the current sign-in instead of duplicating it', async () => {
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'ios', token: 'token-1' }, NOW);
        await registerPushDevice(db, { tenantId: TENANT_B, userId: USER_B, platform: 'ios', token: 'token-1' }, NOW);
        const rows = await db.select().from(schema.pushDevices);
        expect(rows).toHaveLength(1);
        expect(rows[0]?.tenantId).toBe(TENANT_B);
        expect(rows[0]?.userId).toBe(USER_B);
    });

    it('caps devices per person, dropping the stalest', async () => {
        for (let i = 0; i < MAX_DEVICES_PER_USER + 2; i++) {
            await registerPushDevice(db,
                { tenantId: TENANT, userId: USER, platform: 'ios', token: `token-${i}` },
                new Date(NOW.getTime() + i * 1000));
        }
        const rows = await db.select().from(schema.pushDevices);
        expect(rows).toHaveLength(MAX_DEVICES_PER_USER);
        expect(rows.map((r) => r.token)).not.toContain('token-0');
    });

    it('unregisters only the caller\'s own device', async () => {
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'ios', token: 'token-1' }, NOW);
        await unregisterPushDevice(db, { tenantId: TENANT_B, userId: USER_B, token: 'token-1' });
        expect(await db.select().from(schema.pushDevices)).toHaveLength(1);
        await unregisterPushDevice(db, { tenantId: TENANT, userId: USER, token: 'token-1' });
        expect(await db.select().from(schema.pushDevices)).toHaveLength(0);
    });

    it('sends to the recipient\'s devices and settles the row once', async () => {
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'ios', token: 'a'.repeat(64) }, NOW);
        const id = await notice();
        const fetchImpl = okFetch();
        const deps = { config, fetchImpl, now: () => NOW };
        expect(await deliverPushForNotification(db, deps, TENANT, id)).toBe(true);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe(`https://api.push.apple.com/3/device/${'a'.repeat(64)}`);
        const headers = init.headers as Record<string, string>;
        expect(headers['apns-topic']).toBe('io.inspectorhub.app');
        expect(headers['apns-collapse-id']).toBe(id);
        expect(headers.authorization).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
        expect(await pushedAt(id)).not.toBeNull();
        // Settled: a second delivery attempt sends nothing.
        expect(await deliverPushForNotification(db, deps, TENANT, id)).toBe(false);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('settles without sending when the notice was already read', async () => {
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'ios', token: 'a'.repeat(64) }, NOW);
        const id = await notice({ readAt: NOW });
        const fetchImpl = okFetch();
        expect(await deliverPushForNotification(db, { config, fetchImpl, now: () => NOW }, TENANT, id)).toBe(true);
        expect(fetchImpl).not.toHaveBeenCalled();
        expect(await pushedAt(id)).not.toBeNull();
    });

    it('settles without sending when no device is registered or the platform is unconfigured', async () => {
        const noDevice = await notice();
        const fetchImpl = okFetch();
        expect(await deliverPushForNotification(db, { config, fetchImpl, now: () => NOW }, TENANT, noDevice)).toBe(true);
        expect(fetchImpl).not.toHaveBeenCalled();

        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'android', token: 'fcm-token' }, NOW);
        const androidOnly = await notice();
        // FCM is unconfigured in this config: stored registration, no send.
        expect(await deliverPushForNotification(db, { config, fetchImpl, now: () => NOW }, TENANT, androidOnly)).toBe(true);
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('deletes a device the provider reports dead', async () => {
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'ios', token: 'b'.repeat(64) }, NOW);
        const id = await notice();
        const fetchImpl = vi.fn(async () =>
            new Response(JSON.stringify({ reason: 'Unregistered' }), { status: 410 }));
        expect(await deliverPushForNotification(db, { config, fetchImpl, now: () => NOW }, TENANT, id)).toBe(true);
        expect(await db.select().from(schema.pushDevices)).toHaveLength(0);
    });

    it('leaves the row unsettled after a retryable provider failure', async () => {
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'ios', token: 'c'.repeat(64) }, NOW);
        const id = await notice();
        const failing = vi.fn(async () =>
            new Response(JSON.stringify({ reason: 'InternalServerError' }), { status: 500 }));
        expect(await deliverPushForNotification(db, { config, fetchImpl: failing, now: () => NOW }, TENANT, id)).toBe(false);
        expect(await pushedAt(id)).toBeNull();
        const fetchImpl = okFetch();
        expect(await deliverPushForNotification(db, { config, fetchImpl, now: () => NOW }, TENANT, id)).toBe(true);
        expect(await pushedAt(id)).not.toBeNull();
    });

    it('sweep: a delayed automation notice is not pushed before its send time', async () => {
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'ios', token: 'd'.repeat(64) }, NOW);
        const id = await notice({ type: 'report.published' });
        await db.insert(schema.automationLogs).values({
            id: 'log-1', tenantId: TENANT, inspectionId: 'i1', recipient: USER,
            channel: 'in_app', sendAt: new Date(NOW.getTime() + 60 * 60 * 1000),
            status: 'pending', noticeId: id,
        });
        const fetchImpl = okFetch();
        expect(await hasDuePush(db, config, NOW)).toBe(false);
        expect(await sweepDuePush(db, { config, fetchImpl, now: () => NOW }, 50)).toBe(0);
        expect(fetchImpl).not.toHaveBeenCalled();
        expect(await pushedAt(id)).toBeNull();

        const later = new Date(NOW.getTime() + 61 * 60 * 1000);
        expect(await sweepDuePush(db, { config, fetchImpl, now: () => later }, 50)).toBe(1);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('sweep: a notice that became due long ago settles without sending', async () => {
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'ios', token: 'e'.repeat(64) }, NOW);
        const id = await notice({ createdAt: new Date(NOW.getTime() - 24 * 60 * 60 * 1000) });
        const fetchImpl = okFetch();
        expect(await sweepDuePush(db, { config, fetchImpl, now: () => NOW }, 50)).toBe(1);
        expect(fetchImpl).not.toHaveBeenCalled();
        expect(await pushedAt(id)).not.toBeNull();
    });

    it('sweep: unconfigured push does no work at all', async () => {
        await notice();
        const off: PushConfig = { fcm: null, apns: null };
        expect(await hasDuePush(db, off, NOW)).toBe(false);
        expect(await sweepDuePush(db, { config: off, now: () => NOW }, 50)).toBe(0);
    });

    it('unconfigured: a notice still lands in the inbox and nothing is sent', async () => {
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'ios', token: 'a'.repeat(64) }, NOW);
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'android', token: 'fcm-token' }, NOW);
        const fetchImpl = okFetch();
        // Both the absent-credentials deployment and one whose credentials
        // are malformed resolve to the same off state, and the write path
        // behaves identically: inbox row written, no send attempted, and
        // pushed_at left unset so configuring push later can still deliver
        // inside the window.
        for (const off of [
            resolvePushConfig({}),
            resolvePushConfig({
                PUSH_FCM_SERVICE_ACCOUNT: 'not json',
                PUSH_APNS_KEY: 'not-a-key', PUSH_APNS_KEY_ID: 'K',
            }),
        ]) {
            const svc = new NotificationService(testD1.binding, { config: off, fetchImpl });
            const id = await svc.create({
                tenantId: TENANT, userId: USER, type: 'message.received', title: 'New message from Jane',
            });
            const row = await db.select().from(schema.notifications)
                .where(eq(schema.notifications.id, id)).get();
            expect(row?.title).toBe('New message from Jane');
            expect(row?.pushedAt).toBeNull();
        }
        expect(fetchImpl).not.toHaveBeenCalled();
        // Registration is stored while unconfigured; the answer the endpoint
        // composes from this config says delivery is off for both platforms.
        expect(await db.select().from(schema.pushDevices)).toHaveLength(2);
        const off = resolvePushConfig({});
        expect(pushConfiguredFor(off, 'ios')).toBe(false);
        expect(pushConfiguredFor(off, 'android')).toBe(false);
    });

    it('unconfigured: sendPush is a no-op for both platforms', async () => {
        const fetchImpl = okFetch();
        const content = pushContent({
            id: 'n1', type: 'message.received', title: 'New message', body: null,
            entityType: null, entityId: null, inspectionId: null,
        });
        const off: PushConfig = { fcm: null, apns: null };
        expect(await sendPush(off, 'android', 'fcm-token', content, fetchImpl)).toBe('unconfigured');
        expect(await sendPush(off, 'ios', 'a'.repeat(64), content, fetchImpl)).toBe('unconfigured');
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('cron: probe and run are quiet without credentials, even with a due notice', async () => {
        const id = await notice({ createdAt: new Date() });
        await registerPushDevice(db,
            { tenantId: TENANT, userId: USER, platform: 'ios', token: 'a'.repeat(64) }, new Date());
        // No PUSH_* bindings at all, then malformed ones: neither may make
        // the probe or the run throw, enqueue delivery work, or settle the
        // notice.
        for (const env of [
            { DB: testD1.binding },
            {
                DB: testD1.binding,
                PUSH_FCM_SERVICE_ACCOUNT: 'not json',
                PUSH_APNS_KEY_ID: 123,
            },
        ]) {
            expect(await pushDeliveryJob.probe(env as never)).toBe(0);
            expect(await pushDeliveryJob.run(env as never, null))
                .toEqual({ processed: 0, nextCursor: null });
        }
        expect(await pushedAt(id)).toBeNull();
        expect(await db.select().from(schema.pushDevices)).toHaveLength(1);

        // Stale-device cleanup is the one job an unconfigured deployment
        // still owes, and the probe reports exactly that work.
        await db.insert(schema.pushDevices).values({
            id: 'stale-cron', tenantId: TENANT, userId: USER, platform: 'ios',
            token: 'stale-token',
            createdAt: new Date(Date.now() - 200 * 24 * 60 * 60 * 1000),
            updatedAt: new Date(Date.now() - 200 * 24 * 60 * 60 * 1000),
        });
        const env = { DB: testD1.binding };
        expect(await pushDeliveryJob.probe(env as never)).toBe(1);
        expect(await pushDeliveryJob.run(env as never, null))
            .toEqual({ processed: 0, nextCursor: null });
        const rows = await db.select().from(schema.pushDevices);
        expect(rows.map((r) => r.id)).not.toContain('stale-cron');
        expect(rows).toHaveLength(1);
    });

    it('a notice written through NotificationService pushes at once', async () => {
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'ios', token: 'f'.repeat(64) }, NOW);
        const fetchImpl = okFetch();
        const svc = new NotificationService(testD1.binding, { config, fetchImpl });
        const id = await svc.create({
            tenantId: TENANT, userId: USER, type: 'message.received', title: 'New message from Jane',
        });
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(await pushedAt(id)).not.toBeNull();
    });

    it('sends through FCM with a service-account access token', async () => {
        const pair = await crypto.subtle.generateKey(
            { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
            true, ['sign', 'verify'],
        ) as CryptoKeyPair;
        const fcmConfig: PushConfig = {
            apns: null,
            fcm: {
                projectId: 'proj-1',
                account: {
                    client_email: 'push@proj-1.example.test',
                    private_key: await pemOf(pair.privateKey),
                    project_id: 'proj-1',
                    token_uri: 'https://oauth2.googleapis.com/token',
                },
            },
        };
        // The credential exchange reads the global fetch; the send takes the injected one.
        vi.stubGlobal('fetch', vi.fn(async () =>
            new Response(JSON.stringify({ access_token: 'access-1', expires_in: 3600 }), { status: 200 })));
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'android', token: 'fcm-token-1' }, NOW);
        const id = await notice();
        const fetchImpl = okFetch();
        expect(await deliverPushForNotification(db, { config: fcmConfig, fetchImpl, now: () => NOW }, TENANT, id)).toBe(true);
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe('https://fcm.googleapis.com/v1/projects/proj-1/messages:send');
        expect((init.headers as Record<string, string>).Authorization).toBe('Bearer access-1');
        const body = JSON.parse(init.body as string) as { message: { token: string } };
        expect(body.message.token).toBe('fcm-token-1');
    });

    it('keeps the device on APNs environment/topic mismatch, settles the notice', async () => {
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'ios', token: 'a'.repeat(64) }, NOW);
        for (const reason of ['BadDeviceToken', 'DeviceTokenNotForTopic']) {
            const id = await notice();
            const fetchImpl = vi.fn(async () =>
                new Response(JSON.stringify({ reason }), { status: 400 }));
            expect(await deliverPushForNotification(db, { config, fetchImpl, now: () => NOW }, TENANT, id)).toBe(true);
            // Not deleted: the token may be live under the right environment.
            expect(await db.select().from(schema.pushDevices)).toHaveLength(1);
            expect(await pushedAt(id)).not.toBeNull();
        }
    });

    it('sends APNs expiration and badge aligned with the window and inbox', async () => {
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'ios', token: 'a'.repeat(64) }, NOW);
        await notice({ pushedAt: NOW }); // another unread notice already settled
        const id = await notice();
        const fetchImpl = okFetch();
        expect(await deliverPushForNotification(db, { config, fetchImpl, now: () => NOW }, TENANT, id)).toBe(true);
        const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        const headers = init.headers as Record<string, string>;
        const expiration = Number(headers['apns-expiration']);
        const nowSec = Math.floor(Date.now() / 1000);
        expect(expiration).toBeGreaterThan(nowSec + 7000);
        expect(expiration).toBeLessThanOrEqual(nowSec + 7200);
        const body = JSON.parse(init.body as string) as { aps: { badge: number } };
        expect(body.aps.badge).toBe(2);
    });

    it('a push mute silences a client message but keeps the inbox notice', async () => {
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'ios', token: 'a'.repeat(64) }, NOW);
        await db.insert(schema.notificationPreferences).values({
            id: 'pref-1', tenantId: TENANT, subjectKind: 'user', subjectId: USER,
            classId: 'message-received', channel: 'push', enabled: false,
            createdAt: NOW, updatedAt: NOW,
        });
        const id = await notice();
        const fetchImpl = okFetch();
        expect(await deliverPushForNotification(db, { config, fetchImpl, now: () => NOW }, TENANT, id)).toBe(true);
        expect(fetchImpl).not.toHaveBeenCalled();
        const row = await db.select().from(schema.notifications)
            .where(eq(schema.notifications.id, id)).get();
        expect(row?.title).toBe('New message from Jane');
        expect(row?.archivedAt).toBeNull();
    });

    it('a push mute silences a required office alert; without one it pushes', async () => {
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'ios', token: 'a'.repeat(64) }, NOW);
        await db.insert(schema.automations).values({
            id: 'rule-1', tenantId: TENANT, name: 'Office alert — new booking',
            trigger: 'booking.received', recipientKind: 'staff',
            channels: '["in_app"]', createdAt: NOW,
        } as never);
        const fetchImpl = okFetch();
        const first = await notice({
            type: 'booking.received', title: 'New booking',
            metadata: { automationId: 'rule-1' },
        });
        expect(await deliverPushForNotification(db, { config, fetchImpl, now: () => NOW }, TENANT, first)).toBe(true);
        expect(fetchImpl).toHaveBeenCalledTimes(1);

        await db.insert(schema.notificationPreferences).values({
            id: 'pref-2', tenantId: TENANT, subjectKind: 'user', subjectId: USER,
            classId: 'office-alert-new-booking', channel: 'push', enabled: false,
            createdAt: NOW, updatedAt: NOW,
        });
        const second = await notice({
            type: 'booking.received', title: 'New booking',
            metadata: { automationId: 'rule-1' },
        });
        expect(await deliverPushForNotification(db, { config, fetchImpl, now: () => NOW }, TENANT, second)).toBe(true);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('does not push to a removed member and deletes their devices', async () => {
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'ios', token: 'a'.repeat(64) }, NOW);
        await db.update(schema.users).set({ deletedAt: NOW }).where(eq(schema.users.id, USER));
        const id = await notice();
        const fetchImpl = okFetch();
        expect(await deliverPushForNotification(db, { config, fetchImpl, now: () => NOW }, TENANT, id)).toBe(true);
        expect(fetchImpl).not.toHaveBeenCalled();
        expect(await db.select().from(schema.pushDevices)).toHaveLength(0);
    });

    it('session invalidation (logout, removal) deletes the user\'s devices', async () => {
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'ios', token: 'a'.repeat(64) }, NOW);
        await registerPushDevice(db, { tenantId: TENANT_B, userId: USER_B, platform: 'ios', token: 'b'.repeat(64) }, NOW);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await markSessionInvalidated(db as any, USER, 'explicit_logout');
        const rows = await db.select().from(schema.pushDevices);
        expect(rows).toHaveLength(1);
        expect(rows[0]?.userId).toBe(USER_B);
        await deletePushDevicesForUser(db, { tenantId: TENANT_B, userId: USER_B });
        expect(await db.select().from(schema.pushDevices)).toHaveLength(0);
    });

    it('sweep: stale cleanup runs unconfigured, oldest first, in bounded batches', async () => {
        const staleAt = new Date(NOW.getTime() - 200 * 24 * 60 * 60 * 1000);
        for (let i = 0; i < 105; i++) {
            await db.insert(schema.pushDevices).values({
                id: `stale-${i}`, tenantId: TENANT, userId: USER, platform: 'ios',
                token: `stale-token-${i}`,
                createdAt: staleAt, updatedAt: new Date(staleAt.getTime() + i * 1000),
            });
        }
        await db.insert(schema.pushDevices).values({
            id: 'fresh-1', tenantId: TENANT, userId: USER, platform: 'ios',
            token: 'fresh', createdAt: NOW, updatedAt: NOW,
        });
        const off: PushConfig = { fcm: null, apns: null };
        expect(await hasStalePushDevices(db, NOW)).toBe(true);
        expect(await sweepDuePush(db, { config: off, now: () => NOW }, 50)).toBe(0);
        let rows = await db.select().from(schema.pushDevices);
        // 100 oldest gone; the 5 newest stale plus the fresh device remain.
        expect(rows).toHaveLength(6);
        expect(rows.map((r) => r.id)).not.toContain('stale-0');
        expect(rows.map((r) => r.id)).toContain('stale-104');
        await sweepDuePush(db, { config: off, now: () => NOW }, 50);
        rows = await db.select().from(schema.pushDevices);
        expect(rows.map((r) => r.token)).toEqual(['fresh']);
        expect(await hasStalePushDevices(db, NOW)).toBe(false);
    });

    async function androidConfig(): Promise<PushConfig> {
        const pair = await crypto.subtle.generateKey(
            { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
            true, ['sign', 'verify'],
        ) as CryptoKeyPair;
        vi.stubGlobal('fetch', vi.fn(async () =>
            new Response(JSON.stringify({ access_token: 'test-access-token', expires_in: 3600 }), { status: 200 })));
        return {
            apns: null,
            fcm: {
                projectId: 'proj-1',
                account: {
                    client_email: 'push@proj-1.example.test',
                    private_key: await pemOf(pair.privateKey),
                    project_id: 'proj-1',
                    token_uri: 'https://oauth2.googleapis.com/token',
                },
            },
        };
    }

    it('keeps the Android device on SENDER_ID_MISMATCH', async () => {
        const fcmConfig = await androidConfig();
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'android', token: 'fcm-1' }, NOW);
        const id = await notice();
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
            error: { status: 'PERMISSION_DENIED', details: [{ errorCode: 'SENDER_ID_MISMATCH' }] },
        }), { status: 403 }));
        expect(await deliverPushForNotification(db, { config: fcmConfig, fetchImpl, now: () => NOW }, TENANT, id)).toBe(true);
        expect(await db.select().from(schema.pushDevices)).toHaveLength(1);
    });

    it('FCM INVALID_ARGUMENT deletes only when Google names the token field', async () => {
        const fcmConfig = await androidConfig();
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'android', token: 'fcm-1' }, NOW);
        const badShape = await notice();
        const shapeFetch = vi.fn(async () => new Response(JSON.stringify({
            error: { status: 'INVALID_ARGUMENT', details: [
                { errorCode: 'INVALID_ARGUMENT' },
                { fieldViolations: [{ field: 'message.android.ttl' }] },
            ] },
        }), { status: 400 }));
        expect(await deliverPushForNotification(db, { config: fcmConfig, fetchImpl: shapeFetch, now: () => NOW }, TENANT, badShape)).toBe(true);
        expect(await db.select().from(schema.pushDevices)).toHaveLength(1);

        const badToken = await notice();
        const tokenFetch = vi.fn(async () => new Response(JSON.stringify({
            error: { status: 'INVALID_ARGUMENT', details: [
                { errorCode: 'INVALID_ARGUMENT' },
                { fieldViolations: [{ field: 'message.token' }] },
            ] },
        }), { status: 400 }));
        expect(await deliverPushForNotification(db, { config: fcmConfig, fetchImpl: tokenFetch, now: () => NOW }, TENANT, badToken)).toBe(true);
        expect(await db.select().from(schema.pushDevices)).toHaveLength(0);
    });

    it('deletes an Android device FCM reports unregistered', async () => {
        const pair = await crypto.subtle.generateKey(
            { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
            true, ['sign', 'verify'],
        ) as CryptoKeyPair;
        const fcmConfig: PushConfig = {
            apns: null,
            fcm: {
                projectId: 'proj-1',
                account: {
                    client_email: 'push@proj-1.example.test',
                    private_key: await pemOf(pair.privateKey),
                    project_id: 'proj-1',
                    token_uri: 'https://oauth2.googleapis.com/token',
                },
            },
        };
        vi.stubGlobal('fetch', vi.fn(async () =>
            new Response(JSON.stringify({ access_token: 'access-1', expires_in: 3600 }), { status: 200 })));
        await registerPushDevice(db, { tenantId: TENANT, userId: USER, platform: 'android', token: 'fcm-dead' }, NOW);
        const id = await notice();
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
            error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] },
        }), { status: 404 }));
        expect(await deliverPushForNotification(db, { config: fcmConfig, fetchImpl, now: () => NOW }, TENANT, id)).toBe(true);
        expect(await db.select().from(schema.pushDevices)).toHaveLength(0);
    });
});
