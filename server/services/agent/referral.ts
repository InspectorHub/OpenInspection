import { drizzle } from 'drizzle-orm/d1';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { tenants, tenantConfigs, users } from '../../lib/db/schema/tenant';
import { tenantDisplayName } from '../../lib/tenant-display-name';
import { contacts } from '../../lib/db/schema/contact';
import { inspections } from '../../lib/db/schema/inspection';
import { inspectionPeople, contactRoleProfiles } from '../../lib/db/schema';
import { PRIMARY_CLIENT_KEY } from '../../lib/people/default-role-profiles';
import { resolveAgentRepairAccess, effectiveRepairAccess, type AgentRepairAccess } from '../../lib/people/agent-repair-access';
import { capabilitiesForProfile, type RoleKind } from '../../lib/people/capabilities';

// Task 9c — the CLIENT role join, aliased so it can coexist in the same query
// as the buyer_agent join (contactRoleProfiles/inspectionPeople/contacts,
// unaliased above) without column/table-name collisions.
const clientRoleProfiles = alias(contactRoleProfiles, 'client_role_profiles');
const clientPeople = alias(inspectionPeople, 'client_people');
const clientContacts = alias(contacts, 'client_contacts');

export interface AgentReferralRow {
    id: string;
    tenantId: string;
    tenantName: string;
    tenantSlug: string;
    /** Owning tenant's display timezone (IANA; 'UTC' when the tenant has no
     *  tenant_configs row or hasn't set default_timezone — same source as the
     *  session-context branding.defaultTimezone). The agent dashboard renders
     *  each referral date in this zone unless the agent set a personal timezone
     *  override (see users.timezone). */
    tenantTimezone: string;
    propertyAddress: string;
    clientName: string | null;
    date: string;
    status: string;
    reportStatus: string | null;
    paymentStatus: string;
    inspectorName: string | null;
    /** This company's policy for agents on its repair list. */
    repairAccess: AgentRepairAccess;
}

export interface AgentInspectorRow {
    tenantId: string;
    tenantName: string;
    tenantSlug: string;
    contactId: string | null;
    /** The id a booking form names when the agent picks this inspector. */
    inspectorUserId: string | null;
    inspectorName: string | null;
    inspectorPhotoUrl: string | null;
    inspectorSlug: string | null;
}

/*
 * There is no agent↔inspection predicate here any more (IA-104).
 *
 * There used to be: a two-branch filter run in JS after the fetch, comparing
 * the inspection's buyer_agent contact against a pointer on agent_tenant_links
 * and — when that pointer had gone stale — against the agent's email as a
 * string. Both branches existed only because the account binding lived in a
 * separate table that could disagree with the contact it named.
 *
 * The binding is now a column on the contact, so "is this my referral" is
 * answered by the join itself and cannot be skipped, mis-ordered, or applied
 * to one call site and forgotten at another. The email fallback went with it:
 * with nothing to go stale there is nothing for it to rescue. The scenario it
 * covered (a tenant re-adding an archived agent contact) is now handled by the
 * partial unique index, which frees the slot on archive so the new contact can
 * simply be bound.
 */
/**
 * A2 — Cross-tenant referral list. Joins inspections through
 * `agent_tenant_links` (active only) so the agent only sees inspections in
 * tenants they currently have access to. Restricts to inspections that
 * either:
 *   1. Carry a buyer_agent `inspection_people` contactId matching this
 *      agent's contact id in that tenant (canonical link, populated by
 *      inspection create), OR
 *   2. Carry a buyer_agent contact whose email matches the agent user's
 *      email (covers a link left pointing at an archived contact).
 *
 * Single-roundtrip: the buyer_agent contact join IS the access check.
 */
export async function listReferrals(
    rawDb: D1Database,
    agentUserId: string,
    opts: { limit: number },
): Promise<AgentReferralRow[]> {
    const db = drizzle(rawDb);
    const refRows = await db
        .select({
            id:              inspections.id,
            tenantId:        inspections.tenantId,
            tenantName:      tenantDisplayName,
            tenantSlug: tenants.slug,
            tenantTimezone:  tenantConfigs.defaultTimezone,
            // Whether this company lets agents open / build its repair list;
            // the portal offers only what the API would allow (IA-35).
            inspectionPrefs: tenantConfigs.inspectionPrefs,
            propertyAddress: inspections.propertyAddress,
            // Task 9c — sourced via the client-role inspection_people join
            // below, NOT the legacy inspections.client_name column (which
            // survives GDPR erasure as a stale denormalized cache and would
            // leak the erased subject's name).
            clientName:      clientContacts.name,
            date:            inspections.date,
            status:          inspections.status,
            reportStatus:    inspections.reportStatus,
            paymentStatus:   inspections.paymentStatus,
            referredById:    inspectionPeople.contactId,
            contactEmail:    contacts.email,
            roleKind:        contactRoleProfiles.kind,
            roleOverrides:   contactRoleProfiles.capabilityOverrides,
            inspectorName:   users.name,
        })
        .from(inspections)
        .innerJoin(tenants, eq(tenants.id, inspections.tenantId))
        // Owning tenant's display timezone (branding.default_timezone lives on
        // tenant_configs). Left join: tenants without a config row fall back to
        // 'UTC' in the row mapping below.
        .leftJoin(tenantConfigs, eq(tenantConfigs.tenantId, inspections.tenantId))
        // Task 9 (two-layer role model) — visibility is the showsInAgentPortal
        // CAPABILITY, not the buyer_agent key. Join every seat this agent's
        // contact holds (the INNER contacts join below collapses the fan-out
        // to MY seats only), carry the seat's role kind + overrides, and
        // filter on the resolved capability after the fetch — SQL cannot call
        // the pure resolver, and the rows are already scoped to one agent.
        .leftJoin(
            inspectionPeople,
            and(
                eq(inspectionPeople.inspectionId, inspections.id),
                eq(inspectionPeople.tenantId, inspections.tenantId),
            ),
        )
        .leftJoin(
            contactRoleProfiles,
            and(
                eq(contactRoleProfiles.id, inspectionPeople.roleProfileId),
                eq(contactRoleProfiles.tenantId, inspections.tenantId),
                eq(contactRoleProfiles.active, true),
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
        // Client attribution: inspections -> contact_role_profiles (this
        // tenant's client profile) -> inspection_people -> contacts, aliased
        // to coexist with the buyer_agent join above. Role filter joined
        // FIRST for the same fan-out-avoidance reason as buyer_agent.
        // Replaces the legacy inspections.clientName column read (see
        // PeopleService.getPrimaryClient) — at most one client row per
        // inspection (PeopleService.addPerson enforces this), so no fan-out.
        .leftJoin(
            clientRoleProfiles,
            and(
                eq(clientRoleProfiles.tenantId, inspections.tenantId),
                eq(clientRoleProfiles.key, PRIMARY_CLIENT_KEY),
                eq(clientRoleProfiles.active, true),
            ),
        )
        .leftJoin(
            clientPeople,
            and(
                eq(clientPeople.roleProfileId, clientRoleProfiles.id),
                eq(clientPeople.inspectionId, inspections.id),
                eq(clientPeople.tenantId, inspections.tenantId),
            ),
        )
        .leftJoin(
            clientContacts,
            and(
                eq(clientContacts.id, clientPeople.contactId),
                eq(clientContacts.tenantId, inspections.tenantId),
            ),
        )
        .leftJoin(users, eq(users.id, inspections.inspectorId))
        .orderBy(desc(inspections.date))
        .all();

    // The contacts join answers "is this my seat" (IA-104); what remains is
    // the capability question. A seat whose role does not grant
    // showsInAgentPortal is invisible, and an agent holding two visible seats
    // on one inspection still yields one row.
    const seen = new Set<string>();
    const visible = refRows.filter((r) => {
        const caps = capabilitiesForProfile((r.roleKind ?? 'other') as RoleKind, r.roleOverrides);
        if (!caps.showsInAgentPortal) return false;
        if (seen.has(r.id)) return false;
        seen.add(r.id);
        return true;
    });
    return visible.slice(0, Math.max(0, opts.limit)).map((r) => ({
        id:              r.id,
        tenantId:        r.tenantId,
        tenantName:      r.tenantName,
        tenantSlug: r.tenantSlug,
        tenantTimezone:  r.tenantTimezone ?? 'UTC',
        // The STRICTER of tenant policy and the seat's own repair-list bit.
        repairAccess:    effectiveRepairAccess(
            resolveAgentRepairAccess(r.inspectionPrefs),
            capabilitiesForProfile((r.roleKind ?? 'other') as RoleKind, r.roleOverrides).canAccessRepairList,
        ),
        propertyAddress: r.propertyAddress,
        clientName:      r.clientName ?? null,
        date:            r.date,
        status:          r.status,
        reportStatus:    r.reportStatus ?? null,
        paymentStatus:   r.paymentStatus,
        inspectorName:   r.inspectorName ?? null,
    }));
}

/**
 * Access check for the repair-request builder (and any other per-inspection
 * agent capability). Confirms the signed-in agent is actually associated with
 * the given inspection and returns the inspection's AUTHORITATIVE tenantId
 * (derived from the inspection row, NEVER from a URL segment) so the caller
 * can scope every subsequent query. Returns null when the agent has no claim.
 *
 * Uses the same association predicate as listReferrals:
 *   - active agent_tenant_links row for (agentUserId, inspection.tenantId), AND
 *   - the inspection's buyer_agent inspection_people contactId matches either
 *     the link's inspectorContactId OR a contacts row (type='agent') whose
 *     email equals the agent's email.
 *
 * Single inspection id → at most one tenant; the inner join + filter keeps
 * this O(1) in practice.
 */
export async function accessToInspection(
    rawDb: D1Database,
    agentUserId: string,
    inspectionId: string,
): Promise<{ tenantId: string; repairAccess: AgentRepairAccess } | null> {
    const db = drizzle(rawDb);
    const rows = await db
        .select({
            tenantId:      inspections.tenantId,
            referredById:  inspectionPeople.contactId,
            contactEmail:  contacts.email,
            inspectionPrefs: tenantConfigs.inspectionPrefs,
            roleKind:      contactRoleProfiles.kind,
            roleOverrides: contactRoleProfiles.capabilityOverrides,
        })
        .from(inspections)
        // A company with no config row falls back to the policy default in resolveAgentRepairAccess.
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
        .where(eq(inspections.id, inspectionId))
        .all();
    if (rows.length === 0) return null;

    // IA-104 — the join already restricted rows to inspections where THIS
    // agent is the buyer_agent, so the first row is the answer. The repair-list access is the same stricter-of-two answer the
    // agent portal list states, so a route behind this check applies the policy the portal showed.
    const r = rows[0]!;
    return {
        tenantId: r.tenantId,
        repairAccess: effectiveRepairAccess(
            resolveAgentRepairAccess(r.inspectionPrefs),
            capabilitiesForProfile((r.roleKind ?? 'other') as RoleKind, r.roleOverrides).canAccessRepairList,
        ),
    };
}

export {
    listRecommendationsForAgent,
    listInspectors,
    referralsByDay,
    revokeLink,
} from './referral-directory';
