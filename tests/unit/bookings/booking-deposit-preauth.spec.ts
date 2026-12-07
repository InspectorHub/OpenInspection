/**
 * The deposit, collected BEFORE the booking exists (issue #509).
 *
 * The visitor's card is authorized as a hold against their booking draft,
 * and the booking is only created once the server has verified that hold
 * and captured it. A declined card therefore means no booking at all —
 * the opposite of the old flow, where the booking was created first and
 * the deposit chased afterwards (see deposit-collection.spec.ts, whose
 * no-Stripe-keys cases still cover the legacy path).
 *
 * Covered here: the pure hold verification, the draft-intent mint route,
 * and the booking submission's enforcement — refuse without a hold,
 * create + capture with one, retract on a failed capture, and replay a
 * submission whose capture already happened.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { OpenAPIHono } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { createTestDb, setupSchema } from '../db';
import * as schema from '../../../server/lib/db/schema';
import {
    tenants, users, availability, tenantConfigs, inspections, inspectionRequests, services, orderPayments,
} from '../../../server/lib/db/schema';
import { BookingService } from '../../../server/services/booking.service';
import { AppError } from '../../../server/lib/errors';
import { requireDepositPreauth } from '../../../server/services/booking/deposit-preauth';
import type { HonoConfig } from '../../../server/types/hono';
import { verifyDepositPreauthIntent, DepositPreauthMismatchError } from '../../../server/lib/stripe-helpers';

const { createDepositDraftPaymentIntent, retrievePaymentIntent, captureDepositPreauth } = vi.hoisted(() => ({
    createDepositDraftPaymentIntent: vi.fn(),
    retrievePaymentIntent: vi.fn(),
    captureDepositPreauth: vi.fn(),
}));
vi.mock('../../../server/services/stripe.service', () => ({
    StripeService: class {
        constructor(_k: string) { void _k; }
        createDepositDraftPaymentIntent = createDepositDraftPaymentIntent;
        createDepositPaymentIntent = vi.fn();
        retrievePaymentIntent = retrievePaymentIntent;
        captureDepositPreauth = captureDepositPreauth;
    },
}));
vi.mock('drizzle-orm/d1', () => ({ drizzle: vi.fn() }));
import { drizzle as mockDrizzle } from 'drizzle-orm/d1';

// eslint-disable-next-line import/order
import { bookingsRoutes } from '../../../server/api/bookings';
import { makeExecutionContext } from '../helpers/exec-ctx';
import { nextWeekday } from '../helpers/bookable-date';

vi.mock('../../../server/lib/rate-limit', () => ({
    checkRateLimit: vi.fn().mockResolvedValue(undefined),
}));

const TENANT_ID = 'aaaaaaaa-0000-0000-0000-00000000dep9';
const TENANT_SLUG = 'preauth-co';
/** A Friday, not a US federal holiday. */
const FRIDAY = nextWeekday(5);
const SVC_MAIN = 'svc-main';
const DRAFT_TOKEN = 'draft-0000-0000-0000-000000000001';

const STRIPE_ENV = {
    DB: {},
    STRIPE_SECRET_KEY: 'sk_test_1',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_1',
    STRIPE_WEBHOOK_SECRET: 'whsec_1',
} as never;
const PLAIN_ENV = { DB: {} } as HonoConfig['Bindings'];
// Background work is settled at teardown by the helper. Hand-rolled stubs here
// detached it instead, which is how a fully-passing run could still exit 1.
const FAKE_EXEC_CTX = makeExecutionContext().ctx;

let db: BetterSQLite3Database<typeof schema>;
let sqlite: ReturnType<typeof createTestDb>['sqlite'];
let svc: BookingService;

beforeEach(async () => {
    const setup = createTestDb();
    db = setup.db as BetterSQLite3Database<typeof schema>;
    sqlite = setup.sqlite;
    await setupSchema(sqlite);
    (mockDrizzle as ReturnType<typeof vi.fn>).mockReturnValue(db);
    svc = new BookingService({} as D1Database);

    createDepositDraftPaymentIntent.mockReset();
    retrievePaymentIntent.mockReset();
    captureDepositPreauth.mockReset();
    createDepositDraftPaymentIntent.mockResolvedValue({ id: 'pi_draft_1', clientSecret: 'pi_draft_1_secret' });
    captureDepositPreauth.mockResolvedValue({ id: 'pi_1', status: 'succeeded', amount_received: 9000, amount: 9000 });

    await db.insert(tenants).values({
        id: TENANT_ID, slug: TENANT_SLUG,
        tier: 'pro', status: 'active', maxUsers: 5,
        deploymentMode: 'shared', createdAt: new Date(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    await db.insert(users).values({
        id: 'insp-1', tenantId: TENANT_ID, email: 'insp1@x.com',
        passwordHash: 'h', role: 'inspector', name: 'Solo', createdAt: new Date(),
    });
    await db.insert(availability).values({
        id: 'av-1', tenantId: TENANT_ID, inspectorId: 'insp-1',
        dayOfWeek: 5, startTime: '08:00', endTime: '12:00', createdAt: new Date(),
    });
    await db.insert(schema.templates).values({
        id: 'tpl-1', tenantId: TENANT_ID, name: 'Standard', version: 1,
        schema: { sections: [] }, createdAt: new Date(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    await db.insert(services).values([
        { id: SVC_MAIN, tenantId: TENANT_ID, name: 'Home inspection', price: 45000, templateId: 'tpl-1', createdAt: new Date() },
    ]);
    await db.insert(tenantConfigs).values({
        tenantId: TENANT_ID, updatedAt: new Date(), defaultTimezone: 'Etc/UTC',
        depositPolicy: { type: 'percent', percent: 20 },
    });
});

afterEach(() => sqlite.close());

/**
 * The multi-service branch delegates to InspectionRequestService, which is
 * stubbed here — but it must produce REAL inspection rows, or the capture
 * and retract assertions would pass on air.
 */
function buildApp(createdInspectionIds: string[], stripeConfigured: boolean) {
    const app = new OpenAPIHono<HonoConfig>();
    app.onError((err, c) => {
        if (err instanceof AppError) {
            return c.json({ success: false, error: { code: err.code, message: err.message } }, err.status as 400);
        }
        return c.json({ success: false, error: { code: 'internal_error', message: String(err) } }, 500);
    });
    app.use('*', async (c, next) => {
        // A self-hosted install: the environment holds the company's own keys.
        c.set('profile', { envCredentialsAreCompanyOwn: stripeConfigured } as never);
        c.set('services', {
            booking: svc,
            widget: { isOriginAllowed: vi.fn().mockResolvedValue(true), recordEvent: vi.fn().mockResolvedValue(undefined) },
            email: { sendBookingConfirmation: vi.fn().mockResolvedValue(undefined) },
            emailFor: async () => ({ sendBookingConfirmation: vi.fn().mockResolvedValue(undefined) }),
            notification: { createForAllAdmins: vi.fn().mockResolvedValue(undefined) },
            automation: { trigger: vi.fn().mockResolvedValue(undefined) },
            contact: { upsertClientContact: vi.fn().mockResolvedValue({ id: 'c1' }) },
            inspectionRequest: {
                create: vi.fn(async () => {
                    await db.insert(schema.inspectionRequests).values({
                        id: 'req-x', tenantId: TENANT_ID, clientName: 'Client',
                        propertyAddress: '1 Oak St', scheduledAt: new Date(`${FRIDAY}T08:00:00Z`),
                        createdAt: new Date(), updatedAt: new Date(),
                    });
                    await db.insert(inspections).values(createdInspectionIds.map((id, i) => ({
                        id, tenantId: TENANT_ID, inspectorId: 'insp-1',
                        propertyAddress: '1 Oak St', date: `${FRIDAY}T08:00:00Z`,
                        status: 'requested' as const, paymentStatus: 'unpaid' as const,
                        price: i === 0 ? 45000 : 9500, requestId: 'req-x', createdAt: new Date(),
                    })));
                    return { id: 'req-x', inspections: createdInspectionIds.map(id => ({ id })) };
                }),
            },
        } as unknown as HonoConfig['Variables']['services']);
        await next();
    });
    app.route('/', bookingsRoutes);
    return app;
}

function book(app: ReturnType<typeof buildApp>, env: HonoConfig['Bindings'], over: Record<string, unknown> = {}) {
    return app.request('/book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            tenant: TENANT_SLUG,
            address: '1 Oak St, City, ST 12345',
            clientName: 'Client', clientEmail: 'c@example.com',
            date: FRIDAY, timeSlot: 'morning',
            services: [{ serviceId: SVC_MAIN }],
            ...over,
        }),
    }, env, FAKE_EXEC_CTX);
}

function draftIntent(app: ReturnType<typeof buildApp>, env: HonoConfig['Bindings'], tenantSlug: string, over: Record<string, unknown> = {}) {
    return app.request(`/book/${tenantSlug}/deposit-intent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            services: [{ serviceId: SVC_MAIN }],
            draftToken: DRAFT_TOKEN,
            ...over,
        }),
    }, env, FAKE_EXEC_CTX);
}

const bodyOf = async (res: Response) =>
    (await res.json()) as { data?: { inspectionId?: string; requestId?: string; inspectionIds?: string[]; depositRequiredCents?: number; depositPrepaidCents?: number; clientSecret?: string; publishableKey?: string; amountCents?: number; currency?: string; draftToken?: string }; error?: { code?: string; message?: string } };

/** A live hold for this draft, for exactly the 20% deposit on the $450 service. */
function authorizedHold(over: Record<string, unknown> = {}) {
    return {
        id: 'pi_1', status: 'requires_capture', amount: 9000, currency: 'usd',
        metadata: { kind: 'deposit-pending', tenantId: TENANT_ID, draftToken: DRAFT_TOKEN },
        ...over,
    };
}

describe('verifyDepositPreauthIntent — the pure hold check', () => {
    const expected = { tenantId: TENANT_ID, draftToken: DRAFT_TOKEN, amountCents: 9000, currency: 'USD' };

    it('accepts a live hold for this draft and amount', () => {
        expect(() => verifyDepositPreauthIntent(authorizedHold(), expected)).not.toThrow();
    });

    it('rejects a hold that already settled — that is the replay case, not a hold', () => {
        expect(() => verifyDepositPreauthIntent(authorizedHold({ status: 'succeeded' }), expected))
            .toThrow(DepositPreauthMismatchError);
    });

    it('rejects a hold still awaiting a card, and a cancelled one', () => {
        for (const status of ['requires_payment_method', 'canceled', 'processing']) {
            expect(() => verifyDepositPreauthIntent(authorizedHold({ status }), expected))
                .toThrow(DepositPreauthMismatchError);
        }
    });

    it('rejects a post-booking deposit intent — it pays an existing order, not a draft', () => {
        expect(() => verifyDepositPreauthIntent(authorizedHold({
            metadata: { kind: 'deposit', inspectionId: 'insp-a', tenantId: TENANT_ID },
        }), expected)).toThrow(DepositPreauthMismatchError);
    });

    it('rejects a hold for another company, another draft, another amount, another currency', () => {
        const cases = [
            authorizedHold({ metadata: { kind: 'deposit-pending', tenantId: 'other-tenant', draftToken: DRAFT_TOKEN } }),
            authorizedHold({ metadata: { kind: 'deposit-pending', tenantId: TENANT_ID, draftToken: 'draft-other' } }),
            authorizedHold({ amount: 5000 }),
            authorizedHold({ currency: 'eur' }),
        ];
        for (const intent of cases) {
            expect(() => verifyDepositPreauthIntent(intent, expected)).toThrow(DepositPreauthMismatchError);
        }
    });
});

describe('requireDepositPreauth — deposit resolution failures', () => {
    it('fails closed when the deposit cannot be resolved', async () => {
        const db = {
            select: vi.fn(() => ({
                from: () => ({
                    where: () => ({
                        get: vi.fn().mockRejectedValue(new Error('database unavailable')),
                    }),
                }),
            })),
        };

        await expect(requireDepositPreauth({
            env: PLAIN_ENV,
            profile: {} as never,
            db: db as never,
            tenantId: TENANT_ID,
            body: { services: [{ serviceId: SVC_MAIN }] } as never,
        })).rejects.toMatchObject({
            status: 503,
            code: 'service_unavailable',
        });
    });
});

describe("POST '/api/public/book/:tenant/deposit-intent' — mint a hold for a draft", () => {
    it('mints a manual-capture hold for the draft deposit and returns the client secret', async () => {
        const app = buildApp(['insp-a'], true);
        const res = await draftIntent(app, STRIPE_ENV, TENANT_SLUG);
        expect(res.status).toBe(200);
        const body = await bodyOf(res);
        expect(body.data).toMatchObject({
            clientSecret: 'pi_draft_1_secret', publishableKey: 'pk_test_1',
            amountCents: 9000, currency: 'USD', draftToken: DRAFT_TOKEN,
        });
        expect(createDepositDraftPaymentIntent).toHaveBeenCalledTimes(1);
        expect(createDepositDraftPaymentIntent).toHaveBeenCalledWith(
            { draftToken: DRAFT_TOKEN, amountCents: 9000 },
            { tenantId: TENANT_ID, currency: 'USD' },
        );
        // Nothing of ours is written: no booking, no ledger row.
        expect(await db.select().from(inspections).all()).toHaveLength(0);
        expect(await db.select().from(orderPayments).all()).toHaveLength(0);
    });

    it('a retry of the same draft asks for the same hold, so Stripe returns one intent', async () => {
        const app = buildApp(['insp-a'], true);
        expect((await draftIntent(app, STRIPE_ENV, TENANT_SLUG)).status).toBe(200);
        expect((await draftIntent(app, STRIPE_ENV, TENANT_SLUG)).status).toBe(200);
        expect(createDepositDraftPaymentIntent).toHaveBeenCalledTimes(2);
        expect(createDepositDraftPaymentIntent.mock.calls[1]).toEqual(createDepositDraftPaymentIntent.mock.calls[0]);
    });

    it('answers 404 when no deposit is configured, and for an unknown company', async () => {
        await db.update(tenantConfigs).set({ depositPolicy: null }).where(eq(tenantConfigs.tenantId, TENANT_ID));
        const app = buildApp(['insp-a'], true);
        expect((await draftIntent(app, STRIPE_ENV, TENANT_SLUG)).status).toBe(404);
        expect((await draftIntent(app, STRIPE_ENV, 'no-such-company')).status).toBe(404);
        expect(createDepositDraftPaymentIntent).not.toHaveBeenCalled();
    });

    it('answers 503 and starts nothing when Stripe is not configured', async () => {
        const app = buildApp(['insp-a'], false);
        const res = await draftIntent(app, PLAIN_ENV, TENANT_SLUG);
        expect(res.status).toBe(503);
        expect((await bodyOf(res)).error?.code).toBe('STRIPE_NOT_CONFIGURED');
        expect(createDepositDraftPaymentIntent).not.toHaveBeenCalled();
    });
});

describe('POST /book with a deposit due and Stripe configured — the hold is required', () => {
    it('refuses the booking outright when no hold is presented, and creates nothing', async () => {
        const app = buildApp(['insp-a'], true);
        const res = await book(app, STRIPE_ENV);
        expect(res.status).toBe(400);
        expect((await bodyOf(res)).error?.message).toMatch(/deposit/i);
        expect(await db.select().from(inspections).all()).toHaveLength(0);
        expect(await db.select().from(inspectionRequests).all()).toHaveLength(0);
        expect(retrievePaymentIntent).not.toHaveBeenCalled();
        expect(captureDepositPreauth).not.toHaveBeenCalled();
    });

    it('creates the booking and captures the hold when the hold verifies', async () => {
        retrievePaymentIntent.mockResolvedValue(authorizedHold());
        const app = buildApp(['insp-a'], true);
        const res = await book(app, STRIPE_ENV, {
            depositPreauth: { paymentIntentId: 'pi_1', draftToken: DRAFT_TOKEN },
        });
        expect(res.status).toBe(200);
        const body = await bodyOf(res);
        expect(body.data?.depositRequiredCents).toBe(9000);
        expect(body.data?.depositPrepaidCents).toBe(9000);
        expect(body.data?.inspectionId).toBe('insp-a');

        const row = await db.select().from(inspections).where(eq(inspections.id, 'insp-a')).get();
        expect(row!.depositRequiredCents).toBe(9000);
        expect(captureDepositPreauth).toHaveBeenCalledTimes(1);
        expect(captureDepositPreauth).toHaveBeenCalledWith('pi_1', 'insp-a');
        // The ledger row is the webhook's job, not this request's.
        expect(await db.select().from(orderPayments).all()).toHaveLength(0);
    });

    it('refuses a hold for a different amount, and creates nothing', async () => {
        retrievePaymentIntent.mockResolvedValue(authorizedHold({ amount: 5000 }));
        const app = buildApp(['insp-a'], true);
        const res = await book(app, STRIPE_ENV, {
            depositPreauth: { paymentIntentId: 'pi_1', draftToken: DRAFT_TOKEN },
        });
        expect(res.status).toBe(400);
        expect(await db.select().from(inspections).all()).toHaveLength(0);
        expect(captureDepositPreauth).not.toHaveBeenCalled();
    });

    it('refuses a hold minted for another draft, and creates nothing', async () => {
        retrievePaymentIntent.mockResolvedValue(authorizedHold({
            metadata: { kind: 'deposit-pending', tenantId: TENANT_ID, draftToken: 'draft-other' },
        }));
        const app = buildApp(['insp-a'], true);
        const res = await book(app, STRIPE_ENV, {
            depositPreauth: { paymentIntentId: 'pi_1', draftToken: DRAFT_TOKEN },
        });
        expect(res.status).toBe(400);
        expect(await db.select().from(inspections).all()).toHaveLength(0);
        expect(captureDepositPreauth).not.toHaveBeenCalled();
    });

    it('retracts the booking whole when the capture fails — no booking, no charge', async () => {
        retrievePaymentIntent.mockResolvedValue(authorizedHold());
        captureDepositPreauth.mockRejectedValue(new Error('card network down'));
        const app = buildApp(['insp-a'], true);
        const res = await book(app, STRIPE_ENV, {
            depositPreauth: { paymentIntentId: 'pi_1', draftToken: DRAFT_TOKEN },
        });
        expect(res.status).toBe(503);
        expect(await db.select().from(inspections).all()).toHaveLength(0);
        expect(await db.select().from(inspectionRequests).all()).toHaveLength(0);
    });

    it('replays a submission whose capture already happened instead of booking twice', async () => {
        // The first submission's booking, already created and captured.
        await db.insert(inspectionRequests).values({
            id: 'req-x', tenantId: TENANT_ID, clientName: 'Client',
            propertyAddress: '1 Oak St', scheduledAt: new Date(`${FRIDAY}T08:00:00Z`),
            createdAt: new Date(), updatedAt: new Date(),
        });
        await db.insert(inspections).values({
            id: 'insp-a', tenantId: TENANT_ID, inspectorId: 'insp-1',
            propertyAddress: '1 Oak St', date: `${nextWeekday(1)}T08:00:00Z`,
            status: 'requested', paymentStatus: 'unpaid', price: 45000,
            requestId: 'req-x', depositRequiredCents: 9000, createdAt: new Date(),
        });
        retrievePaymentIntent.mockResolvedValue({
            id: 'pi_1', status: 'succeeded', amount: 9000, currency: 'usd',
            metadata: { kind: 'deposit', inspectionId: 'insp-a', tenantId: TENANT_ID },
        });
        // The seeded booking sits on another day, so the replay returns
        // before any insert — the stubbed create below is never called.
        const app = buildApp(['insp-b'], true);
        const res = await book(app, STRIPE_ENV, {
            depositPreauth: { paymentIntentId: 'pi_1', draftToken: DRAFT_TOKEN },
        });
        expect(res.status).toBe(200);
        const body = await bodyOf(res);
        expect(body.data?.inspectionId).toBe('insp-a');
        expect(body.data?.requestId).toBe('req-x');
        expect(body.data?.depositPrepaidCents).toBe(9000);
        expect(captureDepositPreauth).not.toHaveBeenCalled();
        expect(await db.select().from(inspections).all()).toHaveLength(1);
    });
});

describe('POST /book with a deposit due and Stripe NOT configured — the legacy path', () => {
    it('books without a hold and owes the deposit, exactly as before', async () => {
        const app = buildApp(['insp-a'], false);
        const res = await book(app, PLAIN_ENV);
        expect(res.status).toBe(200);
        const body = await bodyOf(res);
        expect(body.data?.depositRequiredCents).toBe(9000);
        expect(body.data?.depositPrepaidCents).toBeUndefined();
        expect(retrievePaymentIntent).not.toHaveBeenCalled();
        expect(captureDepositPreauth).not.toHaveBeenCalled();
    });
});
