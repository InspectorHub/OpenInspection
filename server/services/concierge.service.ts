import { drizzle } from 'drizzle-orm/d1';
import { and, eq } from 'drizzle-orm';
import {
    inspections,
    conciergeConfirmTokens,
    users,
} from '../lib/db/schema';
import { Errors } from '../lib/errors';
import { logger } from '../lib/logger';
import { hashToken } from '../lib/token-hash';
import { PeopleService } from './people.service';
import { createConciergeBooking } from './concierge/create-booking';
import { confirmBookingByClient, resolveTokenView } from './concierge/confirm';
import { visibleInspectionsCondition, type InspectionScope } from '../lib/inspection/visibility';
import type { EmailService } from './email.service';
import type { PlanQuotaGuard } from '../features/plan-quota/guard';

/**
 * Agent Accounts A3 — Concierge state machine service.
 *
 * Per-tenant concierge_review_required toggles between:
 *   - Auto mode (default, OFF):  agent submits -> client gets magic link immediately
 *   - Reviewer mode (ON):        agent submits -> inspector approves -> client gets magic link
 *
 * State machine:
 *   agent submits  ─┬─> 'awaiting_inspector' ── approveByInspector ──> 'awaiting_client'
 *                   └─> 'awaiting_client' (default)
 *   awaiting_client ── confirmByClient ──> NULL + inspection.status='confirmed'
 *
 * Tokens: 7-day TTL, single-use, marked via `confirmed_at` timestamp.
 */

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface ConciergeBookParams {
    tenantId: string;
    agentUserId: string;
    /**
     * Naming the inspector is OPTIONAL — a hold with nobody assigned is the
     * normal case when the agent takes whoever is free. Two forms are accepted
     * because two callers know two different things: a booking form knows the
     * inspector's user id (what the company profile publishes), while the
     * contact id is the identifier the tenant's own contact list uses.
     */
    inspectorUserId?: string;
    inspectorContactId?: string;
    date: string;
    timeSlot: string;
    propertyAddress: string;
    clientName: string;
    clientEmail: string;
    clientPhone?: string;
    /** Services the agent picked; snapshotted onto the hold for pricing. */
    services?: { serviceId: string }[];
    agreementRequired: boolean;
    paymentRequired: boolean;
}

export interface ConciergeBookResult {
    inspectionId: string;
    status: 'awaiting_inspector' | 'awaiting_client';
}

export interface ConciergeTokenView {
    inspection: {
        id: string;
        tenantId: string;
        tenantSlug: string;
        propertyAddress: string;
        date: string;
        clientName: string | null;
        clientEmail: string | null;
        agreementRequired: boolean;
        inspectorId: string | null;
    };
    inspector: {
        name: string | null;
        photoUrl: string | null;
        email: string | null;
    } | null;
    expired: boolean;
    alreadyConfirmed: boolean;
}

function mintToken(): string {
    // 32 bytes -> 64 hex chars. crypto.randomUUID() is 16 random bytes; concatenate
    // two without dashes for full 256-bit entropy.
    return (
        crypto.randomUUID().replace(/-/g, '') +
        crypto.randomUUID().replace(/-/g, '')
    );
}


export class ConciergeService {
    /**
     * `emailFor`: each send uses the email service of the tenant it is for (an
     * agent session carries none). `planQuota`: free-tier usage guard, present
     * only where `hasUsageQuota` (see deployment-profile.ts); undefined in
     * standalone, where booking stays unlimited. See `consumeInspection`.
     */
    constructor(
        private db: D1Database,
        private emailFor: (tenantId: string) => Promise<EmailService>,
        private appBaseUrl: string,
        private planQuota?: PlanQuotaGuard,
    ) {}

    private getDrizzle() {
        return drizzle(this.db);
    }

    /**
     * Step 1 of the concierge flow — see `createConciergeBooking` in
     * `./concierge/create-booking.ts` for the implementation.
     */
    async createBooking(params: ConciergeBookParams): Promise<ConciergeBookResult> {
        return createConciergeBooking(
            {
                db: this.db,
                emailFor: this.emailFor,
                appBaseUrl: this.appBaseUrl,
                planQuota: this.planQuota,
                mintTokenAndEmailClient: this.mintTokenAndEmailClient.bind(this),
            },
            params,
        );
    }

    /**
     * Step 2 (reviewer mode only). Inspector approves the draft: flips
     * `concierge_status` from 'awaiting_inspector' to 'awaiting_client',
     * mints the magic-link token, sends the client confirm email.
     */
    async approveByInspector(inspectionId: string, tenantId: string): Promise<void> {
        const db = this.getDrizzle();
        const insp = await db
            .select()
            .from(inspections)
            .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)))
            .get();
        if (!insp) throw Errors.NotFound('Inspection not found');
        if (insp.conciergeStatus !== 'awaiting_inspector') {
            throw Errors.Conflict('Inspection is not awaiting inspector approval');
        }
        // Resolve the client via the inspection_people primary-client join
        // (insp.clientEmail is a frozen legacy cache, dropped Task 13).
        const client = await new PeopleService({ DB: this.db }).getPrimaryClient(tenantId, inspectionId);
        if (!client?.email) {
            throw Errors.BadRequest('Inspection has no client email on file');
        }

        // Resolve inspector for the email payload.
        let inspectorName = 'your inspector';
        if (insp.inspectorId) {
            const inspector = await db
                .select({ name: users.name, email: users.email })
                .from(users)
                .where(eq(users.id, insp.inspectorId))
                .get();
            inspectorName = inspector?.name ?? inspector?.email ?? inspectorName;
        }

        await db
            .update(inspections)
            .set({ conciergeStatus: 'awaiting_client' })
            .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)));

        await this.mintTokenAndEmailClient(inspectionId, tenantId, client.email, {
            propertyAddress: insp.propertyAddress,
            date: insp.date,
            inspectorName,
        });
        logger.info('concierge.approveByInspector', { tenantId, inspectionId });
    }

    /**
     * Step 3 (final) — see `confirmBookingByClient` in
     * `./concierge/confirm.ts` for the implementation.
     */
    async confirmByClient(token: string): Promise<{ inspectionId: string }> {
        return confirmBookingByClient({ db: this.db, emailFor: this.emailFor }, token);
    }

    /**
     * Read-only token resolution for the public /confirm/<token> page — see
     * `resolveTokenView` in `./concierge/confirm.ts` for the implementation.
     */
    async resolveToken(token: string): Promise<ConciergeTokenView | null> {
        return resolveTokenView({ db: this.db, emailFor: this.emailFor }, token);
    }


    /**
     * Lists awaiting_inspector concierge inspections for the inspector
     * dashboard's UPCOMING substate. Used by GET /api/inspections/dashboard
     * + the dashboard count widget.
     */
    async listAwaitingInspector(tenantId: string, scope: InspectionScope): Promise<{ count: number }> {
        const db = this.getDrizzle();
        const rows = await db
            .select({ id: inspections.id })
            .from(inspections)
            .where(
                and(
                    eq(inspections.tenantId, tenantId),
                    eq(inspections.conciergeStatus, 'awaiting_inspector'),
                    // The dashboard's pending count is over the inspections the caller can see.
                    visibleInspectionsCondition(db, scope, tenantId),
                ),
            )
            .all();
        return { count: rows.length };
    }

    // -------------------------------------------------------------------------
    // Private helpers
    // -------------------------------------------------------------------------

    private async mintTokenAndEmailClient(
        inspectionId: string,
        tenantId: string,
        clientEmail: string,
        emailPayload: { propertyAddress: string; date: string; inspectorName: string },
    ): Promise<void> {
        const db = this.getDrizzle();
        const token = mintToken();
        await db.insert(conciergeConfirmTokens).values({
            // Tier-1: hash only (single-use magic link). The plaintext lives in
            // the email and nowhere else.
            id: crypto.randomUUID(),
            tokenHash: await hashToken(token),
            inspectionId,
            tenantId,
            clientEmail,
            expiresAt: new Date(Date.now() + TOKEN_TTL_MS),
            confirmedAt: null,
            createdAt: new Date(),
        });
        const confirmUrl = `${this.appBaseUrl.replace(/\/$/, '')}/confirm/${encodeURIComponent(token)}`;
        try {
            await (await this.emailFor(tenantId)).sendConciergeClientConfirm(clientEmail, {
                token,
                confirmUrl,
                propertyAddress: emailPayload.propertyAddress,
                date: emailPayload.date,
                inspectorName: emailPayload.inspectorName,
            });
        } catch (err) {
            // Surface the token via DB even if email delivery flakes; an inspector
            // can copy the link manually from a future admin tool. For A3 we just
            // log + continue so the state transition isn't blocked.
            logger.warn('concierge.clientConfirmEmail.failed', {
                tenantId,
                inspectionId,
                error: err instanceof Error ? err.message : String(err),
            });
        }
    }
}

