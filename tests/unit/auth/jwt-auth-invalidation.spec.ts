/**
 * jwt-auth actually REJECTS a token whose session-invalidation marker is newer
 * than its iat — not just that the marker read is wired (the memo-wiring spec
 * covers that). Uses a real D1 binding and a real signed JWT so a harness that
 * returns 200 for every token cannot pass.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { OpenAPIHono } from '@hono/zod-openapi';
import { createTestDb, setupSchema } from '../db';
import { toD1Binding } from '../helpers/d1-binding';
import { drizzle } from 'drizzle-orm/d1';
import { makeExecutionContext } from '../helpers/exec-ctx';
import { buildKeyring, signJwt } from '../../../server/lib/jwt-keyring';
import { jwtAuthMiddleware } from '../../../server/lib/middleware/jwt-auth';
import { AppError } from '../../../server/lib/errors';
import { users, tenants, sessionInvalidations } from '../../../server/lib/db/schema';
import type { HonoConfig } from '../../../server/types/hono';

const TENANT = '00000000-0000-4000-8000-0000000000aa';
const USER = '00000000-0000-4000-8000-0000000000bb';

describe('jwt-auth session invalidation', () => {
    let env: HonoConfig['Bindings'];
    let keyring: Awaited<ReturnType<typeof buildKeyring>>;

    // One keypair per test, both PEMs from the SAME pair.
    async function keypair() {
        const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
        const toPem = (buf: ArrayBuffer, label: string) => {
            const b64 = btoa(String.fromCharCode(...new Uint8Array(buf)));
            return `-----BEGIN ${label}-----\n${b64.match(/.{1,64}/g)?.join('\n') ?? b64}\n-----END ${label}-----`;
        };
        return {
            privatePem: toPem(await crypto.subtle.exportKey('pkcs8', pair.privateKey) as ArrayBuffer, 'PRIVATE KEY'),
            publicPem: toPem(await crypto.subtle.exportKey('spki', pair.publicKey) as ArrayBuffer, 'PUBLIC KEY'),
        };
    }

    beforeEach(async () => {
        const { sqlite } = createTestDb();
        await setupSchema(sqlite);
        const DB = toD1Binding(sqlite);
        const db = drizzle(DB);
        await db.insert(tenants).values({
            id: TENANT, slug: 'jwt-invalidation', status: 'active', deploymentMode: 'shared', tier: 'free', createdAt: new Date(),
        });
        await db.insert(users).values({
            id: USER, tenantId: TENANT, email: 'i@example.com', passwordHash: 'x',
            role: 'inspector', createdAt: new Date(),
        });
        const kp = await keypair();
        env = {
            DB, JWT_CURRENT_KID: 'v1', JWT_SECRET: 'jwt-secret-for-invalidation-tests',
            JWT_PRIVATE_KEY_V1: kp.privatePem, JWT_PUBLIC_KEY_V1: kp.publicPem,
        } as unknown as HonoConfig['Bindings'];
        keyring = await buildKeyring(env as unknown as Record<string, string | undefined>);
    });

    const app = new OpenAPIHono<HonoConfig>();
    app.use('*', async (c, next) => {
        c.set('keyringPromise', Promise.resolve(keyring) as HonoConfig['Variables']['keyringPromise']);
        c.set('profile', { mode: 'saas' } as HonoConfig['Variables']['profile']);
        await next();
    });
    app.use('*', jwtAuthMiddleware);
    app.get('/api/ping', (c) => c.json({ ok: true }));
    app.onError((err, c) => {
        if (err instanceof AppError) return c.json({ error: err.message }, err.status as never);
        return c.json({ error: 'internal' }, 500);
    });

    async function call(iat: number) {
        const token = await signJwt({
            sub: USER, iat, exp: iat + 3600, 'custom:tenantId': TENANT, 'custom:userRole': 'inspector',
        }, keyring);
        const exec = makeExecutionContext();
        return app.request('/api/ping', { headers: { authorization: `Bearer ${token}` } }, env, exec.ctx);
    }

    it('allows a token when no marker exists', async () => {
        const now = Math.floor(Date.now() / 1000);
        expect((await call(now)).status).toBe(200);
    });

    it('rejects a token issued before the marker (401)', async () => {
        const now = Math.floor(Date.now() / 1000);
        const db = drizzle(env.DB as D1Database);
        await db.insert(sessionInvalidations).values({
            subject: USER, invalidatedAt: now, reason: 'password_change', createdAt: now,
        });
        expect((await call(now - 100)).status).toBe(401);
    });

    it('rejects a token minted in the same second as the marker (<=)', async () => {
        const now = Math.floor(Date.now() / 1000);
        const db = drizzle(env.DB as D1Database);
        await db.insert(sessionInvalidations).values({
            subject: USER, invalidatedAt: now, reason: 'password_change', createdAt: now,
        });
        expect((await call(now)).status).toBe(401);
    });
});
