// Portal-link lifecycle reads/writes, extracted verbatim from
// ./portal-access.service (this file sits on the size ratchet).
//
// Standalone functions over the raw D1 binding (they only ever needed
// `drizzle(db)`); `PortalAccessService` keeps thin delegating methods so
// every existing caller is unaffected. Behavior-preserving: bodies are
// byte-identical moves apart from the mechanical `this.getDrizzle()` /
// `this.<sibling>` rewiring noted above.

import { drizzle } from 'drizzle-orm/d1';
import { eq, and, or, gt, isNull, count, inArray } from 'drizzle-orm';
import { inspectionAccessTokens } from '../lib/db/schema/portal-access';
import { inspections } from '../lib/db/schema';
// Leaf module on purpose — `public-access` is in an import cycle with the DI
// service types, and this file needs the VALUE, not just the type.
import { portalLinkState, type PortalLinkState } from '../lib/portal-link-state';

/** A row EXISTS here, so 'unknown' (nothing to speak for) cannot occur. */
export type IssuedLinkState = Exclude<PortalLinkState, 'unknown'>;

/**
 * Every inspection this email can still open in this tenant (IA-100).
 *
 * An agent or client reaches a report through a per-inspection token that
 * works with NO account, so "does this person still have access" is not
 * answerable from the contacts page — the answer lives one row per
 * inspection, in a table nothing surfaced. Archiving a contact therefore
 * looked like it cut them off and did not.
 *
 * Live means: not revoked, and not past its expiry. A token with a null
 * `expiresAt` is open by policy (the order is still active) and counts as
 * live — treating null as "expired" would under-report access, which is
 * the dangerous direction for a screen whose job is to answer "who can
 * still read this".
 *
 * Type-agnostic on purpose. Clients hold these links exactly as agents do,
 * and an operator revoking access after a sale falls through cares about
 * the person, not their contact type.
 */
export async function listLiveAccessByRecipient(d1: D1Database, tenantId: string, recipientEmail: string): Promise<Array<{
    inspectionId: string;
    propertyAddress: string | null;
    role: string;
    createdAt: number | null;
}>> {
    const db = drizzle(d1);
    const now = new Date();
    const rows = await db
        .select({
            inspectionId:    inspectionAccessTokens.inspectionId,
            propertyAddress: inspections.propertyAddress,
            role:            inspectionAccessTokens.role,
            createdAt:       inspectionAccessTokens.createdAt,
        })
        .from(inspectionAccessTokens)
        .leftJoin(inspections, and(
            eq(inspections.id, inspectionAccessTokens.inspectionId),
            eq(inspections.tenantId, inspectionAccessTokens.tenantId),
        ))
        .where(and(
            eq(inspectionAccessTokens.tenantId, tenantId),
            eq(inspectionAccessTokens.recipientEmail, recipientEmail),
            isNull(inspectionAccessTokens.revokedAt),
            or(
                isNull(inspectionAccessTokens.expiresAt),
                gt(inspectionAccessTokens.expiresAt, now),
            ),
        ))
        .all();
    return rows.map((r) => ({
        inspectionId:    r.inspectionId,
        propertyAddress: r.propertyAddress ?? null,
        role:            r.role,
        createdAt:       r.createdAt instanceof Date ? r.createdAt.getTime() : (r.createdAt ? Number(r.createdAt) : null),
    }));
}

/**
 * Revoke this recipient's access to the named inspections, or to ALL of
 * them when `inspectionIds` is omitted (IA-100).
 *
 * One statement rather than a loop over revokeForRecipient: a partial
 * failure midway through a bulk revoke would leave the operator believing
 * they had cut access off when some links still worked, and that is the
 * failure mode least acceptable here.
 *
 * Returns how many rows it actually revoked, so the caller can report the
 * real number instead of echoing what was asked for.
 */
export async function revokeAccessForRecipient(d1: D1Database, 
    tenantId: string,
    recipientEmail: string,
    inspectionIds?: string[],
): Promise<number> {
    const db = drizzle(d1);
    if (inspectionIds && inspectionIds.length === 0) return 0;

    const live = await listLiveAccessByRecipient(d1, tenantId, recipientEmail);
    const targets = inspectionIds
        ? live.filter((l) => inspectionIds.includes(l.inspectionId))
        : live;
    if (targets.length === 0) return 0;

    await db.update(inspectionAccessTokens)
        .set({ revokedAt: new Date() })
        .where(and(
            eq(inspectionAccessTokens.tenantId, tenantId),
            eq(inspectionAccessTokens.recipientEmail, recipientEmail),
            inArray(inspectionAccessTokens.inspectionId, targets.map((t) => t.inspectionId)),
            isNull(inspectionAccessTokens.revokedAt),
        ))
        .run();
    return targets.length;
}

/**
 * IA-36 ⑥ — the tenant-wide backlog a policy change deliberately does NOT
 * touch: links that are alive RIGHT NOW.
 *
 * "Alive" means not revoked and not already past its expiry. Both
 * exclusions are load-bearing, and this predicate is shared with
 * `setExpiryForTenant` on purpose: the count is rendered INTO the button
 * ("Expire 47 links"), so if the two ever disagreed the button would be
 * lying about its own blast radius — which is the exact failure ⑥ exists
 * to prevent.
 *
 * Excluding already-expired rows also means a bulk apply can never
 * resurrect a link that has already died. Handing a dead URL back to
 * whoever still has it in an inbox is not a side effect anyone asked for.
 */
function liveLinkFilter(tenantId: string, now: number) {
    return and(
        eq(inspectionAccessTokens.tenantId, tenantId),
        isNull(inspectionAccessTokens.revokedAt),
        or(
            isNull(inspectionAccessTokens.expiresAt),
            gt(inspectionAccessTokens.expiresAt, new Date(now)),
        ),
    );
}

/** How many report links across the whole tenant are usable right now. */
export async function countLiveLinksForTenant(d1: D1Database, tenantId: string, now: number = Date.now()): Promise<number> {
    const db = drizzle(d1);
    const row = await db
        .select({ n: count() })
        .from(inspectionAccessTokens)
        .where(liveLinkFilter(tenantId, now))
        .get();
    return row?.n ?? 0;
}

/**
 * IA-36 ⑥ — apply an expiry to the tenant's EXISTING live links.
 *
 * Never called as a side effect of saving the tenant policy: changing
 * `reportLinkTtl` only governs links minted afterwards. Retroactively
 * re-dating links already sitting in customers' inboxes would silently
 * kill them in bulk, which is the accident IA-36 was opened about — so
 * acting on the backlog is a separate, explicitly confirmed verb.
 *
 * Returns the number of rows changed so the caller can report what it
 * actually did rather than what it intended to do.
 */
export async function setExpiryForTenant(d1: D1Database, tenantId: string, expiresAt: number | null, now: number = Date.now()): Promise<number> {
    const db = drizzle(d1);
    // Count first, under the same predicate, in the same logical step:
    // D1 does not report an affected-row count we can trust across drivers.
    const affected = await countLiveLinksForTenant(d1, tenantId, now);
    await db.update(inspectionAccessTokens)
        .set({ expiresAt: expiresAt == null ? null : new Date(expiresAt) })
        .where(liveLinkFilter(tenantId, now))
        .run();
    return affected;
}

/** Lifecycle: set an expiry on all of an order's tokens; null lifts it again. */
export async function setExpiryForInspection(d1: D1Database, tenantId: string, inspectionId: string, expiresAt: number | null): Promise<void> {
    const db = drizzle(d1);
    await db.update(inspectionAccessTokens)
        .set({ expiresAt: expiresAt == null ? null : new Date(expiresAt) })
        .where(and(
            eq(inspectionAccessTokens.tenantId, tenantId),
            eq(inspectionAccessTokens.inspectionId, inspectionId),
        ))
        .run();
}

/**
 * Per-recipient link state for the People card (IA-36 ⑪). The card lists
 * people; before it can offer "reset this person's link" it has to say what
 * that link's state IS — otherwise the operator is acting blind.
 *
 * Carries no secret material: only when the link was minted, when it dies,
 * and the resolved status. `revoked` outranks `expired` (③) so the two
 * never disagree with the guard.
 */
export async function listAccessForInspection(d1: D1Database, 
    tenantId: string, inspectionId: string, now: number = Date.now(),
): Promise<Array<{ recipientEmail: string; sentAt: number; expiresAt: number | null; status: IssuedLinkState }>> {
    const db = drizzle(d1);
    const rows = await db.select({
        recipientEmail: inspectionAccessTokens.recipientEmail,
        createdAt: inspectionAccessTokens.createdAt,
        expiresAt: inspectionAccessTokens.expiresAt,
        revokedAt: inspectionAccessTokens.revokedAt,
    }).from(inspectionAccessTokens)
        .where(and(
            eq(inspectionAccessTokens.tenantId, tenantId),
            eq(inspectionAccessTokens.inspectionId, inspectionId),
        ))
        .all();
    return rows.map((r) => {
        const expiresAt = r.expiresAt ? r.expiresAt.getTime() : null;
        const revokedAt = r.revokedAt ? r.revokedAt.getTime() : null;
        return {
            recipientEmail: r.recipientEmail,
            sentAt: r.createdAt.getTime(),
            expiresAt,
            status: portalLinkState({ revokedAt, expiresAt }, now) as IssuedLinkState,
        };
    });
}
