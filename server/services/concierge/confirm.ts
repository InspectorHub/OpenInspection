/**
 * Steps 2–3 of the concierge flow: the client redeems the magic link
 * (`confirmByClient`) and the public /confirm/<token> page resolves it
 * (`resolveToken`).
 *
 * Split out of `../concierge.service.ts` (file-size cap). The class keeps
 * thin delegating methods; the implementations take their dependencies
 * explicitly so the service stays the only place that owns them.
 */

import { drizzle } from 'drizzle-orm/d1';
import { and, eq } from 'drizzle-orm';
import {
    inspections,
    conciergeConfirmTokens,
    contacts,
    users,
    tenants,
} from '../../lib/db/schema';
import { Errors } from '../../lib/errors';
import { INSPECTION_STATUS } from '../../../packages/domain/src/status/inspection-status';
import { logger } from '../../lib/logger';
import { hashToken } from '../../lib/token-hash';
import { PeopleService } from '../people.service';
import type { EmailService } from '../email.service';
import type { ConciergeTokenView } from '../concierge.service';

/** Everything the confirm/token functions need from the owning service. */
export interface ConfirmDeps {
    db: D1Database;
    emailFor: (tenantId: string) => Promise<EmailService>;
}

function toMs(value: Date | number | null | undefined): number {
    if (value == null) return 0;
    if (value instanceof Date) return value.getTime();
    return Number(value);
}

/**
 * Track I-a — resolve a presented confirm token to its row. Hash-first
 * (token_hash) with a permanent legacy plaintext fallback that lazily
 * upgrades the row in place. `token` is the PK; the upgrade rewrites it to a
 * random sentinel and stores token_hash. Tier-1: hash only (single-use).
 */
async function resolveConfirmToken(rawDb: D1Database, token: string): Promise<typeof conciergeConfirmTokens.$inferSelect | null> {
    const db = drizzle(rawDb);
    // Hash-only. There is no plaintext column to fall back to, and there is
    // nothing to lazily upgrade: every row this table has ever held that was
    // reachable by plaintext is gone (the table was empty when the column was).
    const hash = await hashToken(token);
    return (await db.select().from(conciergeConfirmTokens)
        .where(eq(conciergeConfirmTokens.tokenHash, hash)).get()) ?? null;
}

/**
 * Step 3 (final). Client redeems the magic link. Verifies token validity
 * (exists, not expired, not yet redeemed), clears the concierge_status,
 * sets inspection.status='confirmed', marks the token confirmed_at, and
 * notifies the agent who originally booked it.
 */
export async function confirmBookingByClient(deps: ConfirmDeps, token: string): Promise<{ inspectionId: string }> {
    const db = drizzle(deps.db);
    const row = await resolveConfirmToken(deps.db, token);
    if (!row) throw Errors.NotFound('Token not found');
    if (row.confirmedAt) throw Errors.Conflict('Token already used');
    const expMs = toMs(row.expiresAt);
    if (expMs <= Date.now()) throw Errors.BadRequest('Token has expired');

    // #81 — a fifth way out of `cancelled`, reachable by someone who is not
    // signed in. The link is minted BEFORE the client confirms, so the
    // inspection can be cancelled while it is sitting in their inbox;
    // redeeming it then resurrected the job as `confirmed`, with
    // `cancel_reason` still on the row and no staff member involved.
    //
    // Deliberately NOT the shared USE_UNCANCEL_ENDPOINT refusal: that one
    // names an API endpoint, and the audience here is a client following a
    // link from an email. What they need to know is that the appointment is
    // off and who to talk to, not which route the office should call.
    const current = await db
        .select({ status: inspections.status })
        .from(inspections)
        .where(and(eq(inspections.id, row.inspectionId), eq(inspections.tenantId, row.tenantId)))
        .get();
    if (current?.status === INSPECTION_STATUS.CANCELLED) {
        throw Errors.BadRequest('This inspection was cancelled. Contact the inspection company to rebook.');
    }

    // Flip inspection state.
    await db
        .update(inspections)
        .set({ conciergeStatus: null, status: INSPECTION_STATUS.CONFIRMED })
        .where(
            and(
                eq(inspections.id, row.inspectionId),
                eq(inspections.tenantId, row.tenantId),
            ),
        );
    // Mark token used. Keyed on the row id — `resolveConfirmToken` just
    // returned this row by hash, so the id is exact. The tenant filter is
    // restated from that same row rather than assumed: the hash index is
    // global (a confirm link arrives with no tenant in the URL), so the id
    // alone would be a by-id write with nothing scoping it.
    await db
        .update(conciergeConfirmTokens)
        .set({ confirmedAt: new Date() })
        .where(and(
            eq(conciergeConfirmTokens.id, row.id),
            eq(conciergeConfirmTokens.tenantId, row.tenantId),
        ));

    // Notify the originating agent. The buyer's-agent contact is resolved
    // via the inspection_people (buyer_agent) join (Task 9c-X2) — not the
    // legacy inspections.referredByAgentId column (frozen cache, dropped
    // Task 13) — then looked up in contacts as before.
    try {
        const insp = await db
            .select({
                propertyAddress: inspections.propertyAddress,
                date: inspections.date,
            })
            .from(inspections)
            .where(and(eq(inspections.id, row.inspectionId), eq(inspections.tenantId, row.tenantId)))
            .get();
        const buyerAgentContactId = await new PeopleService({ DB: deps.db })
            .contactIdForRole(row.tenantId, row.inspectionId, 'buyer_agent');
        if (insp && buyerAgentContactId) {
            const agentContact = await db
                .select({ email: contacts.email, name: contacts.name })
                .from(contacts)
                .where(
                    and(
                        eq(contacts.id, buyerAgentContactId),
                        eq(contacts.tenantId, row.tenantId),
                    ),
                )
                .get();
            if (agentContact?.email) {
                await (await deps.emailFor(row.tenantId)).sendConciergeConfirmedToAgent(agentContact.email, {
                    propertyAddress: insp.propertyAddress,
                    date: insp.date,
                    clientName: row.clientEmail,
                });
            }
        }
    } catch (err) {
        // Email failures must not block the state transition.
        logger.warn('concierge.confirmedAgentEmail.failed', {
            tenantId: row.tenantId,
            inspectionId: row.inspectionId,
            error: err instanceof Error ? err.message : String(err),
        });
    }

    logger.info('concierge.confirmByClient', {
        tenantId: row.tenantId,
        inspectionId: row.inspectionId,
    });
    return { inspectionId: row.inspectionId };
}

/**
 * Read-only token resolution for the public /confirm/<token> page. Returns
 * a view-friendly summary (inspector + property + date + agreement flag),
 * along with `expired` and `alreadyConfirmed` flags so the page can render
 * the right state. Returns null when the token does not exist.
 */
export async function resolveTokenView(deps: ConfirmDeps, token: string): Promise<ConciergeTokenView | null> {
    const db = drizzle(deps.db);
    const row = await resolveConfirmToken(deps.db, token);
    if (!row) return null;

    const insp = await db
        .select()
        .from(inspections)
        .where(and(eq(inspections.id, row.inspectionId), eq(inspections.tenantId, row.tenantId)))
        .get();
    if (!insp) return null;

    const tenantRow = await db
        .select({ slug: tenants.slug })
        .from(tenants)
        .where(eq(tenants.id, insp.tenantId))
        .get();
    const tenantSlug = tenantRow?.slug ?? '';

    let inspector: ConciergeTokenView['inspector'] = null;
    if (insp.inspectorId) {
        const u = await db
            .select({ name: users.name, photoUrl: users.photoUrl, email: users.email })
            .from(users)
            .where(eq(users.id, insp.inspectorId))
            .get();
        if (u) {
            inspector = {
                name: u.name ?? null,
                photoUrl: u.photoUrl ?? null,
                email: u.email ?? null,
            };
        }
    }

    // Task 9c (people-role-profiles) — clientName/clientEmail are sourced
    // from the inspection_people primary-client join (PeopleService), not
    // the legacy inspections.client_name/_email columns (frozen cache,
    // dropped Task 13). Hard cutover, no legacy-column fallback, mirroring
    // approveByInspector's PeopleService.getPrimaryClient use above.
    const primaryClient = await new PeopleService({ DB: deps.db }).getPrimaryClient(insp.tenantId, insp.id);

    const expMs = toMs(row.expiresAt);
    return {
        inspection: {
            id: insp.id,
            tenantId: insp.tenantId,
            tenantSlug,
            propertyAddress: insp.propertyAddress,
            date: insp.date,
            clientName: primaryClient?.name ?? null,
            clientEmail: primaryClient?.email ?? null,
            agreementRequired: !!insp.agreementRequired,
            inspectorId: insp.inspectorId ?? null,
        },
        inspector,
        expired: expMs <= Date.now(),
        alreadyConfirmed: row.confirmedAt !== null && row.confirmedAt !== undefined,
    };
}
