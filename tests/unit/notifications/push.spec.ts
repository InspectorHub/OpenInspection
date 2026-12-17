import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb, setupSchema } from '../db';
import * as schema from '../../../server/lib/db/schema';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { resolvePushConfig, type PushConfig } from '../../../server/services/push/config';
import { pushContent, fcmMessage, apnsPayload } from '../../../server/services/push/payload';
import { registerPushDevice, unregisterPushDevice, MAX_DEVICES_PER_USER } from '../../../server/services/push/devices';
import {
    deliverPushForNotification, sweepDuePush, hasDuePush,
} from '../../../server/services/push/deliver';
import { resetApnsJwtCache } from '../../../server/services/push/api-base';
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
    return `-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----`;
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
        const config = resolvePushConfig({
            PUSH_FCM_SERVICE_ACCOUNT: JSON.stringify({
                client_email: 'push@example.test', private_key: 'pem', project_id: 'proj-1',
            }),
        });
        expect(config.fcm?.projectId).toBe('proj-1');
    });

    it('keeps Android off when the service account names no project', () => {
        const config = resolvePushConfig({
            PUSH_FCM_SERVICE_ACCOUNT: JSON.stringify({
                client_email: 'push@example.test', private_key: 'pem',
            }),
        });
        expect(config.fcm).toBeNull();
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
