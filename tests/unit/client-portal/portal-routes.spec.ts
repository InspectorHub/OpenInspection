import { describe, it, expect, beforeEach, vi } from 'vitest';
import { PortalService } from '../../../server/services/portal.service';
import { createTestDb, setupSchema } from '../db';
import { asD1Db } from '../helpers/test-db';
import * as schema from '../../../server/lib/db/schema';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';

// PortalService builds its drizzle handle via `drizzle(this.db)` (drizzle-orm/d1).
// Mock that factory to hand back the in-memory better-sqlite3 test DB, mirroring
// the harness used by portal-access.spec.ts.
import { lazyD1 } from '../helpers/d1-binding';
const testD1 = lazyD1();

import { TENANT, inspStub } from '../helpers/portal-routes-setup';

// ---------------------------------------------------------------------------
// Task 3 — portal API routes + session middleware
// ---------------------------------------------------------------------------
import { OpenAPIHono } from '@hono/zod-openapi';
import type { HonoConfig } from '../../../server/types/hono';
import { signPortalSession, signMagicLink } from '../../../server/lib/portal-session';
// eslint-disable-next-line import/order
import portalRoutes from '../../../server/api/portal';
import { PeopleService } from '../../../server/services/people.service';
import { seedRoleProfiles } from '../../../server/services/seed/seed-role-profiles';
import { hashToken } from '../../../server/lib/token-hash';
import { AppError } from '../../../server/lib/errors';
import { MockKV } from '../mocks';

const SECRET = 'test-jwt-secret';

describe('portal API', () => {
    let testDb: BetterSQLite3Database<typeof schema>;
    let sendClientPortalLogin: ReturnType<typeof vi.fn>;

    async function seedInspection(id: string, overrides: Partial<typeof schema.inspections.$inferInsert> = {}) {
        await testDb.insert(schema.inspections).values({
            id,
            tenantId: TENANT,
            propertyAddress: `${id} Main St`,
            date: '2026-06-01',
            status: 'requested',
            reportStatus: 'in_progress',
            paymentStatus: 'unpaid',
            createdAt: new Date(),
            ...overrides,
        });
    }

    // The row keeps only `token_hash`; the plaintext lives in the link. These
    // specs need the plaintext back to present it, so the fixtures remember it
    // here — the test-side stand-in for the service's `token_enc`.
    const mintedTokens = new Map<string, string>();
    async function remember(token: string): Promise<string> {
        const hash = await hashToken(token);
        mintedTokens.set(hash, token);
        return hash;
    }

    async function seedToken(inspectionId: string, recipientEmail: string, role: 'client' | 'co_client' | 'agent' = 'client', revokedAt: Date | null = null) {
        await testDb.insert(schema.inspectionAccessTokens).values({
            id: crypto.randomUUID(),
            tenantId: TENANT,
            inspectionId,
            recipientEmail,
            role,
            tokenHash: await remember(crypto.randomUUID()),
            createdAt: new Date(),
            expiresAt: null,
            revokedAt,
        });
    }

    // Minimal PortalAccessResolver stub: resolveToken reads the seeded access
    // token rows directly from the test DB (mirrors PortalAccessService.resolveToken
    // shape — returns inspectionId/tenantId/role/recipientEmail/revokedAt/expiresAt).
    function makePortalAccessStub() {
        return {
            resolveToken: async (token: string) => {
                const rows = await testDb.select().from(schema.inspectionAccessTokens);
                const presented = await hashToken(token);
                const row = rows.find((r) => r.tokenHash === presented);
                if (!row) return null;
                return {
                    id: row.id,
                    inspectionId: row.inspectionId,
                    tenantId: row.tenantId,
                    role: row.role as 'client' | 'co_client' | 'agent',
                    recipientEmail: row.recipientEmail,
                    revokedAt: row.revokedAt ? row.revokedAt.getTime() : null,
                    expiresAt: row.expiresAt ? row.expiresAt.getTime() : null,
                };
            },
            // Idempotent get-or-create stub: returns the SAME plaintext for
            // (inspection, recipient) across calls, which is what makes the
            // portal link stable. The row stores only a hash, so the plaintext
            // comes back out of `mintedTokens` here — standing in for the real
            // service's `token_enc` reconstruction.
            issueToken: async (input: { tenantId: string; inspectionId: string; recipientEmail: string }) => {
                const rows = await testDb.select().from(schema.inspectionAccessTokens);
                const row = rows.find(
                    (r) => r.inspectionId === input.inspectionId
                        && r.recipientEmail === input.recipientEmail
                        && r.revokedAt == null,
                );
                const known = row ? mintedTokens.get(row.tokenHash ?? '') : undefined;
                if (known) return known;
                const token = crypto.randomUUID();
                await testDb.insert(schema.inspectionAccessTokens).values({
                    id: crypto.randomUUID(),
                    tenantId: input.tenantId,
                    inspectionId: input.inspectionId,
                    recipientEmail: input.recipientEmail,
                    role: 'client',
                    tokenHash: await remember(token),
                    createdAt: new Date(),
                    expiresAt: null,
                    revokedAt: null,
                });
                return token;
            },
        };
    }

    function buildApp(tenantId: string | null = TENANT) {
        const portalSvc = new PortalService(testD1.binding, inspStub);
        sendClientPortalLogin = vi.fn().mockResolvedValue(undefined);
        const app = new OpenAPIHono<HonoConfig>();
        app.use('*', async (c, next) => {
            if (tenantId) {
                c.set('tenantId', tenantId);
                c.set('requestedTenantSlug', 'acme');
            }
            c.set('services', {
                portal: portalSvc,
                email: { sendClientPortalLogin },
                portalAccess: makePortalAccessStub(),
                // Hub exchange (server/api/portal.ts) now resolves the
                // self-retrieve role-key set via PeopleService instead of a
                // hard-coded ['client', 'co_client'] literal check.
                people: new PeopleService({ DB: testD1.binding }),
            } as unknown as HonoConfig['Variables']['services']);
            await next();
        });
        app.route('/api/portal', portalRoutes);
        return app;
    }

    // Seed a token and return its raw token string (needed for the exchange tests,
    // which must present the token by value).
    async function seedTokenReturning(inspectionId: string, recipientEmail: string, role: 'client' | 'co_client' | 'agent' = 'client') {
        const token = crypto.randomUUID();
        await testDb.insert(schema.inspectionAccessTokens).values({
            id: crypto.randomUUID(),
            tenantId: TENANT,
            inspectionId,
            recipientEmail,
            role,
            tokenHash: await remember(token),
            createdAt: new Date(),
            expiresAt: null,
            revokedAt: null,
        });
        return token;
    }

    // JWT_SECRET is injected via the env arg to app.request().
    function reqEnv() {
        return { DB: testD1.binding, JWT_SECRET: SECRET, APP_BASE_URL: 'https://example.test', TENANT_CACHE: new MockKV() } as unknown as HonoConfig['Bindings'];
    }

    beforeEach(async () => {
        const fix = createTestDb();
        testDb = fix.db;
        await setupSchema(fix.sqlite);
        testD1.use(testDb);
        await testDb.insert(schema.tenants).values({
            id: TENANT, slug: 'acme', status: 'active',
            deploymentMode: 'shared', tier: 'free', createdAt: new Date(),
        });
        // Both listRecipientInspections and the /exchange capability gate now
        // derive their role filter from active role profiles' selfRetrieveReport
        // capability (client/co_client by default) instead of a hard-coded list.
        await seedRoleProfiles(asD1Db(testDb), TENANT, new Date(1));
    });

    it('POST /request-link returns 200 for a known recipient and sends an email', async () => {
        await seedInspection('insp1');
        await seedToken('insp1', 'a@x.com', 'client');
        const app = buildApp();
        const res = await app.request('/api/portal/acme/request-link', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: 'a@x.com' }),
        }, reqEnv());
        expect(res.status).toBe(200);
        const json = await res.json<{ data: { sent: boolean } }>();
        expect(json.data.sent).toBe(true);
        // The route's job is the LINK; the email body is the email service's
        // (see `sendClientPortalLogin` — it renders the branded template and
        // stamps the notification class). Assert the handover, not the HTML.
        expect(sendClientPortalLogin).toHaveBeenCalledTimes(1);
        expect(sendClientPortalLogin).toHaveBeenCalledWith(
            'a@x.com',
            expect.stringContaining('/portal/acme/auth?link='),
        );
    });

    it('POST /request-link returns 200 for an UNKNOWN email and does NOT send (no enumeration)', async () => {
        await seedInspection('insp1');
        await seedToken('insp1', 'a@x.com', 'client');
        const app = buildApp();
        const res = await app.request('/api/portal/acme/request-link', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: 'nobody@x.com' }),
        }, reqEnv());
        expect(res.status).toBe(200);
        const json = await res.json<{ data: { sent: boolean } }>();
        expect(json.data.sent).toBe(true);
        expect(sendClientPortalLogin).not.toHaveBeenCalled();
    });

    /**
     * A reader who followed "manage your notifications" out of a privacy policy
     * must come back to the notification settings, not to the inspections list
     * — otherwise the link in a legal document lands one page short of the thing
     * it promised, on a page that names no notification at all.
     *
     * The destination is an ENUM, never a path. The value is echoed into a link
     * inside an outbound email, so a free-form field here would be an open
     * redirect with a delivery mechanism attached.
     */
    it('POST /request-link carries destination=notifications into the emailed link', async () => {
        await seedInspection('insp1');
        await seedToken('insp1', 'a@x.com', 'client');
        const app = buildApp();
        const res = await app.request('/api/portal/acme/request-link', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: 'a@x.com', destination: 'notifications' }),
        }, reqEnv());
        expect(res.status).toBe(200);
        expect(sendClientPortalLogin).toHaveBeenCalledWith(
            'a@x.com',
            expect.stringContaining('&to=notifications'),
        );
    });

    it('POST /request-link defaults to the portal, and refuses a destination that is not one of the two', async () => {
        await seedInspection('insp1');
        await seedToken('insp1', 'a@x.com', 'client');
        const app = buildApp();

        // Omitted → the inspections list, unchanged from before this existed.
        await app.request('/api/portal/acme/request-link', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: 'a@x.com' }),
        }, reqEnv());
        expect(sendClientPortalLogin).toHaveBeenCalledWith(
            'a@x.com',
            expect.not.stringContaining('&to='),
        );

        // A path, an absolute URL, a protocol-relative host: all rejected by the
        // schema before any link is built, so none of them can reach an inbox.
        for (const destination of ['//evil.example', 'https://evil.example', '/agent-dashboard', 'notifications ']) {
            const res = await app.request('/api/portal/acme/request-link', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ email: 'a@x.com', destination }),
            }, reqEnv());
            expect(res.status, destination).toBe(400);
        }
        expect(sendClientPortalLogin).toHaveBeenCalledTimes(1);
    });

    it('POST /request-link returns 404 when the tenant slug is unresolved', async () => {
        const app = buildApp(null);
        const res = await app.request('/api/portal/nope/request-link', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: 'a@x.com' }),
        }, reqEnv());
        expect(res.status).toBe(404);
    });

    it('GET /redeem validates the magic link → 200 with email; bad token → 401', async () => {
        const app = buildApp();
        const token = await signMagicLink(SECRET, 'a@x.com');
        const ok = await app.request(`/api/portal/acme/redeem?link=${encodeURIComponent(token)}`, {}, reqEnv());
        expect(ok.status).toBe(200);
        expect((await ok.json<{ data: { email: string } }>()).data.email).toBe('a@x.com');
        // Redeem now establishes the session: __Host-portal_session must be set.
        expect(ok.headers.get('set-cookie') ?? '').toContain('__Host-portal_session=');

        const bad = await app.request('/api/portal/acme/redeem?link=garbage', {}, reqEnv());
        expect(bad.status).toBe(401);
    });

    it('GET /redeem signs in once: the same link a second time is refused like an expired one, and a different link still works', async () => {
        const app = buildApp();
        const env = reqEnv();
        // Issue both links in the same second (retrying across a boundary):
        // without the per-token nonce, same-second links with the same TTL
        // are byte-identical, and this test must fail against that signer
        // rather than pass whenever the calls cross a second boundary.
        const expiryOf = (token: string) => JSON.parse(
            Buffer.from(token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(),
        ).exp as number;
        let link = '';
        let other = '';
        for (let attempt = 0; attempt < 5; attempt += 1) {
            link = await signMagicLink(SECRET, 'a@x.com');
            other = await signMagicLink(SECRET, 'a@x.com');
            if (expiryOf(link) === expiryOf(other)) break;
        }
        expect(expiryOf(other)).toBe(expiryOf(link));
        const url = `/api/portal/acme/redeem?link=${encodeURIComponent(link)}`;
        expect((await app.request(url, {}, env)).status).toBe(200);
        const again = await app.request(url, {}, env);
        expect(again.status).toBe(401);
        expect(again.headers.get('set-cookie') ?? '').not.toContain('__Host-portal_session=');
        // Control: another link (a new request-link mails a new token) signs
        // in — issued in the same second with the same TTL, the nonce
        // makes it a different token, not a replay of the first.
        expect(other).not.toBe(link);
        expect((await app.request(`/api/portal/acme/redeem?link=${encodeURIComponent(other)}`, {}, env)).status).toBe(200);
    });

    it('GET /redeem refuses when there is no store to remember a used link in, rather than letting it through unchecked', async () => {
        const app = buildApp();
        const link = await signMagicLink(SECRET, 'a@x.com');
        const env = { ...reqEnv(), TENANT_CACHE: undefined } as unknown as HonoConfig['Bindings'];
        expect((await app.request(`/api/portal/acme/redeem?link=${encodeURIComponent(link)}`, {}, env)).status).toBe(401);
    });

    it('GET /redeem and POST /request-link answer 429 when the caller is over the limit, before reading the link or the address', async () => {
        const app = buildApp();
        // The route throws the shared rate-limit error; the real application maps it to 429 in its error handler, which this stub app lacks.
        app.onError((err, c) => c.json({ error: err.message }, err instanceof AppError ? err.status as 429 : 500));
        const limited = { ...reqEnv(), RATE_LIMITER: { limit: async () => ({ success: false }) } } as unknown as HonoConfig['Bindings'];
        const link = await signMagicLink(SECRET, 'a@x.com');
        expect((await app.request(`/api/portal/acme/redeem?link=${encodeURIComponent(link)}`, {}, limited)).status).toBe(429);
        expect((await app.request('/api/portal/acme/request-link', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@x.com' }),
        }, limited)).status).toBe(429);
    });

    it('GET /exchange with a valid client token for the matching inspection → 200 + Set-Cookie', async () => {
        await seedInspection('insp1');
        const token = await seedTokenReturning('insp1', 'a@x.com', 'client');
        const app = buildApp();
        const res = await app.request(
            `/api/portal/acme/exchange?token=${encodeURIComponent(token)}&inspectionId=insp1`,
            {}, reqEnv());
        expect(res.status).toBe(200);
        expect((await res.json<{ data: { email: string } }>()).data.email).toBe('a@x.com');
        expect(res.headers.get('set-cookie') ?? '').toContain('__Host-portal_session=');
    });

    it('GET /exchange with a bad token → 401', async () => {
        await seedInspection('insp1');
        const app = buildApp();
        const res = await app.request(
            '/api/portal/acme/exchange?token=garbage&inspectionId=insp1', {}, reqEnv());
        expect(res.status).toBe(401);
    });

    it('GET /exchange rejects a token whose inspection does not match → 401', async () => {
        await seedInspection('insp1');
        await seedInspection('insp2');
        const token = await seedTokenReturning('insp1', 'a@x.com', 'client');
        const app = buildApp();
        const res = await app.request(
            `/api/portal/acme/exchange?token=${encodeURIComponent(token)}&inspectionId=insp2`,
            {}, reqEnv());
        expect(res.status).toBe(401);
    });

    it('GET /exchange rejects an agent-role token → 403', async () => {
        await seedInspection('insp1');
        const token = await seedTokenReturning('insp1', 'agent@x.com', 'agent');
        const app = buildApp();
        const res = await app.request(
            `/api/portal/acme/exchange?token=${encodeURIComponent(token)}&inspectionId=insp1`,
            {}, reqEnv());
        expect(res.status).toBe(403);
    });

    it('GET /exchange returns 404 when the tenant slug is unresolved', async () => {
        const app = buildApp(null);
        const res = await app.request(
            '/api/portal/nope/exchange?token=x&inspectionId=insp1', {}, reqEnv());
        expect(res.status).toBe(404);
    });

    it('GET /me without a session cookie → 401', async () => {
        const app = buildApp();
        const res = await app.request('/api/portal/acme/me', {}, reqEnv());
        expect(res.status).toBe(401);
    });

    it('GET /me with a valid session cookie → data.inspections populated', async () => {
        await seedInspection('insp1');
        await seedToken('insp1', 'a@x.com', 'client');
        const app = buildApp();
        const cookie = await signPortalSession(SECRET, 'a@x.com');
        const res = await app.request('/api/portal/acme/me', {
            headers: { cookie: '__Host-portal_session=' + cookie },
        }, reqEnv());
        expect(res.status).toBe(200);
        const json = await res.json<{ data: { email: string; inspections: unknown[] } }>();
        expect(json.data.email).toBe('a@x.com');
        expect(json.data.inspections.length).toBeGreaterThan(0);
    });

    it('GET /inspections/:id/overview → 200 for an owned inspection', async () => {
        await seedInspection('insp1');
        await seedToken('insp1', 'a@x.com', 'client');
        const app = buildApp();
        const cookie = await signPortalSession(SECRET, 'a@x.com');
        const res = await app.request('/api/portal/acme/inspections/insp1/overview', {
            headers: { cookie: '__Host-portal_session=' + cookie },
        }, reqEnv());
        expect(res.status).toBe(200);
        const body = await res.json<{ data: { address: string; token: string } }>();
        expect(body.data.address).toContain('insp1');
        // The Hub needs the recipient's persistent per-inspection token to build
        // section deep-links (works for magic-link sessions with no URL ?token).
        expect(typeof body.data.token).toBe('string');
        expect(body.data.token.length).toBeGreaterThan(0);
    });

    it('GET /inspections/:id/overview → 403 for an inspection the email does NOT own', async () => {
        await seedInspection('insp1');
        await seedInspection('insp2');
        await seedToken('insp1', 'a@x.com', 'client');
        await seedToken('insp2', 'other@x.com', 'client');
        const app = buildApp();
        const cookie = await signPortalSession(SECRET, 'a@x.com');
        const res = await app.request('/api/portal/acme/inspections/insp2/overview', {
            headers: { cookie: '__Host-portal_session=' + cookie },
        }, reqEnv());
        expect(res.status).toBe(403);
    });

    it('GET /inspections/:id/observe → 401 without a session cookie', async () => {
        await seedInspection('insp1');
        await seedToken('insp1', 'a@x.com', 'client');
        const app = buildApp();
        const res = await app.request('/api/portal/acme/inspections/insp1/observe', {}, reqEnv());
        expect(res.status).toBe(401);
    });

    it('GET /inspections/:id/observe → 200 with named sections for an owned inspection', async () => {
        await seedInspection('insp1');
        await seedToken('insp1', 'a@x.com', 'client');
        const app = buildApp();
        const cookie = await signPortalSession(SECRET, 'a@x.com');
        const res = await app.request('/api/portal/acme/inspections/insp1/observe', {
            headers: { cookie: '__Host-portal_session=' + cookie },
        }, reqEnv());
        expect(res.status).toBe(200);
        const body = await res.json<{ data: { sections: { name: string; totalItems: number; completedItems: number }[] } }>();
        expect(Array.isArray(body.data.sections)).toBe(true);
        expect(body.data.sections.length).toBeGreaterThan(0);
        expect(typeof body.data.sections[0].name).toBe('string');
        expect(typeof body.data.sections[0].totalItems).toBe('number');
        expect(typeof body.data.sections[0].completedItems).toBe('number');
    });

    it('GET /inspections/:id/observe → 403 for an inspection the email does NOT own', async () => {
        await seedInspection('insp1');
        await seedInspection('insp2');
        await seedToken('insp1', 'a@x.com', 'client');
        await seedToken('insp2', 'other@x.com', 'client');
        const app = buildApp();
        const cookie = await signPortalSession(SECRET, 'a@x.com');
        const res = await app.request('/api/portal/acme/inspections/insp2/observe', {
            headers: { cookie: '__Host-portal_session=' + cookie },
        }, reqEnv());
        expect(res.status).toBe(403);
    });

    it('POST /logout → 200 {data:{ok:true}} and clears the session cookie (with a session present)', async () => {
        const app = buildApp();
        const cookie = await signPortalSession(SECRET, 'a@x.com');
        const res = await app.request('/api/portal/acme/logout', {
            method: 'POST',
            headers: { cookie: '__Host-portal_session=' + cookie },
        }, reqEnv());
        expect(res.status).toBe(200);
        expect((await res.json<{ data: { ok: boolean } }>()).data.ok).toBe(true);
        // deleteCookie emits a clearing Set-Cookie (Max-Age=0 / past expiry).
        const setCookieHdr = res.headers.get('set-cookie') ?? '';
        expect(setCookieHdr).toContain('__Host-portal_session=');
        expect(setCookieHdr).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/i);
    });

    it('POST /logout → 200 idempotent even with NO session cookie present', async () => {
        const app = buildApp();
        const res = await app.request('/api/portal/acme/logout', {
            method: 'POST',
        }, reqEnv());
        expect(res.status).toBe(200);
        expect((await res.json<{ data: { ok: boolean } }>()).data.ok).toBe(true);
    });

    it('POST /logout → 200 even when the tenant slug is unresolved (clearing is tenant-agnostic)', async () => {
        const app = buildApp(null);
        const res = await app.request('/api/portal/nope/logout', {
            method: 'POST',
        }, reqEnv());
        expect(res.status).toBe(200);
        expect((await res.json<{ data: { ok: boolean } }>()).data.ok).toBe(true);
    });
});
