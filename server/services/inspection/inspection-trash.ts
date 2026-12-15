import { and, asc, desc, eq, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { inspections, inspectionInspectors, inspectionTombstones, users } from '../../lib/db/schema';
import { deleteInspectionCascade } from './inspection-cascade';
import type { CollabNamespaces } from '../../lib/collab/collab-namespaces';
import { logger } from '../../lib/logger';

/**
 * The recycle bin for deleted inspections (#610).
 *
 * Deleting an inspection no longer erases it on the spot. `binInspection`
 * stamps `inspections.deleted_at` (and who did it) and records the id in
 * `inspection_tombstones`, exactly as the hard delete always did, so a
 * create replayed later by a device that minted the id is still refused
 * with 409 INSPECTION_ID_DELETED while the inspection sits in the bin.
 * Nothing the inspection owns is touched: results, photos, reports,
 * invoices, agreement requests and their signing records all stay as they
 * were, which is what makes a restore a matter of clearing two columns
 * (and the tombstone) rather than a reconstruction. While binned, the
 * inspection is invisible to ordinary reads (see
 * `lib/inspection/visibility.ts`, where the not-binned condition is part
 * of the one visibility definition) and its public links stop resolving.
 *
 * After the retention window the purge sweep runs the same hard-delete
 * cascade a delete used to run immediately — child rows, stored files,
 * collab documents — so a binned inspection is eventually erased for
 * good, photos included. The tombstone outlives the purge, as before.
 */

/** Days a deleted inspection stays restorable before it is purged for good. */
export const TRASH_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** When a binned inspection becomes due for permanent purge. */
function trashPurgeAt(deletedAt: Date): Date {
    return new Date(deletedAt.getTime() + TRASH_RETENTION_DAYS * DAY_MS);
}

/**
 * Move a live inspection to the recycle bin. The tombstone is written
 * first: if that fails nothing has changed and the delete can be retried,
 * the same safe direction the hard-delete cascade takes. Returns false
 * when the inspection is not there or is already binned.
 */
export async function binInspection(
    db: DrizzleD1Database,
    tenantId: string,
    inspectionId: string,
    deletedBy: string | null,
    now: Date = new Date(),
): Promise<boolean> {
    await db.insert(inspectionTombstones)
        .values({ tenantId, inspectionId, deletedAt: now })
        .onConflictDoNothing();
    const rows = await db.update(inspections)
        .set({ deletedAt: now, deletedBy })
        .where(and(
            eq(inspections.id, inspectionId),
            eq(inspections.tenantId, tenantId),
            isNull(inspections.deletedAt),
        ))
        .returning({ id: inspections.id });
    return rows.length > 0;
}

/**
 * Bring a binned inspection back. The tombstone goes with the bin stamp:
 * while the inspection is live again its id is an ordinary id, and a
 * create replay naming it is the idempotent answer, not a refusal.
 * Returns false when the inspection is not in the bin.
 */
export async function restoreInspection(
    db: DrizzleD1Database,
    tenantId: string,
    inspectionId: string,
): Promise<boolean> {
    const rows = await db.update(inspections)
        .set({ deletedAt: null, deletedBy: null })
        .where(and(
            eq(inspections.id, inspectionId),
            eq(inspections.tenantId, tenantId),
            isNotNull(inspections.deletedAt),
        ))
        .returning({ id: inspections.id });
    if (rows.length === 0) return false;
    await db.delete(inspectionTombstones).where(and(
        eq(inspectionTombstones.tenantId, tenantId),
        eq(inspectionTombstones.inspectionId, inspectionId),
    ));
    return true;
}

export interface TrashedInspection {
    id: string;
    propertyAddress: string;
    date: string;
    status: string;
    deletedAt: string;
    deletedByName: string | null;
    purgeAt: string;
}

/**
 * The company's recycle bin, newest deletion first. `leadOnlyForUserId`
 * narrows it to the inspections that person leads — the same set they
 * could delete — for a caller without `scheduleOthers`; null lists the
 * whole company's bin.
 */
export async function listTrashedInspections(
    db: DrizzleD1Database,
    tenantId: string,
    leadOnlyForUserId: string | null,
    limit = 200,
): Promise<TrashedInspection[]> {
    let leadIds: string[] | null = null;
    if (leadOnlyForUserId) {
        const roster = await db.select({ inspectionId: inspectionInspectors.inspectionId })
            .from(inspectionInspectors)
            .where(and(
                eq(inspectionInspectors.tenantId, tenantId),
                eq(inspectionInspectors.userId, leadOnlyForUserId),
                eq(inspectionInspectors.role, 'lead'),
            ));
        leadIds = roster.map((r) => r.inspectionId);
    }
    const rows = await db.select({
        id: inspections.id,
        propertyAddress: inspections.propertyAddress,
        date: inspections.date,
        status: inspections.status,
        deletedAt: inspections.deletedAt,
        deletedByName: users.name,
    })
        .from(inspections)
        .leftJoin(users, and(eq(users.id, inspections.deletedBy), eq(users.tenantId, tenantId)))
        .where(and(
            eq(inspections.tenantId, tenantId),
            isNotNull(inspections.deletedAt),
            ...(leadOnlyForUserId
                ? [or(
                    eq(inspections.inspectorId, leadOnlyForUserId),
                    ...(leadIds && leadIds.length > 0 ? [inArray(inspections.id, leadIds)] : []),
                )]
                : []),
        ))
        .orderBy(desc(inspections.deletedAt), desc(inspections.id))
        .limit(limit);
    return rows.map((r) => ({
        id: r.id,
        propertyAddress: r.propertyAddress,
        date: r.date,
        status: r.status,
        deletedAt: (r.deletedAt as Date).toISOString(),
        deletedByName: r.deletedByName ?? null,
        purgeAt: trashPurgeAt(r.deletedAt as Date).toISOString(),
    }));
}

/** Is any binned inspection past its retention window? The purge job's probe. */
export async function hasDueTrashPurge(db: DrizzleD1Database, now: Date = new Date()): Promise<boolean> {
    const cutoff = new Date(now.getTime() - TRASH_RETENTION_DAYS * DAY_MS);
    const row = await db.select({ id: inspections.id }).from(inspections)
        .where(and(isNotNull(inspections.deletedAt), lte(inspections.deletedAt, cutoff)))
        .limit(1).get();
    return !!row;
}

/**
 * Permanently purge up to `limit` binned inspections whose retention
 * window has passed, oldest first, across every company. Each one runs
 * the full hard-delete cascade; one failure is logged and left for the
 * next sweep rather than stopping the rest. Returns how many were purged.
 */
export async function purgeExpiredTrash(
    db: DrizzleD1Database,
    r2: R2Bucket,
    now: Date = new Date(),
    limit = 10,
    collab?: CollabNamespaces,
): Promise<number> {
    const cutoff = new Date(now.getTime() - TRASH_RETENTION_DAYS * DAY_MS);
    const due = await db.select({ id: inspections.id, tenantId: inspections.tenantId })
        .from(inspections)
        .where(and(isNotNull(inspections.deletedAt), lte(inspections.deletedAt, cutoff)))
        .orderBy(asc(inspections.deletedAt), asc(inspections.id))
        .limit(limit);
    let purged = 0;
    for (const row of due) {
        try {
            await deleteInspectionCascade(db, r2, row.tenantId, row.id, collab);
            purged += 1;
        } catch (err) {
            logger.error('trash purge failed for one inspection; left for the next sweep',
                { tenantId: row.tenantId, inspectionId: row.id },
                err instanceof Error ? err : undefined);
        }
    }
    return purged;
}
