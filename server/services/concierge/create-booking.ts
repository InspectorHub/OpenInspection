/**
 * Step 1 of the concierge flow (agent submits a booking hold).
 *
 * Split out of `../concierge.service.ts` (file-size cap). The class keeps a
 * thin delegating `createBooking` method; the implementation takes its
 * dependencies explicitly so the service stays the only place that owns them.
 */

import { drizzle } from 'drizzle-orm/d1';
import { and, eq, isNull } from 'drizzle-orm';
import {
    inspections,
    tenantConfigs,
    contacts,
    contactRoleProfiles,
} from '../../lib/db/schema';
import { Errors } from '../../lib/errors';
import { resolveHoldInspector, resolveInvitingUser, attachHoldServices } from './hold-inputs';
import { INSPECTION_STATUS } from '../../../packages/domain/src/status/inspection-status';
import { logger } from '../../lib/logger';
import { syncInspectionAssignments } from '../../lib/db/assignment-links';
import { PeopleService } from '../people.service';
import { ContactService } from '../contact.service';
import type { EmailService } from '../email.service';
import type { PlanQuotaGuard } from '../../features/plan-quota/guard';
import type { ConciergeBookParams, ConciergeBookResult } from '../concierge.service';

/** Everything `createConciergeBooking` needs from the owning service. */
export interface CreateBookingDeps {
    db: D1Database;
    emailFor: (tenantId: string) => Promise<EmailService>;
    appBaseUrl: string;
    planQuota?: PlanQuotaGuard | undefined;
    mintTokenAndEmailClient: (
        inspectionId: string,
        tenantId: string,
        clientEmail: string,
        emailPayload: { propertyAddress: string; date: string; inspectorName: string },
    ) => Promise<void>;
}

/**
 * Step 1 of the concierge flow. Verifies the agent ↔ tenant link is active,
 * resolves the inspector (when one was named), reads
 * tenant.concierge_review_required, and creates the hold in the
 * appropriate state. Mints a magic-link token + sends the client confirm
 * email when the tenant is in auto-confirm mode; otherwise sends the
 * inspector-review notification.
 */
export async function createConciergeBooking(deps: CreateBookingDeps, params: ConciergeBookParams): Promise<ConciergeBookResult> {
    const db = drizzle(deps.db);

    // 1. Verify this agent is bound to a live contact in this tenant.
    //    IA-104 — the binding is the contact, so the row we check IS the
    //    row we then file the booking against; there is no second lookup
    //    that could resolve to a different contact.
    const link = await db
        .select({
            id: contacts.id,
            inspectorContactId: contacts.id,
            invitedByUserId: contacts.createdByUserId,
        })
        .from(contacts)
        .where(
            and(
                eq(contacts.agentUserId, params.agentUserId),
                eq(contacts.tenantId, params.tenantId),
                isNull(contacts.agentRevokedAt),
            ),
        )
        .get();
    if (!link) {
        throw Errors.Forbidden('Agent not linked to this tenant');
    }

    // 2. Resolve the inspector, when one was named at all. Either form must
    //    land on a user inside THIS tenant — an id from elsewhere is a
    //    rejection, never a silent unassigned hold.
    const inspector = await resolveHoldInspector(db, params);

    // 3. Read tenant config to decide which mode to enter.
    const cfg = await db
        .select()
        .from(tenantConfigs)
        .where(eq(tenantConfigs.tenantId, params.tenantId))
        .get();
    const reviewRequired = !!cfg?.conciergeReviewRequired;

    // 4. Insert inspection in the appropriate concierge state.
    const inspectionId = crypto.randomUUID();
    const conciergeStatus: 'awaiting_inspector' | 'awaiting_client' =
        reviewRequired ? 'awaiting_inspector' : 'awaiting_client';
    // Quota is consumed only after every precondition check above (agent
    // link active, inspector contact resolved, inspector user resolved)
    // has passed and immediately before the insert that actually creates
    // the inspection — a failed validation must never burn a free
    // tenant's lifetime slot.
    await deps.planQuota?.consumeInspection(params.tenantId);
    await db.insert(inspections).values({
        id: inspectionId,
        tenantId: params.tenantId,
        inspectorId: inspector?.id ?? null,
        propertyAddress: params.propertyAddress,
        date: params.date,
        // A booking someone else placed for the client is a HOLD: it wants
        // an inspection, it does not settle one. The office (or the client's
        // own confirmation) moves it on from here.
        status: INSPECTION_STATUS.REQUESTED,
        paymentStatus: 'unpaid',
        paymentRequired: params.paymentRequired,
        agreementRequired: params.agreementRequired,
        price: 0,
        conciergeStatus,
        createdAt: new Date(),
    });
    // DB-8: mirror assignment into inspection_inspectors link table.
    if (inspector) {
        await syncInspectionAssignments(db, params.tenantId, inspectionId, { inspectorId: inspector.id });
    }

    if (params.services?.length) {
        const total = await attachHoldServices(db, params.tenantId, inspectionId, params.services);
        await db.update(inspections).set({ price: total })
            .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, params.tenantId)));
    }

    // Task 7b (people-role-profiles), FIXED (Task 9b regression) — mirror
    // both the client and the referring agent into inspection_people
    // (client / buyer_agent). Task 13 dropped the legacy clientName/
    // clientEmail/clientPhone/referredByAgentId columns from inspections,
    // so this is now the ONLY persistence of WHO. The client contact is
    // resolved via the same idempotent upsert booking.service/core.ts use
    // (matches by tenant + normalized email), so approveByInspector's
    // PeopleService.getPrimaryClient join (Task 9b) always resolves a
    // client for a concierge booking.
    // Non-fatal: a people-write failure must never roll back an
    // already-committed inspection row.
    try {
        const roleRows = await db.select({ id: contactRoleProfiles.id, key: contactRoleProfiles.key })
            .from(contactRoleProfiles)
            .where(and(eq(contactRoleProfiles.tenantId, params.tenantId), eq(contactRoleProfiles.active, true)));
        const roleIdByKey = new Map(roleRows.map(r => [r.key, r.id]));
        const people = new PeopleService({ DB: deps.db });

        let clientContactId: string | null = null;
        if (params.clientEmail || params.clientName) {
            const { id } = await new ContactService(deps.db).upsertClientContact(params.tenantId, {
                name: params.clientName,
                email: params.clientEmail,
                type: 'client',
                ...(params.clientPhone ? { phone: params.clientPhone } : {}),
            });
            clientContactId = id;
        }

        const links: Array<[string | null, string | undefined]> = [
            [clientContactId, roleIdByKey.get('client')],
            [link.inspectorContactId, roleIdByKey.get('buyer_agent')],
        ];
        for (const [contactId, roleProfileId] of links) {
            if (contactId && roleProfileId) {
                await people.addPerson(params.tenantId, inspectionId, contactId, roleProfileId);
            }
        }
    } catch (err) {
        logger.error('inspection-people write from concierge create failed', { inspectionId }, err instanceof Error ? err : undefined);
    }

    logger.info('concierge.createBooking', {
        tenantId: params.tenantId,
        inspectionId,
        status: conciergeStatus,
    });

    // 5. Branch on mode: mint token + email client OR notify inspector.
    if (!reviewRequired) {
        await deps.mintTokenAndEmailClient(
            inspectionId,
            params.tenantId,
            params.clientEmail,
            {
                propertyAddress: params.propertyAddress,
                date: params.date,
                inspectorName: inspector?.name ?? inspector?.email ?? 'your inspector',
            },
        );
        return { inspectionId, status: 'awaiting_client' };
    }
    // Reviewer mode needs somebody to review it. The named inspector when
    // there is one, else the inspector who brought this agent in — an
    // unassigned hold still has to reach a human.
    const reviewer = inspector ?? (await resolveInvitingUser(db, params.tenantId, link.invitedByUserId));
    if (!reviewer) {
        throw Errors.BadRequest('Choose an inspector — this company reviews agent bookings.');
    }
    try {
        await (await deps.emailFor(params.tenantId)).sendConciergeInspectorReview(reviewer.email, {
            inspectionId,
            clientName: params.clientName,
            propertyAddress: params.propertyAddress,
            date: params.date,
            reviewUrl: `${deps.appBaseUrl.replace(/\/$/, '')}/inspections`,
        });
    } catch (err) {
        logger.warn('concierge.inspectorReviewEmail.failed', {
            tenantId: params.tenantId,
            inspectionId,
            error: err instanceof Error ? err.message : String(err),
        });
    }
    return { inspectionId, status: 'awaiting_inspector' };
}
