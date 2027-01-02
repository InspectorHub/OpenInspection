/**
 * Agent referral directory queries — the agent-facing read side that is NOT
 * the referral list itself.
 *
 * Split out of `referral.ts` (file-size cap): the recommendations flatten,
 * the inspector directory, the referrals-by-day sparkline, and the link
 * revoke. `referral.ts` re-exports them, so existing import sites
 * (AgentService, tests) are unchanged.
 */

import { drizzle } from 'drizzle-orm/d1';
import { and, eq, isNull } from 'drizzle-orm';
import { tenants, tenantConfigs, users } from '../../lib/db/schema/tenant';
import { tenantDisplayName } from '../../lib/tenant-display-name';
import { contacts } from '../../lib/db/schema/contact';
import { inspections, inspectionResults } from '../../lib/db/schema/inspection';
import { inspectionPeople, contactRoleProfiles } from '../../lib/db/schema';
import { Errors } from '../../lib/errors';
import { loadLatestFrozenFindings } from '../../lib/report-snapshot';
import { logger } from '../../lib/logger';
import { REPORT_STATUS } from '../../../packages/domain/src/status/report-status';
import { resolveAgentRepairAccess } from '../../lib/people/agent-repair-access';
import {
    flattenInspectionToRecommendations,
    groupRecommendations,
    type AgentRecommendationGroups,
} from '../agent-recommendations';
import type { AgentInspectorRow } from './referral';

/**
 * UC-A-5 — flatten the agent's referred-and-delivered inspections into a
 * Safety / Recommendation / Maintenance grouped list of defect rows.
 * Reuses the same access predicate as listReferrals (inner join on
 * `agent_tenant_links` + email-fallback for legacy contacts) so an agent
 * cannot cross-tenant snoop or pull recommendations from inspections
 * they didn't refer.
 */
export async function listRecommendationsForAgent(
    rawDb: D1Database,
    agentUserId: string,
): Promise<AgentRecommendationGroups> {
    const db = drizzle(rawDb);
    const rows = await db
        .select({
            id:                inspections.id,
            tenantId:          inspections.tenantId,
            tenantName:        tenantDisplayName,
            tenantSlug:        tenants.slug,
            inspectionPrefs:   tenantConfigs.inspectionPrefs,
            propertyAddress:   inspections.propertyAddress,
            date:              inspections.date,
            templateSnapshot:  inspections.templateSnapshot,
            referredById:      inspectionPeople.contactId,
            contactEmail:      contacts.email,
            resultsData:       inspectionResults.data,
        })
        .from(inspections)
        .innerJoin(tenants, eq(tenants.id, inspections.tenantId))
        // Left join: a company with no config row falls back to the policy default in resolveAgentRepairAccess.
        .leftJoin(tenantConfigs, eq(tenantConfigs.tenantId, inspections.tenantId))
        // Buyer's-agent attribution via inspection_people — see listReferrals
        // above for why contact_role_profiles is joined before
        // inspection_people (avoids fanning out over every role).
        .leftJoin(
            contactRoleProfiles,
            and(
                eq(contactRoleProfiles.tenantId, inspections.tenantId),
                eq(contactRoleProfiles.key, 'buyer_agent'),
                eq(contactRoleProfiles.active, true),
            ),
        )
        .leftJoin(
            inspectionPeople,
            and(
                eq(inspectionPeople.roleProfileId, contactRoleProfiles.id),
                eq(inspectionPeople.inspectionId, inspections.id),
                eq(inspectionPeople.tenantId, inspections.tenantId),
            ),
        )
        // IA-104 — THIS join is the whole access check now. The buyer_agent
        // contact carries the agent account binding directly, so "which
        // tenants may I see" and "am I the buyer agent here" are one
        // condition on one row. It replaces a separate agent_tenant_links
        // join, a post-fetch pointer comparison, and an email fallback — all
        // three of which existed only because the binding lived elsewhere.
        // INNER, not LEFT: an inspection whose buyer_agent is not this agent
        // must not appear at all.
        .innerJoin(
            contacts,
            and(
                eq(contacts.id, inspectionPeople.contactId),
                eq(contacts.tenantId, inspections.tenantId),
                eq(contacts.agentUserId, agentUserId),
                isNull(contacts.agentRevokedAt),
            ),
        )
        .leftJoin(
            inspectionResults,
            and(
                eq(inspectionResults.inspectionId, inspections.id),
                eq(inspectionResults.tenantId, inspections.tenantId),
            ),
        )
        .where(eq(inspections.reportStatus, REPORT_STATUS.PUBLISHED))
        .all();

    // The agent reads the same report the client was sent, as published, never the inspector's working copy.
    const frozen = await loadLatestFrozenFindings(db, rows);
    // IA-104 — no post-filter; the join is the access check.
    const flat = rows.flatMap((r) => flattenInspectionToRecommendations({
        id:               r.id,
        tenantId:         r.tenantId,
        tenantName:       r.tenantName,
        tenantSlug:       r.tenantSlug,
        repairAccess:     resolveAgentRepairAccess(r.inspectionPrefs),
        propertyAddress:  r.propertyAddress,
        date:             r.date,
        templateSnapshot: frozen.get(`${r.tenantId}:${r.id}`)?.templateSnapshot ?? r.templateSnapshot,
        resultsData:      frozen.get(`${r.tenantId}:${r.id}`)?.data ?? r.resultsData,
    }));
    return groupRecommendations(flat);
}

/**
 * A2 — Inspector directory for an agent. One row per active link with the
 * inviting inspector's display fields (name, photo, slug) joined through
 * `agentTenantLinks.invitedByUserId`. When the link came from auto-link
 * (no inviter), inspector fields fall back to NULL.
 */
export async function listInspectors(
    rawDb: D1Database,
    agentUserId: string,
): Promise<AgentInspectorRow[]> {
    const db = drizzle(rawDb);
    const rows = await db
        .select({
            tenantId:          contacts.tenantId,
            tenantName:        tenantDisplayName,
            tenantSlug:   tenants.slug,
            contactId:         contacts.id,
            inspectorUserId:   users.id,
            inspectorName:     users.name,
            inspectorPhotoUrl: users.photoUrl,
            inspectorSlug:     users.slug,
        })
        // IA-104 — driven off the contact rows that ARE this agent, instead of
        // a link table pointing at them. `contactId` is now the row's own id
        // rather than a nullable pointer, so it can never disagree.
        //
        // Gated on agent_revoked_at ONLY, deliberately not archived_at:
        // archiving retires a contact from the workspace's own lists, it does
        // not withdraw someone's access to work they were part of. Revoking is
        // the act that does that, and it is separate on purpose — asserted by
        // archived-contact-referral-visibility.spec.
        .from(contacts)
        .innerJoin(tenants, eq(tenants.id, contacts.tenantId))
        .leftJoin(tenantConfigs, eq(tenantConfigs.tenantId, contacts.tenantId))
        // The inspector who brought this agent into the workspace. Was
        // agent_tenant_links.invited_by_user_id, which duplicated this exact
        // fact; the owner-fallback it needed is gone with the link table.
        .leftJoin(users, eq(users.id, contacts.createdByUserId))
        .where(
            and(
                eq(contacts.agentUserId, agentUserId),
                isNull(contacts.agentRevokedAt),
            ),
        )
        .all();
    return rows.map((r) => ({
        tenantId:          r.tenantId,
        tenantName:        r.tenantName,
        tenantSlug:   r.tenantSlug,
        contactId:         r.contactId ?? null,
        inspectorUserId:   r.inspectorUserId ?? null,
        inspectorName:     r.inspectorName ?? null,
        inspectorPhotoUrl: r.inspectorPhotoUrl ?? null,
        inspectorSlug:     r.inspectorSlug ?? null,
    }));
}

/**
 * A2 — 7-day sparkline data for the 'Active referrals' stat card.
 * Returns an array of `days` integers (default 7). Index 0 is the
 * oldest day (today − days + 1), last index is today.
 *
 * Bucketed in JS because D1 doesn't expose a portable date-bucket
 * function over the `created_at` timestamp column. The fetch is
 * bounded by the agent's active links × inspections per tenant —
 * comfortably small for the dashboard view.
 */
export async function referralsByDay(
    rawDb: D1Database,
    agentUserId: string,
    days = 7,
): Promise<{ created: number[] }> {
    const db = drizzle(rawDb);
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    const startMs = today.getTime() - (days - 1) * 86400000;

    const rows = await db
        .select({
            createdAt:    inspections.createdAt,
            referredById: inspectionPeople.contactId,
        })
        .from(inspections)
        // Buyer's-agent attribution via inspection_people — see listReferrals
        // above for why contact_role_profiles is joined before
        // inspection_people (avoids fanning out over every role). NOTE: if an
        // inspection ever carries more than one buyer_agent inspection_people
        // row for this same agent contact, it would be double-counted here
        // (no downstream dedup, unlike listReferrals' predicate filter) — not
        // possible via the current create paths (single buyer_agent per
        // inspection), flagged for awareness.
        .leftJoin(
            contactRoleProfiles,
            and(
                eq(contactRoleProfiles.tenantId, inspections.tenantId),
                eq(contactRoleProfiles.key, 'buyer_agent'),
                eq(contactRoleProfiles.active, true),
            ),
        )
        .leftJoin(
            inspectionPeople,
            and(
                eq(inspectionPeople.roleProfileId, contactRoleProfiles.id),
                eq(inspectionPeople.inspectionId, inspections.id),
                eq(inspectionPeople.tenantId, inspections.tenantId),
            ),
        )
        // IA-104 — the scoping join. This query used to lean on the
        // agent_tenant_links INNER JOIN for tenant scope and then re-check the
        // contact pointer in JS; both collapse into this one condition. It is
        // NOT optional: without it the query counts every inspection in every
        // tenant, because nothing else here mentions the agent.
        .innerJoin(
            contacts,
            and(
                eq(contacts.id, inspectionPeople.contactId),
                eq(contacts.tenantId, inspections.tenantId),
                eq(contacts.agentUserId, agentUserId),
                isNull(contacts.agentRevokedAt),
            ),
        )
        .all();

    const created = new Array<number>(days).fill(0);
    for (const r of rows) {
        // The join already guarantees every row is this agent's referral.
        const cMs = r.createdAt instanceof Date ? r.createdAt.getTime() : Number(r.createdAt) || 0;
        const day = Math.floor((cMs - startMs) / 86400000);
        if (day >= 0 && day < days) created[day]!++;
    }
    return { created };
}

/**
 * Inspector-side revoke of an agent's standing account access. Tenant-scoped:
 * callers pass the tenantId they are acting from (from the JWT) so an id
 * lifted from elsewhere cannot be revoked from a different tenant.
 *
 * IA-104 — `linkId` is now the CONTACT id, since the binding lives on the
 * contact. Stamping `agent_revoked_at` rather than clearing `agent_user_id`
 * keeps the history of who this contact was, and keeps the revoke visible in
 * the UI instead of silently reverting the row to "never had an account".
 *
 * Deliberately does NOT archive the contact: the person is still a real
 * buyer's agent on real inspections and must stay usable there. Only the
 * cross-inspector portal view is withdrawn.
 */
export async function revokeLink(
    rawDb: D1Database,
    linkId: string,
    tenantId: string,
): Promise<void> {
    const db = drizzle(rawDb);
    const row = await db
        .select({ id: contacts.id })
        .from(contacts)
        .where(and(eq(contacts.id, linkId), eq(contacts.tenantId, tenantId)))
        .get();
    if (!row) throw Errors.NotFound('Link not found');
    await db
        .update(contacts)
        .set({ agentRevokedAt: new Date() })
        .where(and(eq(contacts.id, linkId), eq(contacts.tenantId, tenantId)));
    logger.info('agent.link.revoked', { contactId: linkId, tenantId });
}
