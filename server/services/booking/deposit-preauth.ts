/**
 * The deposit hold a public booking is submitted with (issue #509).
 *
 * The visitor's card is authorized BEFORE the booking exists, so a declined
 * card can never leave a confirmed booking behind. This module owns the
 * server side of that hold: verifying it against the deposit the server
 * computed, capturing it once the booking rows exist, and replaying a
 * submission whose capture already happened (the crash window between
 * capture and the response reaching the browser).
 *
 * What is verified, and why each check is load-bearing:
 *
 *   - status `requires_capture` — the hold is a live authorization, funds
 *     reserved and not moved. A `succeeded` intent is the replay case below,
 *     not a hold; anything else (a decline, a cancelled intent, one still
 *     awaiting a card) must not create a booking.
 *   - kind `deposit-pending`, tenant, draft token, amount, currency — the
 *     hold is the one THIS draft minted, for exactly what THIS booking owes.
 *     An intent minted for another draft, another company, or a different
 *     selection (the visitor changed services after paying) is refused.
 *   - no ledger row for this intent yet — a hold that already paid for a
 *     booking cannot pay for a second one.
 *
 * The ledger row itself is still written by the Stripe webhook, not here:
 * capture stamps `kind: 'deposit'` + the inspection id onto the intent first,
 * so the `payment_intent.succeeded` event the capture fires carries what the
 * webhook needs. This module never records money — it only verifies the hold
 * and asks Stripe to settle it.
 */
import { and, eq } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { z } from 'zod';
import { inspections, orderPayments, tenantConfigs } from '../../lib/db/schema';
import { Errors } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { tenantStripeKeys, companyStripeKeysComplete } from '../../lib/integrations/stripe-keys';
import { verifyDepositPreauthIntent, DepositPreauthMismatchError } from '../../lib/stripe-helpers';
import { resolveBookingDepositCents } from './deposit';
import type { DeploymentProfile } from '../../lib/deployment-profile';
import type { PublicBookingSchema } from '../../lib/validations/booking.schema';
import type { HonoConfig } from '../../types/hono';

/** The booking a replayed submission already created. */
export interface PreauthReplayBooking {
    inspectionId: string;
    requestId: string;
    inspectionIds: string[];
    depositRequiredCents: number;
    depositPrepaidCents: number;
}

export type DepositPreauthResult =
    | { status: 'verified'; paymentIntentId: string; amountCents: number }
    | { status: 'replay'; booking: PreauthReplayBooking };

interface PreauthEnv {
    env: HonoConfig['Bindings'];
    profile: DeploymentProfile;
    db: DrizzleD1Database;
    tenantId: string;
}

async function stripeServiceFor(env: HonoConfig['Bindings'], profile: DeploymentProfile, tenantId: string) {
    const keys = await tenantStripeKeys({ env, profile, tenantId });
    if (!keys) return null;
    const { StripeService } = await import('../../services/stripe.service');
    return new StripeService(keys.secretKey);
}

/**
 * Verifies the hold a booking submission presents. Returns `verified` when
 * the hold may be captured after the rows exist, or `replay` when the money
 * already settled and the booking it paid for is returned instead of a
 * second one being created. Throws (400/503) for anything that must not
 * create a booking.
 */
export async function verifyDepositPreauth(
    args: PreauthEnv & {
        paymentIntentId: string;
        draftToken: string;
        expectedCents: number;
        currency: string;
    },
): Promise<DepositPreauthResult> {
    const { env, profile, db, tenantId, paymentIntentId, draftToken, expectedCents, currency } = args;
    const svc = await stripeServiceFor(env, profile, tenantId);
    if (!svc) {
        throw Errors.ServiceUnavailable('Online payment is not set up for this inspector.');
    }

    let intent;
    try {
        intent = await svc.retrievePaymentIntent(paymentIntentId);
    } catch (err) {
        logger.error('booking.deposit-preauth.retrieve.failed', { tenantId }, err instanceof Error ? err : undefined);
        throw Errors.ServiceUnavailable('The deposit payment could not be verified. Please try again.');
    }

    // The crash window: the first submission captured the hold and created
    // the booking, but the response never reached the browser, so the visitor
    // submitted again. The intent's metadata names the inspection the first
    // submission stamped on it before capturing — return that booking rather
    // than creating a second one on a hold that no longer exists.
    if (intent.status === 'succeeded') {
        // metadata is a plain object on a retrieved intent; no `?.` needed.
        const inspectionId = intent.metadata.inspectionId;
        const booking = inspectionId
            ? await findBookingForInspection(db, tenantId, inspectionId, paymentIntentId)
            : null;
        if (booking) return { status: 'replay', booking };
        logger.warn('booking.deposit-preauth.replay.unresolved', { tenantId });
        throw Errors.BadRequest('This deposit has already been collected. Please contact the inspector — do not pay again.');
    }

    try {
        verifyDepositPreauthIntent(intent, { tenantId, draftToken, amountCents: expectedCents, currency });
    } catch (err) {
        if (err instanceof DepositPreauthMismatchError) {
            logger.warn('booking.deposit-preauth.mismatch', { tenantId, error: err.message });
            throw Errors.BadRequest('The deposit payment could not be verified. Please pay the deposit again.');
        }
        throw err;
    }

    // A hold that already paid for a booking cannot pay for another. The
    // webhook writes the row on settlement, so a row here with a still-open
    // hold is inconsistent state — fail closed either way.
    const used = await db.select({ id: orderPayments.id }).from(orderPayments)
        .where(and(
            eq(orderPayments.tenantId, tenantId),
            eq(orderPayments.provider, 'stripe'),
            eq(orderPayments.providerRef, paymentIntentId),
        )).get();
    if (used) {
        throw Errors.BadRequest('This deposit has already been used for a booking. Please pay the deposit again.');
    }

    return { status: 'verified', paymentIntentId: intent.id, amountCents: intent.amount };
}

/**
 * The pre-write deposit gate for a booking submission: resolve what the
 * booking owes and, when a deposit is due AND this company can take cards,
 * require a verified hold — or replay the booking the hold already paid
 * for. `not-required` covers every other case: no deposit configured, the
 * company cannot take cards (the booking proceeds as before, deposit owed
 * and collected afterwards), or the resolve itself failed (the deposit is
 * unknown, so enforcement cannot run and the booking falls back to today's
 * path — the snapshot below treats the same failure the same way).
 *
 * Lives here rather than in fulfill-booking so the file that writes rows
 * stays under the size ratchet: the gate is the hold's concern, and the
 * caller only branches on the three outcomes.
 */
export type RequireDepositPreauthResult =
    | { status: 'not-required'; expectedDepositCents: number | null }
    | { status: 'verified'; expectedDepositCents: number; paymentIntentId: string; amountCents: number }
    | { status: 'replay'; expectedDepositCents: number; booking: PreauthReplayBooking };

export async function requireDepositPreauth(
    args: PreauthEnv & {
        // The whole public-booking body: the gate reads services (what the
        // deposit is computed from) and depositPreauth (the hold presented),
        // and the caller passes the validated submission as-is. A narrow
        // pick type would reject that body under exactOptionalPropertyTypes.
        body: z.infer<typeof PublicBookingSchema>;
    },
): Promise<RequireDepositPreauthResult> {
    const { env, profile, db, tenantId, body } = args;
    const serviceIds = (body.services ?? []).map(s => s.serviceId);
    let expectedDepositCents: number | null = null;
    try {
        expectedDepositCents = await resolveBookingDepositCents(db, tenantId, serviceIds);
    } catch (e) {
        logger.error('booking.deposit.resolve.failed', { tenantId }, e instanceof Error ? e : undefined);
    }
    if (expectedDepositCents == null || expectedDepositCents <= 0
        || !(await companyStripeKeysComplete({ env, profile, tenantId }))) {
        return { status: 'not-required', expectedDepositCents };
    }
    const preauth = body.depositPreauth;
    if (!preauth) {
        throw Errors.BadRequest('This booking requires a deposit before it can be confirmed. Please pay the deposit first.');
    }
    const cfg = await db.select({ currency: tenantConfigs.currency })
        .from(tenantConfigs).where(eq(tenantConfigs.tenantId, tenantId)).get();
    const verified = await verifyDepositPreauth({
        env, profile, db, tenantId,
        paymentIntentId: preauth.paymentIntentId,
        draftToken: preauth.draftToken,
        expectedCents: expectedDepositCents,
        currency: cfg?.currency ?? 'USD',
    });
    if (verified.status === 'replay') {
        return { status: 'replay', expectedDepositCents, booking: verified.booking };
    }
    return { status: 'verified', expectedDepositCents, paymentIntentId: verified.paymentIntentId, amountCents: verified.amountCents };
}

/**
 * Captures a verified hold once the booking rows exist. Stamps the intent
 * with the inspection id first (see StripeService.captureDepositPreauth), so
 * the settlement event reconciles through the webhook. Returns the amount
 * that settled, in cents. Throws 503 when Stripe refuses: the caller
 * retracts the booking it just created, so a failed capture never leaves a
 * confirmed booking behind.
 */
export async function captureDepositPreauth(
    args: PreauthEnv & { paymentIntentId: string; inspectionId: string },
): Promise<number> {
    const { env, profile, tenantId, paymentIntentId, inspectionId } = args;
    const svc = await stripeServiceFor(env, profile, tenantId);
    if (!svc) {
        throw Errors.ServiceUnavailable('Online payment is not set up for this inspector.');
    }
    let captured;
    try {
        captured = await svc.captureDepositPreauth(paymentIntentId, inspectionId);
    } catch (err) {
        logger.error('booking.deposit-preauth.capture.failed', { inspectionId: inspectionId.slice(0, 8) }, err instanceof Error ? err : undefined);
        throw Errors.ServiceUnavailable('The deposit could not be collected, so no booking was made. Please try again.');
    }
    if (captured.status !== 'succeeded') {
        logger.error('booking.deposit-preauth.capture.unsettled', { inspectionId: inspectionId.slice(0, 8), status: captured.status });
        throw Errors.ServiceUnavailable('The deposit could not be collected, so no booking was made. Please try again.');
    }
    // amount_received is what settled on a succeeded intent; the SDK types
    // it non-null, so no `?? amount` fallback is needed.
    return captured.amount_received;
}

/**
 * The booking an already-settled hold paid for, for a replayed submission.
 * Null when the inspection does not exist in this tenant — a succeeded
 * intent that names nothing is not a booking to return.
 */
export async function findBookingForInspection(
    db: DrizzleD1Database,
    tenantId: string,
    inspectionId: string,
    paymentIntentId: string,
): Promise<PreauthReplayBooking | null> {
    const row = await db.select({
        requestId: inspections.requestId,
        depositRequiredCents: inspections.depositRequiredCents,
    }).from(inspections)
        .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)))
        .get();
    if (!row || !row.requestId) return null;
    const siblings = await db.select({ id: inspections.id }).from(inspections)
        .where(and(eq(inspections.requestId, row.requestId), eq(inspections.tenantId, tenantId)))
        .all();
    // The webhook may not have landed yet; the deposit the booking froze is
    // what was captured, so it is the prepaid figure until the ledger says otherwise.
    const ledger = await db.select({ amountCents: orderPayments.amountCents }).from(orderPayments)
        .where(and(
            eq(orderPayments.tenantId, tenantId),
            eq(orderPayments.provider, 'stripe'),
            eq(orderPayments.providerRef, paymentIntentId),
        )).get();
    return {
        inspectionId,
        requestId: row.requestId,
        inspectionIds: siblings.map((s) => s.id),
        depositRequiredCents: row.depositRequiredCents ?? 0,
        depositPrepaidCents: ledger?.amountCents ?? row.depositRequiredCents ?? 0,
    };
}
