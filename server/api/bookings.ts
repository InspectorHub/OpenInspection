// Public bookings API aggregator.
//
// This module is intentionally thin: the public booking surface (company page
// data + slot availability + create-booking + token-gated agreement
// sign/decline/checkout) was split into focused sub-routers under
// `server/api/bookings/` (behavior-preserving — handler bodies + route
// definitions are byte-identical to the original single-file router). The
// create-booking fulfillment flow moved into `bookingService.fulfillBooking()`
// to preserve single-point review.
//
// The sub-routers are mounted at `/` so the external path surface is IDENTICAL
// to the original chain (every route path is absolute, e.g. `/book`,
// `/agreements/:token`). `BookingsApi` is derived from `bookingsRouteParts`
// (see lib/api-schema.ts) for the `hono/client` consumers; each sub-router
// lists its route configs with `mounted()`. `server/index.ts` mounts the
// default export at `/api/public` unchanged.
import { createRoute, z } from '@hono/zod-openapi';
import { bookingWindowMin, widestBookingWindowMin, slotSatisfiesWindow } from '../lib/booking/booking-window';
import { createApiRouter } from '../lib/openapi-router';
import { mounted, type ApiOf } from '../lib/api-schema';
import { eq } from 'drizzle-orm';
import { services as servicesTable, tenants } from '../lib/db/schema';
import { Errors } from '../lib/errors';
import { checkRateLimit } from '../lib/rate-limit';
import {
    InspectorsResponseSchema,
    AvailabilityResponseSchema
} from '../lib/validations/booking.schema';
import { withMcpMetadata } from "../lib/route-metadata-standards";
import createBookingRoutes, { createBookingRouteConfigs } from './bookings/create';
import bookingProfileRoutes, { bookingProfileRouteConfigs } from './bookings/profile';
// Mounted here rather than in server/index.ts: the deposit is part of the
// public booking surface, and `/api/public` is where this aggregator already
// lands, so the external path is identical either way.
import depositIntentRoutes, { depositIntentRouteConfigs } from './public/deposit-intent';
import depositDraftIntentRoutes, { depositDraftIntentRouteConfigs } from './public/deposit-draft-intent';
import agreementRoutes, { agreementRouteConfigs } from './bookings/agreement';
import publicGeocodeRoutes, { publicGeocodeRouteConfigs } from './bookings/geocode';
import { getDrizzle } from '../lib/route-helpers';

/**
 * GET /api/public/inspectors
 */
const listInspectorsRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/inspectors',
    tags: ["bookings", "public"],
    summary: "List booking inspectors for current tenant",
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: InspectorsResponseSchema,
                },
            },
            description: 'Success',
        },
    },
    operationId: "listBookingInspectors",
    description: "Public, unauthenticated list of the company's inspectors for the booking page's inspector-choice dropdown: id and display name (null when the user has no name) for every user with the inspector role. Single-company (standalone) deployments only: the company is the deployment's own fixed company and there is no host, slug or other parameter to choose one. A multi-company deployment has no company on this path and answers 403; its booking page reads the company-scoped route GET /api/public/book/{slug} instead, which lists inspectors only when the company allows inspector choice. This route lists every inspector regardless of that setting. Not paginated; no email or other contact details are returned. Read-only."
}, { scopes: ['read'], tier: 'extended' }));

/**
 * GET /api/public/services — Sprint 2 S2-2.
 * Lists active services so the public booking page can render the multi-
 * service selector. Only id / name / price / duration / templateId are
 * exposed; internal notes are not surfaced.
 */
const listPublicServicesRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/services',
    tags: ["bookings", "public"],
    summary: 'List active services for public booking',
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: z.object({
                        success: z.boolean(),
                        data: z.object({
                            services: z.array(z.object({
                                id:              z.string(),
                                name:            z.string(),
                                description:     z.string().nullable(),
                                price:           z.number(),
                                durationMinutes: z.number().nullable(),
                            })),
                        }),
                    }),
                },
            },
            description: 'List of active services',
        },
    },
    operationId: "listBookingServices",
    description: "Public, unauthenticated list of the services a client can pick on the booking page: only services that are active and have an inspection template attached. Each has id, name, description (nullable), price in integer cents, and durationMinutes (nullable). Internal service settings are not exposed. Single-company (standalone) deployments only: the company is the deployment's own fixed company and there is no host, slug or other parameter to choose one. A multi-company deployment has no company on this path and answers 403; use GET /api/public/book/{slug}, which carries that company's services. Not paginated. Read-only."
}, { scopes: ['read'], tier: 'extended' }));

/**
 * GET /api/public/availability/:inspectorId
 */
const getAvailabilityRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/availability/{inspectorId}',
    tags: ["bookings", "public"],
    summary: "Get booking availability for current tenant",
    request: {
        params: z.object({ inspectorId: z.string().trim().min(1).describe('Id of the inspector whose availability to read, as listed by the public inspectors route.') }),
        query: z.object({
            // A-17 — the tenant slug is authoritative (B-16 pattern): this public
            // endpoint is not slug-routed, so context resolution never applies.
            tenant: z.string().min(1).openapi({ example: 'acme-inspections' }).describe('Tenant slug from the booking page URL; resolved server-side to the tenant id.'),
            start: z.string().optional().describe('First date of the range, YYYY-MM-DD. Defaults to today (UTC).'),
            end: z.string().optional().describe('Last date of the range, YYYY-MM-DD. Defaults to 14 days after today (UTC).'),
        }),
    },
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: AvailabilityResponseSchema,
                },
            },
            description: 'Success',
        },
    },
    operationId: "getBookingAvailability",
    description: "Public, unauthenticated, rate-limited read of one inspector's raw availability for a date range: their recurring weekly availability rows, the date-specific overrides inside the range, and the dates of inspections already assigned to them as lead inspector (bookedSlots). It does not compute free time slots; use the company slots route for that. The tenant is resolved from the slug query parameter and 404s if unknown. The range defaults to today through 14 days ahead (UTC)."
}, { scopes: ['read'], tier: 'extended' }));

/**
 * GET /api/public/slots — company-level aggregated bookable time slots (IA-26).
 */
const getTenantSlotsRoute = createRoute(withMcpMetadata({
    method: 'get',
    path: '/slots',
    tags: ['bookings', 'public'],
    summary: 'Company-level bookable time slots for a date',
    description: 'Returns the union of qualified inspectors\' bookable 30-minute slots for the given date (IA-26 aggregation). When inspectorId is supplied the result is restricted to that inspector (deep-link / client-choice flow). Free-inspector identities are never exposed on this public surface. Pass timeSlot (the window the booking will carry): a slot is then judged over that window. Without timeSlot the list is judged over the longest window (all-day, 540 minutes when no service has a duration), so it can be much shorter than what a given window would allow; callers that know the window should always pass it.',
    request: {
        query: z.object({
            tenant: z.string().min(1).openapi({ example: 'acme-inspections' }).describe('Tenant slug from the booking page URL; resolved server-side to the tenant id.'),
            date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).openapi({ example: '2026-07-01' }).describe('Date to query, YYYY-MM-DD.'),
            serviceIds: z.string().optional().openapi({ example: 'svc-1,svc-2' }).describe('Comma-separated service ids; restricts the qualified-inspector set.'),
            inspectorId: z.string().trim().min(1).optional().describe('Restrict slots to a single inspector (client choice / deep link).'),
            propertyZip: z.string().trim().min(3).max(10).optional().openapi({ example: '78701' })
                .describe('Property ZIP. Restricts the union to inspectors whose service area covers it; omitted means the geographic filter cannot run.'),
            timeSlot: z.enum(['morning', 'afternoon', 'all-day', 'custom']).optional().openapi({ example: 'morning' })
                .describe('The window the customer will book (the same values POST /api/public/book takes). A slot is then offered only when a booking of that window fits it, which is what the booking is judged on, and morning or afternoon offer only starts inside that window. Omitted, a start is offered only when it fits every window (the longest one), so it never turns into a refusal whichever window is chosen.'),
        }).describe('Tenant slot query parameters'),
    },
    responses: {
        200: {
            content: {
                'application/json': {
                    schema: z.object({
                        success: z.boolean().describe('Whether the request succeeded'),
                        data: z.object({
                            slots: z.array(z.object({
                                time: z.string().describe('Slot start time, HH:MM (24h)'),
                                available: z.boolean().describe('Whether at least one qualified inspector is free at this time'),
                            })).describe('Bookable 30-minute slot grid for the requested date'),
                            holidayAdvisory: z.object({
                                date: z.string().describe('Civil date YYYY-MM-DD'),
                                name: z.string().describe('Holiday display name'),
                            }).optional().describe('Present when public holiday policy is advisory and the date is in the catalog'),
                            outsideServiceArea: z.boolean().optional()
                                .describe('Present and true when a propertyZip was supplied and no inspector serves it. Distinguishes "we do not travel there" from "that date is full".'),
                        }).describe('Aggregated slot data'),
                    }).describe('Tenant slots response'),
                },
            },
            description: 'Success',
        },
    },
    operationId: 'getTenantBookingSlots',
}, { scopes: ['read'], tier: 'extended' }));

export const bookingsRoutes = createApiRouter();
// The slot list changes with every booking, block and sync: never cache it, on any status.
bookingsRoutes.use('/slots', async (c, next) => { c.header('Cache-Control', 'no-store'); await next(); });

bookingsRoutes.route('/', bookingProfileRoutes);
bookingsRoutes.route('/', depositIntentRoutes);
bookingsRoutes.route('/', depositDraftIntentRoutes);
bookingsRoutes.openapi(listInspectorsRoute, async (c) => {
    const tenantId = c.get('tenantId') || c.get('requestedTenantSlug');
    if (!tenantId) throw Errors.Forbidden('Tenant context missing.');

    const service = c.var.services.booking;
    const inspectors = await service.listInspectors(tenantId);
    return c.json({ success: true, data: inspectors }, 200); // projection-allow: listInspectors selects id and name only
});
bookingsRoutes.openapi(listPublicServicesRoute, async (c) => {
    const tenantId = c.get('tenantId') || c.get('requestedTenantSlug');
    if (!tenantId) throw Errors.Forbidden('Tenant context missing.');
    const db = getDrizzle(c);
    const rows = await db.select({
        id:              servicesTable.id,
        name:            servicesTable.name,
        description:     servicesTable.description,
        price:           servicesTable.price,
        durationMinutes: servicesTable.durationMinutes,
        active:          servicesTable.active,
        templateId:      servicesTable.templateId,
    }).from(servicesTable)
        .where(eq(servicesTable.tenantId, tenantId))
        .all();
    // Only expose services that are active AND have a template wired up.
    const visible = rows.filter(r => r.active && r.templateId);
    return c.json({
        success: true,
        data: {
            services: visible.map(r => ({
                id:              r.id,
                name:            r.name,
                description:     r.description ?? null,
                price:           r.price,
                durationMinutes: r.durationMinutes ?? null,
            })),
        },
    }, 200);
});
bookingsRoutes.openapi(getAvailabilityRoute, async (c) => {
    // A-17 — public read endpoint: rate-limit like the other public surfaces.
    await checkRateLimit(c, 'availability');

    const { inspectorId } = c.req.valid('param');
    const { start, end, tenant } = c.req.valid('query');

    // A-17 — slug-authoritative tenant resolution (B-16 pattern). The old
    // context fallback (tenantId || requestedTenantSlug) pointed at the fixed
    // tenant in standalone and at NOTHING in saas mode (this path is not
    // slug-routed), so it 403'd there. No context fallback.
    const tenantRow = await getDrizzle(c)
        .select({ id: tenants.id })
        .from(tenants).where(eq(tenants.slug, tenant)).get();
    if (!tenantRow) throw Errors.NotFound('Tenant not found.');
    const tenantId = tenantRow.id;

    const startDate = start || new Date().toISOString().split('T')[0];
    const endDate = end || new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];

    const service = c.var.services.booking;
    const result = await service.getAvailability(tenantId, inspectorId, startDate, endDate);
    return c.json({ success: true, data: result }, 200); // projection-allow: getAvailability names the columns of the schedule rows it returns (anonymous read)
});
bookingsRoutes.route('/', createBookingRoutes);
bookingsRoutes.route('/', agreementRoutes);
bookingsRoutes.route('/', publicGeocodeRoutes);
bookingsRoutes.openapi(getTenantSlotsRoute, async (c) => {
    await checkRateLimit(c, 'availability');
    const { tenant, date, serviceIds, inspectorId, propertyZip, timeSlot } = c.req.valid('query');
    const tenantRow = await getDrizzle(c).select({ id: tenants.id })
        .from(tenants).where(eq(tenants.slug, tenant)).get();
    if (!tenantRow) throw Errors.NotFound('Tenant not found.');
    const ids = serviceIds ? serviceIds.split(',').filter(Boolean) : [];
    // Offer only the slots a booking of this length fits: the chosen services' minutes, or the default
    // window. The booking itself is judged over the same length (see booking-window.ts).
    const totalMin = await c.var.services.booking.serviceTotalMinutes(tenantRow.id, ids);
    const windowMin = timeSlot ? bookingWindowMin(totalMin, timeSlot) : widestBookingWindowMin(totalMin);
    const all = await c.var.services.booking.getTenantSlots(
        tenantRow.id, date, ids, undefined, propertyZip ?? null, windowMin,
    );
    const slots = all.slots.map(s => ({
        time: s.time,
        available: (inspectorId ? s.inspectorIds.includes(inspectorId) : s.available)
            // A named window offers only starts inside it; `custom` names a time the page does not choose from this list.
            && (!timeSlot || timeSlot === 'custom' || slotSatisfiesWindow(s.time, timeSlot, null)),
    }));
    return c.json({
        success: true,
        data: {
            slots, // projection-allow: slots are literals of a time and an availability flag built just above; the public booking page offers them by design
            ...(all.holidayAdvisory ? { holidayAdvisory: all.holidayAdvisory } : {}),
            // IA-26 keeps inspector identities server-side, but "nobody
            // serves your area" is about the CLIENT's property, not about
            // who we employ — and a silent empty grid would send them
            // hunting through dates for a slot that cannot exist.
            ...(all.outsideServiceArea ? { outsideServiceArea: true } : {}),
        },
    }, 200);
});

/** Registration order, mounts included. Drives `BookingsApi`; a test pins it to what `bookingsRoutes` really registered. */
export const bookingsRouteParts = [
    mounted('/', bookingProfileRoutes, bookingProfileRouteConfigs),
    mounted('/', depositIntentRoutes, depositIntentRouteConfigs),
    mounted('/', depositDraftIntentRoutes, depositDraftIntentRouteConfigs),
    listInspectorsRoute,
    listPublicServicesRoute,
    getAvailabilityRoute,
    mounted('/', createBookingRoutes, createBookingRouteConfigs),
    mounted('/', agreementRoutes, agreementRouteConfigs),
    mounted('/', publicGeocodeRoutes, publicGeocodeRouteConfigs),
    getTenantSlotsRoute,
] as const;

export type BookingsApi = ApiOf<typeof bookingsRouteParts>;
