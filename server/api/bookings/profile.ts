/**
 * The two public booking PROFILE reads — what a company (or one inspector)
 * offers, and whether they are taking bookings at all.
 *
 * Split out of `server/api/bookings.ts` on size, and they are the right ninety
 * lines to move: everything else in that module answers "what times are free"
 * or "here is a booking", while these two answer "who are you and what do you
 * sell".
 *
 * Mounted at `/` by the aggregator, so the external paths are unchanged and
 * `api.bookings.book[":tenant"].$get` keeps working in the app.
 */
import { createRoute, z } from '@hono/zod-openapi';
import { and, eq, inArray } from 'drizzle-orm';
import { createApiRouter } from '../../lib/openapi-router';
import { users, services as servicesTable, tenants, availability, tenantConfigs } from '../../lib/db/schema';
import { tenantDisplayName } from '../../lib/tenant-display-name';
import { checkRateLimit } from '../../lib/rate-limit';
import { resolveTurnstileSiteKey } from '../../lib/middleware/bot-protection';
import { getDrizzle } from '../../lib/route-helpers';
import { withMcpMetadata } from '../../lib/route-metadata-standards';
import {
    BookingProfileNotFoundSchema, CompanyBookingProfileResponseSchema, InspectorBookingProfileResponseSchema,
} from '../../lib/validations/booking-profile.schema';
import { hasDeclaredTenantTimeZone } from '../../lib/tz';
import type { DepositPolicy } from '../../lib/billing/deposit-policy';
import { companyStripeKeysComplete } from '../../lib/integrations/stripe-keys';

/** The quoted deposit as the booking page reads it: the three fields of the policy and nothing else a stored value might carry. */
const projectDepositPolicy = (policy: DepositPolicy | null | undefined) =>
    (policy
        ? {
            type: policy.type,
            ...(policy.percent !== undefined ? { percent: policy.percent } : {}),
            ...(policy.amountCents !== undefined ? { amountCents: policy.amountCents } : {}),
        }
        : null);

const tenantParam = z.string().describe('Tenant slug from the booking page URL; resolved server-side to the company.');

const companyProfileRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/book/{tenant}',
    operationId: 'getCompanyBookingProfile',
    tags: ['bookings', 'public'],
    summary: 'Get a company public booking profile',
    description: 'Public, unauthenticated, rate-limited read of what a company offers on its booking page: display name, whether online booking is open and why not, its active services with prices and deposits, and the inspector list when the company lets visitors choose. The company is resolved from the slug and 404s if unknown.',
    request: { params: z.object({ tenant: tenantParam }) },
    responses: {
        200: { content: { 'application/json': { schema: CompanyBookingProfileResponseSchema } }, description: 'Company booking profile' },
        404: { content: { 'application/json': { schema: BookingProfileNotFoundSchema } }, description: 'No company has this slug' },
    },
}, { scopes: [], tier: 'excluded' }));

const inspectorProfileRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/book/{tenant}/{slug}',
    operationId: 'getInspectorBookingProfile',
    tags: ['bookings', 'public'],
    summary: 'Get an inspector public booking profile',
    description: 'Public, unauthenticated, rate-limited read of one inspector booking profile: name, photo, whether that inspector is taking bookings, and the company active services. Both the company and the inspector are resolved from slugs and 404 if unknown.',
    request: { params: z.object({ tenant: tenantParam, slug: z.string().describe('Inspector slug within the company, from the legacy deep link.') }) },
    responses: {
        200: { content: { 'application/json': { schema: InspectorBookingProfileResponseSchema } }, description: 'Inspector booking profile' },
        404: { content: { 'application/json': { schema: BookingProfileNotFoundSchema } }, description: 'No company or inspector has this slug' },
    },
}, { scopes: [], tier: 'excluded' }));

const bookingProfileRoutes = createApiRouter();
/**
 * GET /api/public/book/:tenant — company-level booking profile (IA-26).
 * The canonical public entry. bookingOpen is company-wide: true iff ANY
 * qualified staff member has configured recurring hours. The inspectors
 * list is only exposed when the tenant enabled allowInspectorChoice.
 *
 * Round-trip budget: tenant lookup (1) + 3 parallel (services, config,
 * getQualifiedInspectorIds) + 1 availability scan shared by bookingOpen
 * and the choice list + 1 conditional inspector fetch = 5 max.
 * The previous implementation ran up to 6 serial round-trips by calling
 * hasAnyHours (which itself called getQualifiedInspectorIds + availability)
 * and then re-running both calls inside the allowChoice branch.
 */
bookingProfileRoutes.openapi(companyProfileRoute, async (c) => {
    await checkRateLimit(c, 'availability');
    const { tenant } = c.req.valid('param');
    const db = getDrizzle(c);

    const tenantRow = await db.select({ id: tenants.id, name: tenantDisplayName })
        .from(tenants)
        .leftJoin(tenantConfigs, eq(tenantConfigs.tenantId, tenants.id))
        .where(eq(tenants.slug, tenant)).get();
    if (!tenantRow) return c.json({ success: false as const, error: { code: 'not_found', message: 'Tenant not found' } }, 404);

    const booking = c.var.services.booking;
    const [svcRows, config, qualified] = await Promise.all([
        db.select({
            id: servicesTable.id, name: servicesTable.name, price: servicesTable.price,
            durationMinutes: servicesTable.durationMinutes, templateId: servicesTable.templateId,
            active: servicesTable.active, depositPolicy: servicesTable.depositPolicy,
        }).from(servicesTable).where(eq(servicesTable.tenantId, tenantRow.id)).all(),
        db.select({
            allowInspectorChoice: tenantConfigs.allowInspectorChoice,
            conciergeReviewRequired: tenantConfigs.conciergeReviewRequired,
            currency: tenantConfigs.currency,
            depositPolicy: tenantConfigs.depositPolicy,
            defaultTimezone: tenantConfigs.defaultTimezone,
        })
            .from(tenantConfigs).where(eq(tenantConfigs.tenantId, tenantRow.id)).get(),
        booking.getQualifiedInspectorIds(tenantRow.id, []),
    ]);
    const visible = svcRows.filter(s => s.active && s.templateId);
    const allowChoice = !!config?.allowInspectorChoice;

    // One availability scan serves BOTH bookingOpen and the choice list.
    const withHours = qualified.length > 0
        ? await db.selectDistinct({ inspectorId: availability.inspectorId })
            .from(availability)
            .where(and(eq(availability.tenantId, tenantRow.id), inArray(availability.inspectorId, qualified)))
            .all()
        : [];
    const hourIds = withHours.map(r => r.inspectorId);
    // OPENING HOURS ARE A WALL CLOCK. A wall clock with no declared zone is
    // not a time, so a workspace that never set one is not open for online
    // booking however many availability rows it has — offering "8:00 AM" we
    // cannot anchor is how a client's invite ended up naming the wrong hour.
    // Same predicate the submit path refuses on (see booking-admission), so
    // the page and the POST can never disagree about whether booking is on.
    const bookingOpen = hourIds.length > 0 && hasDeclaredTenantTimeZone(config?.defaultTimezone);
    // WHICH half is missing, decided HERE, from the two locals the boolean
    // above is already made of. The admin surface that configures this page
    // (`/settings/booking`) has to name the blocker, and a second reader
    // computing "is there an hour row" for itself is how two surfaces end up
    // disagreeing about whether booking is on. Hours take precedence when
    // both are missing: a wall clock with no hours to anchor is not yet the
    // operator's next step.
    const bookingClosedReason = bookingOpen
        ? null
        : hourIds.length === 0
            ? 'no_inspector_hours' as const
            : 'no_company_timezone' as const;

    let inspectors: Array<{ id: string; name: string | null; photoUrl: string | null }> = [];
    if (allowChoice && hourIds.length > 0) {
        inspectors = await db.select({ id: users.id, name: users.name, photoUrl: users.photoUrl })
            .from(users).where(and(eq(users.tenantId, tenantRow.id), inArray(users.id, hourIds))).all();
        inspectors.sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
    }

    return c.json({
        success: true as const,
        data: {
            company: tenantRow.name, // projection-allow: the company name shown on the public booking page
            turnstileSiteKey: resolveTurnstileSiteKey(c.env), // projection-allow: the public widget site key the booking page needs to render its bot check
            bookingOpen, // projection-allow: a boolean the public booking page reads: whether online booking is open
            // Operator diagnostic, not visitor copy: the public page says
            // only that booking is closed, and says it from `bookingOpen`.
            bookingClosedReason,
            allowInspectorChoice: allowChoice,
            conciergeReviewRequired: !!config?.conciergeReviewRequired,
            inspectors, // projection-allow: the inspectors a visitor may choose, selected as id, name and photo URL only
            // The deposit is QUOTED here and RESOLVED again on the server at
            // booking time from the same catalogue rows. The client copy has
            // to exist — a charge a client only discovers after clicking Book
            // is a chargeback and a review — but it is a quote, never the
            // authority: `inspections.deposit_required_cents` is what the
            // server froze, and only the server writes it.
            currency: config?.currency ?? 'USD',
            depositPolicy: projectDepositPolicy(config?.depositPolicy),
            // Whether a Pay button could work, as a boolean and nothing more. A
            // deposit quoted on a page that then answers 503 when the client
            // presses Pay is worse than no quote, so the page asks first. Read
            // from the company's STORED keys: this route resolves its company from
            // the slug, so `c.env` here does not carry them.
            paymentsAvailable: await companyStripeKeysComplete({ env: c.env, profile: c.var.profile, tenantId: tenantRow.id }), // projection-allow: a boolean only; never a key
            // projection-allow: each service is rebuilt from id, name, price, duration and the projected deposit policy only
            services: visible.map(s => ({
                id: s.id, name: s.name, price: Number(s.price || 0), duration: Number(s.durationMinutes || 60),
                depositPolicy: projectDepositPolicy(s.depositPolicy),
            })),
        },
    }, 200);
});

/**
 * GET /api/public/book/:tenant/:slug — public booking profile
 * Returns inspector name, services, and availability for the booking page.
 */
bookingProfileRoutes.openapi(inspectorProfileRoute, async (c) => {
    await checkRateLimit(c, 'availability');
    const { tenant, slug } = c.req.valid('param');
    const db = getDrizzle(c);

    // Resolve tenant by slug
    const tenantRow = await db.select({
        id: tenants.id, name: tenantDisplayName,
        defaultTimezone: tenantConfigs.defaultTimezone,
    })
        .from(tenants)
        .leftJoin(tenantConfigs, eq(tenantConfigs.tenantId, tenants.id))
        .where(eq(tenants.slug, tenant)).get();
    if (!tenantRow) return c.json({ success: false as const, error: { code: 'not_found', message: 'Tenant not found' } }, 404);

    // Find inspector by slug within tenant
    const inspector = await db.select({
        id: users.id, name: users.name, slug: users.slug, photoUrl: users.photoUrl,
    }).from(users).where(and(eq(users.tenantId, tenantRow.id), eq(users.slug, slug))).get();
    if (!inspector) return c.json({ success: false as const, error: { code: 'not_found', message: 'Inspector not found' } }, 404);

    // Get active services
    const svcRows = await db.select({
        id: servicesTable.id, name: servicesTable.name, price: servicesTable.price,
        durationMinutes: servicesTable.durationMinutes,
    }).from(servicesTable).where(and(eq(servicesTable.tenantId, tenantRow.id), eq(servicesTable.active, true))).all();

    // B-16 — online booking is "open" only once the inspector has working
    // hours configured; the page renders an honest not-open state otherwise.
    const hasHours = await db.select({ id: availability.id }).from(availability)
        .where(and(eq(availability.tenantId, tenantRow.id), eq(availability.inspectorId, inspector.id)))
        .limit(1)
        .get();

    return c.json({
        success: true as const,
        data: {
            inspectorId: inspector.id, // projection-allow: the inspector id the booking form names when booking
            name: inspector.name,
            company: tenantRow.name, // projection-allow: the company name shown on the public booking page
            avatar: inspector.photoUrl, // projection-allow: the inspector's profile photo URL, shown on the public booking page
            turnstileSiteKey: resolveTurnstileSiteKey(c.env), // projection-allow: the public widget site key the booking page needs to render its bot check
            // Hours AND a declared company zone — the same two-part test the
            // company page and the submit path apply. An hour nobody
            // anchored is not an hour this page may offer.
            bookingOpen: !!hasHours && hasDeclaredTenantTimeZone(tenantRow.defaultTimezone), // projection-allow: a boolean the public booking page reads: whether online booking is open
            services: svcRows.map(s => ({
                id: s.id, name: s.name, price: Number(s.price || 0), duration: Number(s.durationMinutes || 60),
            })),
        },
    }, 200);
});

/** Registration order; drives the typed client and is pinned to the router by a test. */
export const bookingProfileRouteConfigs = [companyProfileRoute, inspectorProfileRoute] as const;

export default bookingProfileRoutes;
