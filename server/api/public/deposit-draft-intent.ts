/**
 * The public route that can hold a stranger's card BEFORE their booking
 * exists (issue #509).
 *
 * WHY A SECOND INTENT ROUTE. `POST /api/public/inspections/{id}/
 * deposit-intent` mints against an inspection that already exists — the
 * booking, and the unpaid-deposit chase a decline leaves behind, are
 * already real by the time it runs. This route mints against a booking
 * DRAFT: the services the visitor picked and a draft token their browser
 * generated. The intent it mints is a HOLD (`capture_method: 'manual'`),
 * not a charge — funds are reserved, nothing moves — and the booking
 * submission verifies the hold and captures it once the rows exist. A
 * declined card therefore means no booking at all, and a booking refused
 * for any other reason leaves only a hold that expires on its own.
 *
 * WHAT AUTHORISES THE CALL: nothing but the tenant slug in the path (public
 * already) and the draft the visitor is building. Minting an intent moves
 * no money and writes no row of ours — the thing a retry could duplicate
 * is a PaymentIntent, and Stripe's own idempotency key closes that: the
 * key carries the draft token and the amount, so the same draft returns
 * the same intent and a changed selection mints a fresh one. Rate-limited
 * like its sibling.
 *
 * The intent carries `metadata.kind = 'deposit-pending'`. The webhook
 * ignores that kind (it has no inspection to attach a ledger row to); the
 * kind flips to `deposit`, with the inspection id, when the booking is
 * created and the hold is captured — so the settlement event reconciles
 * through the existing deposit arm, unchanged.
 */
import { createRoute, z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { createApiRouter } from '../../lib/openapi-router';
import { createApiResponseSchema } from '../../lib/validations/shared.schema';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import { getDrizzle } from '../../lib/route-helpers';
import { checkRateLimit } from '../../lib/rate-limit';
import { logger } from '../../lib/logger';
import { tenants, tenantConfigs } from '../../lib/db/schema';
import { resolveBookingDepositCents } from '../../services/booking/deposit';
import { DepositNotPayableError } from '../../lib/stripe-helpers';
import { tenantStripeKeys } from '../../lib/integrations/stripe-keys';

const DraftIntentRequestSchema = z.object({
    services: z.array(z.object({
        serviceId: z.string().min(1).max(100).describe('Id of a service offered by this company.'),
    })).min(1).max(10).describe('The services the visitor picked; the deposit resolves against their catalogue prices.'),
    draftToken: z.string().trim().min(1).max(100).describe('Client-generated booking draft token, echoed in the intent metadata and carried on the booking submission so the hold is bound to this draft.'),
});

const DraftIntentSchema = z.object({
    clientSecret: z.string().describe('Stripe PaymentIntent client secret for mounting Elements in the browser.'),
    publishableKey: z.string().describe("The tenant's own Stripe publishable key."),
    amountCents: z.number().int().describe('What this hold will authorize, in integer cents — the deposit this draft owes.'),
    currency: z.string().describe('ISO 4217 currency the deposit is held in.'),
    draftToken: z.string().describe('The draft token this hold was minted for.'),
});

const depositDraftIntentRoute = createRoute(withMcpMetadata({
    method: 'post',
    path: '/book/{tenant}/deposit-intent',
    tags: ['bookings', 'public'],
    summary: 'Hold a card for a booking deposit, before the booking exists',
    request: {
        params: z.object({ tenant: z.string().describe('Company slug from the booking page URL.') }),
        body: { content: { 'application/json': { schema: DraftIntentRequestSchema } } },
    },
    responses: {
        200: { content: { 'application/json': { schema: createApiResponseSchema(DraftIntentSchema) } }, description: 'PaymentIntent client secret + publishable key for the hold' },
        404: { description: 'No deposit is due for this draft (also the answer for an unknown company)' },
        429: { description: 'Too many attempts from this address' },
        503: { description: 'Stripe is not configured for this workspace, or the hold could not be started' },
    },
    operationId: 'createBookingDepositDraftIntent',
    description: "Mints a Stripe PaymentIntent with manual capture — a card hold, not a charge — for the deposit a booking draft owes, using the tenant's own Stripe keys. Public and unauthenticated: the company slug is public and minting moves no money. Records nothing — the booking submission verifies the hold and captures it once the booking exists.",
}, { scopes: [], tier: 'extended' }));

const notFound = { success: false as const, error: { code: 'NOT_FOUND', message: 'No deposit is due for this booking.' } };

const app = createApiRouter();
app.openapi(depositDraftIntentRoute, async (c) => {
    await checkRateLimit(c, 'deposit-draft-intent');
    const { tenant } = c.req.valid('param');
    const { services, draftToken } = c.req.valid('json');

    const db = getDrizzle(c);
    const tenantRow = await db.select({ id: tenants.id })
        .from(tenants).where(eq(tenants.slug, tenant)).get();
    if (!tenantRow) return c.json(notFound, 404);
    const tenantId = tenantRow.id;

    const serviceIds = services.map((s) => s.serviceId);
    const depositCents = await resolveBookingDepositCents(db, tenantId, serviceIds);
    if (!depositCents || depositCents <= 0) return c.json(notFound, 404);

    const keys = await tenantStripeKeys({ env: c.env, profile: c.var.profile, tenantId });
    // Same completeness rule as the post-booking deposit route: secret +
    // publishable start a payment, but the webhook secret is what RECORDS
    // it — without it money would be taken and never booked.
    if (!keys) {
        return c.json({ success: false as const, error: { code: 'STRIPE_NOT_CONFIGURED', message: 'Online payment is not set up for this inspector.' } }, 503);
    }

    const cfg = await db.select({ currency: tenantConfigs.currency })
        .from(tenantConfigs).where(eq(tenantConfigs.tenantId, tenantId)).get();
    const currency = cfg?.currency ?? 'USD';

    try {
        const { StripeService } = await import('../../services/stripe.service');
        const svc = new StripeService(keys.secretKey);
        const { clientSecret } = await svc.createDepositDraftPaymentIntent(
            { draftToken, amountCents: depositCents },
            { tenantId, currency },
        );
        return c.json({
            success: true as const,
            data: { clientSecret, publishableKey: keys.publishableKey, amountCents: depositCents, currency, draftToken }, // projection-allow: the hold's client secret, publishable key, amount, currency and draft token
        }, 200);
    } catch (err) {
        if (err instanceof DepositNotPayableError) return c.json(notFound, 404);
        logger.error('Stripe deposit-draft-intent failed', { tenantId: tenantId.slice(0, 8) }, err instanceof Error ? err : undefined);
        return c.json({ success: false as const, error: { code: 'STRIPE_ERROR', message: 'Payment could not be started. Please try again.' } }, 503);
    }
});

/** Registration order. Drives the typed client; a test pins it to what `app` really registered. */
export const depositDraftIntentRouteConfigs = [
    depositDraftIntentRoute,
] as const;

export default app;
