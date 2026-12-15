/**
 * Which inspections a person can see.
 *
 * ONE definition, consumed three ways: a condition for a query (`visibleInspectionsCondition`),
 * a sub-select of ids for tables that hang off an inspection (`visibleInspectionIds`), and an
 * assertion for a single id (`assertInspectionVisible`). Nothing else decides this; a route that
 * writes `if (role === 'inspector')` to narrow its data is a second definition waiting to disagree.
 *
 * The rule, within one company:
 *   - An inspection is visible to a user when the user is on its roster: a row in
 *     `inspection_inspectors` as lead OR helper.
 *   - The roster is the authority. `inspections.inspector_id` is a fallback only for an
 *     inspection that has no roster rows at all (created before the roster existed and never
 *     reassigned since). A roster that names someone else wins over a stale column.
 *   - An inspection nobody is assigned to is visible to the administrator tier only.
 *
 * A caller whose scope is 'all' (owner, manager, staff, an unrestricted inspector, and every
 * system path) adds no ASSIGNMENT condition. The scope is a REQUIRED parameter of the service
 * methods that return sets, so forgetting it is a compile error rather than a silent leak.
 *
 * A binned inspection (#610, `deleted_at` set) is visible to NOBODY through this definition,
 * whatever the scope: it has been deleted, and the recycle bin is the one surface that reads
 * it, by its own query. Folding the not-binned condition in here is what keeps every set read
 * that already asks this module — lists, counts, dashboard, calendar, analytics, invoices,
 * messages — from resurrecting a deleted inspection in one place while hiding it in another.
 */
import { and, eq, exists, inArray, isNull, notExists, or, sql, type SQL } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import type { Context } from 'hono';
import { inspections, inspectionInspectors, inspectionPeople, inspectionMessages, invoices, inspectionEvents, agreementRequests } from '../db/schema';
import { contacts } from '../db/schema/contact';
import { Errors } from '../errors';
import { isAdminRole, isRole } from '../auth/roles';
import { capabilitiesFor } from '../middleware/require-capability';
import { memoOnce } from '../request-scope';
import type { CapabilitySet } from '../auth/capabilities';
import type { HonoConfig } from '../../types/hono';

type DB = Pick<DrizzleD1Database<Record<string, unknown>>, 'select'>;

export type InspectionScope =
    | { readonly kind: 'all' }
    | { readonly kind: 'assigned'; readonly userId: string };

/** Pass this from a path that is not acting for a restricted person (cron, queue, token tracks, the administrator tier). It is greppable on purpose. */
export const ALL_INSPECTIONS: InspectionScope = { kind: 'all' };

function rosterLinks(db: DB, tenantId: string, userId: string | null) {
    return db.select({ one: sql`1` }).from(inspectionInspectors).where(and(
        eq(inspectionInspectors.inspectionId, inspections.id),
        eq(inspectionInspectors.tenantId, tenantId),
        ...(userId === null ? [] : [eq(inspectionInspectors.userId, userId)]),
    ));
}

/** The condition for one user. The outer table must be the unaliased `inspections`. */
function assignedCondition(db: DB, userId: string, tenantId: string): SQL {
    return or(
        exists(rosterLinks(db, tenantId, userId)),
        and(eq(inspections.inspectorId, userId), notExists(rosterLinks(db, tenantId, null))),
    ) as SQL;
}

/**
 * A `where` fragment for a query over `inspections`. Always a condition: a binned inspection
 * is excluded for every scope, and a restricted scope is narrowed to its assignments on top.
 */
export function visibleInspectionsCondition(db: DB, scope: InspectionScope, tenantId: string): SQL {
    return scope.kind === 'all'
        ? isNull(inspections.deletedAt)
        : and(isNull(inspections.deletedAt), assignedCondition(db, scope.userId, tenantId)) as SQL;
}

/**
 * For a table keyed by an inspection id: `inArray(table.inspectionId, visibleInspectionIds(...))`.
 * Always a sub-select: a binned inspection's children are as invisible as the inspection.
 * The sub-select is tenant-bound on both sides. A caller whose table allows a NULL
 * inspection id and means "attached to none" must say so itself (`or(isNull(...), inArray(...))`).
 */
export function visibleInspectionIds(db: DB, scope: InspectionScope, tenantId: string) {
    return db.select({ id: inspections.id }).from(inspections)
        .where(and(eq(inspections.tenantId, tenantId), visibleInspectionsCondition(db, scope, tenantId)));
}

/**
 * Contacts a restricted person can see: the people on their visible inspections, and the contacts
 * they created themselves (so a contact made a moment ago, before it is attached to anything, does
 * not vanish). Undefined for 'all'. The outer table must be the unaliased `contacts`.
 */
export function visibleContactsCondition(db: DB, scope: InspectionScope, tenantId: string): SQL | undefined {
    if (scope.kind === 'all') return undefined;
    const onVisible = db.select({ id: inspectionPeople.contactId }).from(inspectionPeople).where(and(
        eq(inspectionPeople.tenantId, tenantId),
        inArray(inspectionPeople.inspectionId, visibleInspectionIds(db, scope, tenantId)),
    ));
    return or(inArray(contacts.id, onVisible), eq(contacts.createdByUserId, scope.userId)) as SQL;
}

/**
 * Messages a restricted person can see: those on their visible inspections, and the outreach they
 * wrote themselves that is attached to no inspection. The outer table must be
 * the unaliased `inspection_messages`.
 */
export function visibleMessagesCondition(db: DB, scope: InspectionScope, tenantId: string): SQL {
    // A message on a binned inspection goes with it into the bin, for every scope; a message
    // attached to no inspection is ordinary company mail (the administrator tier's, or the
    // restricted caller's own outreach).
    return or(
        inArray(inspectionMessages.inspectionId, visibleInspectionIds(db, scope, tenantId)),
        scope.kind === 'all'
            ? isNull(inspectionMessages.inspectionId)
            : and(isNull(inspectionMessages.inspectionId), eq(inspectionMessages.fromUserId, scope.userId)),
    ) as SQL;
}

/**
 * The one-inspection form of the visibility rule, as a flag on the joined `inspections` row:
 * live (not binned) and, for a restricted scope, assigned to the caller.
 */
function visibleFlag(db: DB, scope: InspectionScope, tenantId: string) {
    return scope.kind === 'all'
        ? sql<number>`(${inspections.deletedAt} is null)`
        : sql<number>`(${inspections.deletedAt} is null and (${assignedCondition(db, scope.userId, tenantId)}))`;
}

/**
 * Refuses with 404 when the invoice does not belong to a visible inspection (or does not exist),
 * with the same answer for both. An invoice attached to no inspection is the administrator tier's.
 * An invoice whose inspection is in the recycle bin is refused for every scope.
 */
export async function requireVisibleInvoice(db: DB, scope: InspectionScope, tenantId: string, invoiceId: string): Promise<void> {
    const invoice = await db.select({ inspectionId: invoices.inspectionId }).from(invoices)
        .where(and(eq(invoices.id, invoiceId), eq(invoices.tenantId, tenantId))).get();
    if (!invoice) {
        // An absent invoice is the caller's own not-found for the administrator tier, and the
        // same 404 a hidden one gets for a restricted caller.
        if (scope.kind !== 'all') throw Errors.NotFound('Invoice not found');
        return;
    }
    if (!invoice.inspectionId) {
        if (scope.kind !== 'all') throw Errors.NotFound('Invoice not found');
        return;
    }
    await requireVisibleInspection(db, scope, tenantId, invoice.inspectionId).catch(() => {
        throw Errors.NotFound('Invoice not found');
    });
}

/** The same for a scheduled visit (an inspection event): it is as visible as the inspection it belongs to. */
export async function requireVisibleEvent(db: DB, scope: InspectionScope, tenantId: string, eventId: string): Promise<void> {
    const row = await db.select({ visible: visibleFlag(db, scope, tenantId) })
        .from(inspectionEvents)
        .innerJoin(inspections, and(eq(inspections.id, inspectionEvents.inspectionId), eq(inspections.tenantId, inspectionEvents.tenantId)))
        .where(and(eq(inspectionEvents.id, eventId), eq(inspectionEvents.tenantId, tenantId)))
        .get();
    if (!row || !row.visible) {
        // Absent is the administrator tier's own not-found; binned or hidden is a 404 for all.
        if (scope.kind === 'all' && !row) return;
        throw Errors.NotFound('Event not found');
    }
}

/**
 * The same for an agreement request (an e-sign envelope): it is as visible as the inspection it belongs to.
 * An envelope that does not exist, or belongs to another company, answers the same 404.
 */
export async function requireVisibleAgreementRequest(db: DB, scope: InspectionScope, tenantId: string, envelopeId: string): Promise<void> {
    const row = await db.select({ visible: visibleFlag(db, scope, tenantId) })
        .from(agreementRequests)
        .innerJoin(inspections, and(eq(inspections.id, agreementRequests.inspectionId), eq(inspections.tenantId, agreementRequests.tenantId)))
        .where(and(eq(agreementRequests.id, envelopeId), eq(agreementRequests.tenantId, tenantId)))
        .get();
    if (!row || !row.visible) throw Errors.NotFound('Agreement request not found');
}

/**
 * Refuses with 404 when the contact is not one the scope can see (or does not exist), with the same
 * answer for both. Use where a handler takes a contact id and would otherwise read around the scope.
 */
export async function requireVisibleContact(db: DB, scope: InspectionScope, tenantId: string, contactId: string): Promise<void> {
    if (scope.kind === 'all') return;
    const row = await db.select({ id: contacts.id }).from(contacts)
        .where(and(eq(contacts.id, contactId), eq(contacts.tenantId, tenantId), visibleContactsCondition(db, scope, tenantId))).get();
    if (!row) throw Errors.NotFound('Contact not found');
}

/**
 * Refuses with 404 when the inspection exists in this company and is not visible — binned, for
 * every scope, or not assigned to a restricted caller. An id that does not exist, or that
 * belongs to another company, passes silently so the caller's own not-found handling answers:
 * the two cases then look the same from outside.
 */
export async function assertInspectionVisible(db: DB, scope: InspectionScope, tenantId: string, inspectionId: string): Promise<void> {
    const row = await db.select({ visible: visibleFlag(db, scope, tenantId) })
        .from(inspections)
        .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)))
        .get();
    if (row && !row.visible) throw Errors.NotFound('Inspection not found');
}

/**
 * The path guard's form of the assertion: an inspection that does not exist, belongs to another
 * company, sits in the recycle bin or (for a restricted caller) is not on the caller's roster
 * all answer the same 404. Use `assertInspectionVisible` instead where the handler follows with
 * its own not-found.
 */
export async function requireVisibleInspection(db: DB, scope: InspectionScope, tenantId: string, inspectionId: string): Promise<void> {
    const row = await db.select({ visible: visibleFlag(db, scope, tenantId) })
        .from(inspections)
        .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId)))
        .get();
    if (!row || !row.visible) throw Errors.NotFound('Inspection not found');
}

/**
 * The recycle-bin stamp of one inspection: its `deletedAt`, null while live, undefined when
 * the id is not this company's. Memoised on the request env under one key, so the path guard
 * and the act guard — which both ask it on the same request, and again on every replay of an
 * offline import — share one read instead of paying for it each time.
 */
export function inspectionBinStamp(env: unknown, db: DB, tenantId: string, inspectionId: string): Promise<Date | null | undefined> {
    return memoOnce(env, `inspection-not-binned:${tenantId}:${inspectionId}`, async () => {
        const row = await db.select({ deletedAt: inspections.deletedAt }).from(inspections)
            .where(and(eq(inspections.id, inspectionId), eq(inspections.tenantId, tenantId))).get();
        return row ? row.deletedAt : undefined;
    });
}

/** The subset of `ids` the scope can see — never a binned one. Batched below D1's bind-parameter ceiling. */
export async function filterVisibleInspectionIds(db: DB, scope: InspectionScope, tenantId: string, ids: string[]): Promise<Set<string>> {
    const out = new Set<string>();
    for (let i = 0; i < ids.length; i += 50) {
        const rows = await db.select({ id: inspections.id }).from(inspections).where(and(
            eq(inspections.tenantId, tenantId),
            inArray(inspections.id, ids.slice(i, i + 50)),
            visibleInspectionsCondition(db, scope, tenantId),
        )).all();
        for (const r of rows) out.add(r.id);
    }
    return out;
}

/** Capability set -> scope. Fails closed: anything that lacks the capability is narrowed. */
export function scopeFromCapabilities(userId: string, caps: Pick<CapabilitySet, 'viewAllInspections'>): InspectionScope {
    return caps.viewAllInspections ? ALL_INSPECTIONS : { kind: 'assigned', userId };
}

/**
 * The acting user's scope, resolved from the request (capabilities are read fresh from the
 * database, never from the token) and remembered on the context so a request resolves it once.
 */
export async function resolveInspectionScope(c: Context<HonoConfig>): Promise<InspectionScope> {
    const cached = c.get('inspectionScope');
    if (cached) return cached;
    const role = c.get('userRole');
    const userId = c.get('user')?.sub;
    if (!isRole(role)) throw Errors.Unauthorized('No identity in context');
    // The administrator tier is pinned to everything and needs no identity to say so; anyone else must be a known person.
    if (!isAdminRole(role) && !userId) throw Errors.Unauthorized('No identity in context');
    const scope = isAdminRole(role) ? ALL_INSPECTIONS : scopeFromCapabilities(userId as string, await capabilitiesFor(c));
    c.set('inspectionScope', scope);
    return scope;
}
