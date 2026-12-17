import { describe, it, expect, beforeEach } from 'vitest';
import { OpenAPIHono } from '@hono/zod-openapi';
import { createTestDb, setupSchema } from '../db';
import { asScopedDbSource } from '../helpers/test-db';
import * as schema from '../../../server/lib/db/schema';
import { ScopedDB } from '../../../server/lib/db/scoped';
import { MessageService } from '../../../server/services/message.service';
import { messageThreadRoutes } from '../../../server/api/messages-threads';
import { AppError } from '../../../server/lib/errors';
import { cleanupPendingAttachments } from '../../../server/lib/media/pending-attachments';
import type { HonoConfig } from '../../../server/types/hono';
import { lazyD1 } from '../helpers/d1-binding';

const testD1 = lazyD1();
const TENANT = '00000000-0000-0000-0000-000000000001';
const OWNER = '00000000-0000-0000-0000-0000000000a1';
const CONTACT = 'contact-1';
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);

/** An in-memory R2 double with the surface the attachment routes use. */
function makeR2() {
    const objects = new Map<string, {
        bytes: Uint8Array; contentType: string; originalName: string; uploaded: Date;
    }>();
    return {
        objects,
        async put(key: string, bytes: Uint8Array, opts?: {
            httpMetadata?: { contentType?: string }; customMetadata?: { originalName?: string };
        }) {
            objects.set(key, {
                bytes,
                contentType: opts?.httpMetadata?.contentType ?? 'application/octet-stream',
                originalName: opts?.customMetadata?.originalName ?? '',
                uploaded: new Date(),
            });
        },
        async head(key: string) {
            const obj = objects.get(key);
            if (!obj) return null;
            return {
                size: obj.bytes.byteLength,
                uploaded: obj.uploaded,
                httpMetadata: { contentType: obj.contentType },
                customMetadata: { originalName: obj.originalName },
            };
        },
        async get(key: string) {
            const obj = objects.get(key);
            if (!obj) return null;
            return {
                body: new Response(obj.bytes as BodyInit).body,
                httpMetadata: { contentType: obj.contentType },
                httpEtag: '"etag"',
            };
        },
        async delete(key: string) { objects.delete(key); },
        async list() {
            return {
                objects: [...objects.entries()].map(([key, obj]) => ({ key, uploaded: obj.uploaded })),
                truncated: false,
            };
        },
    };
}

describe('contact thread attachments', () => {
    let db: ReturnType<typeof createTestDb>['db'];
    let r2: ReturnType<typeof makeR2>;
    let app: OpenAPIHono<HonoConfig>;

    beforeEach(async () => {
        const f = createTestDb();
        db = f.db;
        await setupSchema(f.sqlite);
        testD1.use(db);
        r2 = makeR2();
        await db.insert(schema.tenants).values({
            id: TENANT, slug: 'a', status: 'active', deploymentMode: 'shared', tier: 'free', createdAt: new Date(),
        });
        await db.insert(schema.users).values({
            id: OWNER, tenantId: TENANT, email: 'o@a.test', name: 'Owner', passwordHash: 'x', role: 'owner', createdAt: new Date(),
        });
        await db.insert(schema.contacts).values({
            id: CONTACT, tenantId: TENANT, type: 'client', name: 'Jane', email: 'jane@example.test', createdAt: new Date(),
        });
        const svc = new MessageService(testD1.binding);
        app = new OpenAPIHono<HonoConfig>();
        app.onError((err, c) => err instanceof AppError
            ? c.json({ success: false, error: { code: err.code, message: err.message } }, err.status)
            : c.json({ success: false, error: { message: String(err) } }, 500));
        app.use('*', async (c, next) => {
            c.set('userRole', 'owner');
            c.set('user', { sub: OWNER, role: 'owner', tenantId: TENANT } as never);
            c.set('tenantId', TENANT);
            c.set('sdb', new ScopedDB(asScopedDbSource(db), TENANT));
            c.set('services', {
                message: svc,
                email: { sendMessageNotification: async () => {}, sendContactMessageNotification: async () => {} },
            } as never);
            await next();
        });
        app.route('/api/messages', messageThreadRoutes as never);
    });

    const env = () => ({ DB: testD1.binding, PHOTOS: r2 as unknown as R2Bucket });

    async function upload(contactId = CONTACT) {
        const fd = new FormData();
        fd.append('file', new File([PDF as BlobPart], 'agreement.pdf', { type: 'application/pdf' }));
        const res = await app.request(`/api/messages/threads/${contactId}/upload`,
            { method: 'POST', body: fd }, env());
        return { status: res.status, body: await res.json() as { data?: Record<string, unknown> } };
    }

    it('uploads into the thread, sends with the descriptor, and downloads the bytes back', async () => {
        const up = await upload();
        expect(up.status).toBe(200);
        const descriptor = up.body.data as { id: string; key: string; name: string };
        expect(descriptor.key).toBe(`${TENANT}/messages/contact-${CONTACT}/${descriptor.id}.pdf`);
        expect(descriptor.name).toBe('agreement.pdf');

        const send = await app.request(`/api/messages/threads/${CONTACT}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ body: 'agreement.pdf', attachments: [descriptor] }),
        }, env());
        expect(send.status).toBe(201);

        const rows = await db.select().from(schema.inspectionMessages);
        expect(rows).toHaveLength(1);
        expect(rows[0]?.attachments?.[0]?.id).toBe(descriptor.id);
        expect(rows[0]?.inspectionId).toBeNull();

        const download = await app.request(
            `/api/messages/threads/${CONTACT}/attachments/${descriptor.id}`, {}, env());
        expect(download.status).toBe(200);
        expect(download.headers.get('content-type')).toBe('application/pdf');
        expect(new Uint8Array(await download.arrayBuffer())).toEqual(PDF);
    });

    it('refuses a descriptor naming another conversation\'s upload', async () => {
        const up = await upload();
        const descriptor = up.body.data as { id: string; key: string };
        const foreign = { ...descriptor, key: `${TENANT}/messages/contact-someone-else/${descriptor.id}.pdf` };
        const send = await app.request(`/api/messages/threads/${CONTACT}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ body: 'x', attachments: [foreign] }),
        }, env());
        expect(send.status).toBe(400);
        expect(await db.select().from(schema.inspectionMessages)).toHaveLength(0);
    });

    it('answers 404 for an upload to a missing contact and a download of a missing attachment', async () => {
        expect((await upload('no-such-contact')).status).toBe(404);
        const download = await app.request(
            `/api/messages/threads/${CONTACT}/attachments/nope`, {}, env());
        expect(download.status).toBe(404);
    });

    it('the cleanup reaps an unreferenced thread upload and keeps a referenced one', async () => {
        const sent = await upload();
        const descriptor = sent.body.data as { id: string; key: string };
        await app.request(`/api/messages/threads/${CONTACT}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ body: 'agreement.pdf', attachments: [descriptor] }),
        }, env());
        const abandoned = await upload();
        const abandonedKey = (abandoned.body.data as { key: string }).key;
        // Age both objects past the cleanup window.
        for (const obj of r2.objects.values()) obj.uploaded = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);

        const result = await cleanupPendingAttachments(
            r2 as unknown as R2Bucket, Date.now(), { pages: 5, cursor: null, db });
        expect(result.deleted).toBe(1);
        expect(r2.objects.has(abandonedKey)).toBe(false);
        expect(r2.objects.has(descriptor.key)).toBe(true);
    });
});
