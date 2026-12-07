import { z } from '@hono/zod-openapi';
import { TimeOffConflictSchema } from './calendar-blocks.schema';
import { createApiResponseSchema } from './shared.schema';

/**
 * F42 — the request-level floor and ceiling on a booking date.
 *
 * The public page used to ship a bare `<input type="date">`: `2020-01-05` (a
 * Sunday six years past) passed every client check, reached the last step, and
 * was refused by the slot scan with "That time slot is no longer available" —
 * wrong about the tense, wrong about the field, and only reachable after the
 * visitor had filled in everything else. The picker now carries `min`/`max`, but
 * a picker is a courtesy: `curl` does not have one, and several browsers accept a
 * typed value outside the range.
 *
 * WHY THE BOUNDS ARE DELIBERATELY SLACK. The exact boundary of "past" is a
 * question about the COMPANY's calendar day, and this schema parses before any
 * tenant has been resolved, so it cannot know that zone. No zone on earth is a
 * full day from UTC (the extremes are UTC-12 and UTC+14), so one day of slack
 * makes a false rejection impossible while still refusing every date that is
 * past by any reading. The tenant-zone-exact refusal belongs where the zone is
 * known — `server/services/booking/booking-admission.ts`, which already resolves
 * it — and this is the bound that holds when nothing else does.
 *
 * The two predicates are exported so the bounds are testable without building a
 * request; the slack itself is not — it is an implementation detail of the
 * "past" predicate, and a test that asserted the constant instead of the
 * behaviour would pass while the comparison was wrong.
 */
const BOOKING_PAST_SLACK_DAYS = 1;
/** Two years is not a schedule, it is a mistyped year. Generous on purpose. */
export const BOOKING_MAX_AHEAD_DAYS = 730;

function utcCivilDay(offsetDays: number): string {
    const d = new Date(Date.now() + offsetDays * 86_400_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    // Assembled from UTC parts rather than sliced off an ISO string: this is a
    // civil-day bucket, and the slice form is the shape the tz gate rejects.
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** False only for a date that is past however it is read. `YYYY-MM-DD` in. */
export function bookingDateIsNotPast(date: string, nowIso = utcCivilDay(-BOOKING_PAST_SLACK_DAYS)): boolean {
    // Civil dates compare correctly as strings — no Date, no zone, no DST.
    return date >= nowIso;
}

/** False for a date so far ahead it can only be a typo. */
export function bookingDateIsWithinHorizon(date: string, lastIso = utcCivilDay(BOOKING_MAX_AHEAD_DAYS)): boolean {
    return date <= lastIso;
}

/**
 * Validation schema for the public booking request.
 *
 * Sprint 1 C-6 — `timeSlot` extended from morning/afternoon to a 4-option
 * window enum. `all-day` collapses to a morning slot internally; `custom`
 * requires a paired `customTime` (HH:mm) — see bookings.ts for the mapping.
 */
export const PublicBookingSchema = z.object({
    // B-16 — the tenant slug from the booking page URL. The submit endpoint
    // has no tenant in its path, and context resolution (SINGLE_TENANT_ID /
    // JWT) does not apply to a public cross-mode endpoint — the slug is the
    // public tenant identifier, resolved server-side exactly like the
    // GET /book/:tenant/:slug page data.
    tenant: z.string().min(1, 'Tenant is required').max(100).openapi({ example: 'acme-inspections' }).describe('Tenant slug from the booking page URL; resolved server-side to the tenant id.'),
    address: z.string().min(5, 'Address is too short').max(500, 'Address is too long').openapi({ example: '123 Main St, City, ST 12345' }).describe('Property address to inspect, free text of at least 5 characters'),
    // The structured half of the address, present when the visitor picked a
    // suggestion from the public autocomplete instead of typing free text.
    //
    // Both stay OPTIONAL and neither is trusted as the last word: `addressZip`
    // is the lenient client-side parse of Google's secondary text, and the
    // server re-resolves `addressPlaceId` through Places Details to get the
    // authoritative ZIP and the coordinates. A booking typed by hand — or made
    // on a deployment with no Places key — still submits, and simply has no
    // geocode. That absence is reported by the routing decision rather than
    // being invented as (0,0).
    addressZip: z.string().trim().min(3).max(10).optional().openapi({ example: '78701' })
        .describe('ZIP hint from the selected autocomplete suggestion. Re-resolved server-side when a placeId is supplied.'),
    addressPlaceId: z.string().trim().min(8).max(200).optional().openapi({ example: 'ChIJxxx' })
        .describe('Google place id of the selected suggestion. Resolved server-side to the property coordinates used by `closest` routing.'),
    clientName: z.string().min(1, 'Client name is required').max(200, 'Client name is too long').openapi({ example: 'John Doe' }).describe('Name of the client booking the inspection'),
    clientEmail: z.string().email('Invalid email address').max(254, 'Email address is too long').openapi({ example: 'john@example.com' }).describe('Client email address. The confirmation email goes here, and the client contact is matched or created by it'),
    // F42 — the bounds are enforced by the two object-level refinements below,
    // not here: a `.refine()` on the field would wrap it in a ZodEffects, and
    // this object is registered with `.openapi('PublicBooking')` for the MCP
    // surface. Same reason the `customTime` rule sits down there.
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date format (YYYY-MM-DD)')
        .openapi({ example: '2026-04-15' })
        .describe('Requested inspection date, YYYY-MM-DD. Must not be in the past, and must be within two years.'),
    timeSlot: z.enum(['morning', 'afternoon', 'all-day', 'custom']).openapi({ example: 'morning' }).describe('Requested window: morning (8:00-12:00), afternoon (12:00-16:00), all-day (8:00-17:00) or custom, which needs customTime. Any free slot inside the window satisfies it'),
    customTime: z.string().regex(/^\d{2}:\d{2}$/, 'Invalid time format (HH:mm)').optional().openapi({ example: '13:30' }).describe('Requested start time as HH:mm in the company\'s timezone. Required when timeSlot is custom'),
    // IA-26 — optional. Omit for company-level auto-assign (the server picks the
    // first available qualified inspector). Supply to target a specific inspector
    // (per-inspector deep link / allowInspectorChoice dropdown). If supplied and
    // the inspector is unavailable or belongs to a different tenant the request
    // is rejected; the server will NOT silently reassign to a free inspector.
    inspectorId: z.string().trim().min(1).optional().openapi({ example: '550e8400-e29b-41d4-a716-446655440000' }).describe('Optional inspector id. Omit for company-level auto-assign; supply to target a specific inspector (deep link / inspector-choice flow).'),
    turnstileToken: z.string().max(2048).optional().openapi({ example: '0.xtoken...' }).describe('Token from the Turnstile bot challenge on the booking page. Required where the deployment enforces the challenge; verified server-side'),
    // Sprint 2 S2-2 — Multi-inspection per request. Customer can pick multiple
    // services in a single visit. When omitted (legacy single-service flow),
    // the server still creates a one-inspection request to keep the data model
    // uniform. `serviceIds` are tenant Service entries; their templateId is
    // resolved server-side.
    services: z.array(z.object({
        serviceId: z.string().min(1).max(100).openapi({ example: '550e8400-e29b-41d4-a716-446655440000' }).describe('Id of a service offered by this company; each service creates its own inspection, and a service with no template is refused'),
    })).min(1).max(10).optional().openapi({ description: 'Optional list of services to book in one visit (1-10)' }),
    // UC-A-1 — agent referral attribution. The `?ref=<agentSlug>` query param
    // on /book/<inspectorSlug> flows through the form as a hidden field. Server
    // resolves the slug to a global agent user, finds their active link to
    // this tenant, and persists the linked inspectorContactId on
    // inspections.referredByAgentId.
    agentRefSlug: z.string().min(2).max(64).optional().openapi({ example: 'jane-tester' }).describe('Slug of the referring agent, from the ?ref= link on the booking page. When the agent is actively linked to this company the inspection is attributed to them; otherwise it is ignored'),
    // Track L (D6, path A) — unchecked SMS opt-in. When true, the submit records a
    // `granted` SMS consent event (captured_via=booking_form) for the client contact.
    smsOptin: z.boolean().optional().openapi({ example: false }).describe('Client self-book SMS opt-in (TCPA consent). When true, records a granted consent event.'),
    // Issue #509 — the card hold this booking is submitted with. When the
    // workspace asks for a deposit and can take cards, the booking is only
    // created once the server has verified this hold (status
    // `requires_capture`, this draft, exactly the deposit owed) and captured
    // it — a declined card must not leave a confirmed booking behind.
    // Omitted when no deposit is due, or when the company cannot take cards
    // (then the deposit stays owed and is collected afterwards, as before).
    depositPreauth: z.object({
        paymentIntentId: z.string().trim().min(1).max(100).openapi({ example: 'pi_3O...' }).describe('Stripe PaymentIntent id of the pre-booking deposit hold, minted through POST /api/public/book/:tenant/deposit-intent.'),
        draftToken: z.string().trim().min(1).max(100).openapi({ example: '550e8400-e29b-41d4-a716-446655440000' }).describe('The booking draft token the hold was minted for; must match the intent metadata.'),
    }).optional().openapi({ description: 'Pre-booking deposit hold, required when a deposit is due and the company can take cards.' }),
    // The language the client asked to be addressed in, stored on their
    // contact. Optional with NO default: an omitted choice must stay NULL,
    // because a stored value is a stated preference and only a stated
    // preference is evidence that anyone wants another language.
    //
    // Typed as a free BCP-47 tag rather than an enum so an unrecognised
    // language can never reject a booking over a cosmetic field; the service
    // reduces it to a locale we have messages for, or to NULL.
    locale: z.string().trim().min(2).max(35).optional().openapi({ example: 'es-419' }).describe("Client's preferred language as a BCP-47 tag; reduced server-side to a supported locale, or ignored when unsupported."),
}).refine(
    (data) => data.timeSlot !== 'custom' || !!data.customTime,
    { message: 'customTime is required when timeSlot is custom', path: ['customTime'] },
).refine(
    (data) => bookingDateIsNotPast(data.date),
    // Names the DATE. The message this replaces — "That time slot is no longer
    // available. Please pick another time." — named the time, so a visitor who
    // asked for a Sunday six years ago was sent back to change the one field
    // that was not the problem.
    { message: 'That date has already passed. Please pick a date from today onwards.', path: ['date'] },
).refine(
    (data) => bookingDateIsWithinHorizon(data.date),
    { message: 'That date is too far ahead to book. Please pick a date within the next two years.', path: ['date'] },
).openapi('PublicBooking');

/**
 * Validation schema for recurring weekly availability.
 */
export const AvailabilitySchema = z.object({
    inspectorId: z.string().trim().min(1).optional().openapi({ example: '550e8400-e29b-41d4-a716-446655440000' }).describe('Inspector whose weekly schedule is replaced. Defaults to the caller; only owners and managers may name another inspector.'),
    slots: z.array(z.object({
        dayOfWeek: z.number().min(0).max(6).openapi({ example: 1 }).describe('Day of the week the slot recurs on, counted from Sunday as 0 through Saturday as 6.'),
        startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Invalid time format (HH:mm)').openapi({ example: '09:00' }).describe('Time of day the availability window opens, as a 24-hour HH:mm wall-clock time.'),
        endTime: z.string().regex(/^\d{2}:\d{2}$/, 'Invalid time format (HH:mm)').openapi({ example: '17:00' }).describe('Time of day the availability window closes, as a 24-hour HH:mm wall-clock time.'),
    })).min(0).openapi({ description: 'List of weekly availability slots (empty array clears all slots)' }),
}).openapi('Availability');

/**
 * Validation schema for date-specific availability overrides.
 */
export const OverrideSchema = z.object({
    inspectorId: z.string().trim().min(1).optional().openapi({ example: '550e8400-e29b-41d4-a716-446655440000' }).describe('Inspector the override applies to. Defaults to the caller; only owners and managers may name another inspector.'),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date format (YYYY-MM-DD)').openapi({ example: '2024-04-16' }).describe('Calendar date the override applies to, as YYYY-MM-DD.'),
    isAvailable: z.boolean().openapi({ example: false }).describe('False blocks the date so no booking slots are offered; true replaces the weekly schedule for that date with the start and end time given.'),
    startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Invalid time format (HH:mm)').optional().nullable().openapi({ example: '09:00' }).describe('Opening time of the replacement window as 24-hour HH:mm; used when isAvailable is true and omitted or null for a blocked date.'),
    endTime: z.string().regex(/^\d{2}:\d{2}$/, 'Invalid time format (HH:mm)').optional().nullable().openapi({ example: '17:00' }).describe('Closing time of the replacement window as 24-hour HH:mm; used when isAvailable is true and omitted or null for a blocked date.'),
}).openapi('Override');

/**
 * Response Schemas
 */
export const InspectorsResponseSchema = createApiResponseSchema(z.array(z.object({
    id: z.string().trim().min(1).openapi({ example: '550e8400-e29b-41d4-a716-446655440000' }),
    // Nullable because an account may carry no name. It used to be `string`,
    // which the service satisfied by returning the local part of the mailbox —
    // a contract that promised a name and was kept by inventing one.
    name: z.string().nullable().openapi({ example: 'Jane Smith' }).describe("The inspector's name, or null when the account has none"),
}))).openapi('InspectorsResponse');

export const AvailabilityResponseSchema = createApiResponseSchema(z.object({
    bookedSlots: z.array(z.string()).openapi({ example: ['2024-04-15T09:00:00Z'] }),
    overrides: z.array(z.object({
        date: z.string().openapi({ example: '2026-07-10' }).describe('Calendar date the override applies to, YYYY-MM-DD.'),
        isAvailable: z.boolean().describe('False blocks the date; true replaces the weekly window for that date.'),
        startTime: z.string().nullable().describe('Opening time HH:mm of the replacement window, or null.'),
        endTime: z.string().nullable().describe('Closing time HH:mm of the replacement window, or null.'),
    })).openapi({ description: 'Date-specific overrides inside the requested range' }),
    baseAvailability: z.array(z.object({
        dayOfWeek: z.number().int().describe('Day of the week, Sunday as 0 through Saturday as 6.'),
        startTime: z.string().describe('Window opening time, HH:mm.'),
        endTime: z.string().describe('Window closing time, HH:mm.'),
    })).openapi({ description: 'Standard weekly availability windows' }),
})).openapi('AvailabilityResponse');

export const BookingResponseSchema = createApiResponseSchema(z.object({
    success: z.boolean().openapi({ example: true }),
    // Single-service legacy callers still get the first inspection's id here.
    inspectionId: z.string().trim().min(1).openapi({ example: '550e8400-e29b-41d4-a716-446655440000' }),
    // Sprint 2 S2-2 — request grouping is always present, even for single-service bookings.
    requestId: z.string().optional().openapi({ example: 'req-abc12345' }),
    inspectionIds: z.array(z.string().trim().min(1)).optional().openapi({ description: 'All inspection ids in the request' }),
    // What the booking OWES up front, frozen at this moment. 0 (the default for
    // every workspace) means no payment step is shown.
    depositRequiredCents: z.number().int().optional().openapi({ example: 9000 })
        .describe('Deposit owed on this booking in integer cents; 0 when the workspace asks for none.'),
    // What of that deposit was already collected with this submission — the
    // pre-booking hold, captured once the booking existed. Present when a
    // hold was verified and captured; the confirmation step reads it to show
    // "deposit collected" instead of offering payment again. The ledger row
    // itself is still written by the Stripe webhook.
    depositPrepaidCents: z.number().int().optional().openapi({ example: 9000 })
        .describe('Deposit collected with this booking in integer cents, via the pre-booking card hold. Absent when no hold was presented.'),
})).openapi('BookingResponse');

export const AvailabilityListResponseSchema = createApiResponseSchema(z.array(z.object({
    id: z.string().trim().min(1),
    tenantId: z.string(),
    dayOfWeek: z.number(),
    startTime: z.string(),
    endTime: z.string(),
    inspectorId: z.string().trim().min(1),
    createdAt: z.string(),
}))).openapi('AvailabilityListResponse');

export const OverrideListResponseSchema = createApiResponseSchema(z.array(z.object({
    id: z.string().trim().min(1),
    tenantId: z.string(),
    date: z.string(),
    isAvailable: z.boolean(),
    startTime: z.string().nullable(),
    endTime: z.string().nullable(),
    inspectorId: z.string().trim().min(1),
    createdAt: z.string(),
    /** Which connected calendar the row was imported from; null for a manual (hand-entered) override. */
    source: z.enum(['google', 'apple']).nullable().describe('Calendar provider the entry was synced from, or null for a manual override. Synced entries cannot be removed through this API.'),
}))).openapi('OverrideListResponse');

export const OverrideResponseSchema = createApiResponseSchema(z.object({
    override: z.object({
        id: z.string().trim().min(1),
        date: z.string(),
        isAvailable: z.boolean(),
        startTime: z.string().nullable(),
        endTime: z.string().nullable(),
        inspectorId: z.string().trim().min(1),
    }),
    conflicts: z.array(TimeOffConflictSchema).describe('Booked inspections a blocking override covers (empty for extra hours). Informational: creating the override never requires acting on it.'),
})).openapi('OverrideResponse');
