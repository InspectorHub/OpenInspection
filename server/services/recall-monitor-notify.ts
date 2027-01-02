/**
 * Recall monitor notifications: who hears about a definite hit, and
 * the weekly possible-match digest. Split from
 * `recall-monitor.service.ts`, which owns the sweep and alert ledger.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { users } from '../lib/db/schema';
import { recallMonitorAlerts } from '../lib/db/schema/recall';
import type { AppDrizzle } from '../lib/route-helpers';
import { ROLE } from '../lib/auth/roles';
import type { EquipmentItem } from '../lib/recall/equipment-items';
import { insertNotificationRow } from './notification.service';

/** Possible-level digest cadence. */
export const MONITOR_DIGEST_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

/** Staff recipients for a company alert: owners/managers + the inspector. */
async function alertRecipients(
    db: AppDrizzle, tenantId: string, inspectorId: string | null,
): Promise<string[]> {
    const admins = await db.select({ id: users.id }).from(users).where(and(
        eq(users.tenantId, tenantId),
        inArray(users.role, [ROLE.OWNER, ROLE.MANAGER]),
        isNull(users.deletedAt),
    ));
    const ids = new Set(admins.map((a) => a.id));
    if (inspectorId) ids.add(inspectorId);
    return [...ids];
}

async function notifyCompany(
    db: AppDrizzle,
    tenantId: string,
    inspectorId: string | null,
    notice: {
        type: string;
        title: string;
        body: string;
        inspectionId: string;
        metadata: Record<string, unknown>;
    },
    nowMs: number,
): Promise<number> {
    const recipients = await alertRecipients(db, tenantId, inspectorId);
    for (const userId of recipients) {
        await insertNotificationRow(db, {
            id: crypto.randomUUID(),
            tenantId,
            userId,
            type: notice.type,
            title: notice.title,
            body: notice.body,
            entityType: 'inspection',
            entityId: notice.inspectionId,
            inspectionId: notice.inspectionId,
            metadata: notice.metadata,
            readAt: null,
            archivedAt: null,
            createdAt: new Date(nowMs),
        });
    }
    return recipients.length;
}

export interface DigestResult {
    /** Digest notifications written. */
    sent: number;
    /** True when no pending possible alerts remain beyond this page. */
    drained: boolean;
    /** True when pending alerts existed at all. */
    hadPending: boolean;
}

/**
 * Send one page of the weekly possible-level digest when due: one
 * notification per company summarizing its un-notified possible
 * alerts. Rows are claimed atomically (notified_at stamp) before
 * notifying, so concurrent digest runs cannot double-send; a tenant
 * with no recipients gets its claim released so a later eligible
 * recipient can still receive it. `drained` is false while more
 * pages remain — the caller must not advance the weekly timestamp
 * until the pending set is fully drained.
 */
export async function sendPossibleDigest(
    db: AppDrizzle, nowMs: number, lastDigestAt: Date | null,
): Promise<DigestResult> {
    if (lastDigestAt
        && nowMs - lastDigestAt.getTime() < MONITOR_DIGEST_INTERVAL_MS) {
        return { sent: 0, drained: true, hadPending: false };
    }
    const pending = await db.select().from(recallMonitorAlerts).where(and(
        eq(recallMonitorAlerts.level, 'possible'),
        isNull(recallMonitorAlerts.notifiedAt),
    )).limit(500);
    if (pending.length === 0) return { sent: 0, drained: true, hadPending: false };
    const byTenant = new Map<string, typeof pending>();
    for (const alert of pending) {
        const list = byTenant.get(alert.tenantId) ?? [];
        list.push(alert);
        byTenant.set(alert.tenantId, list);
    }
    let sent = 0;
    for (const [tenantId, alerts] of byTenant) {
        // Atomic claim: only rows still un-notified become ours.
        const claimedIds: string[] = [];
        const releaseClaimedIds = async (ids: string[]) => {
            for (let start = 0; start < ids.length; start += 90) {
                await db.update(recallMonitorAlerts)
                    .set({ notifiedAt: null })
                    .where(and(
                        eq(recallMonitorAlerts.tenantId, tenantId),
                        inArray(recallMonitorAlerts.id, ids.slice(start, start + 90)),
                        eq(recallMonitorAlerts.notifiedAt, new Date(nowMs)),
                    ));
            }
        };
        try {
        for (let start = 0; start < alerts.length; start += 90) {
            const claimed = await db.update(recallMonitorAlerts)
                .set({ notifiedAt: new Date(nowMs) })
                .where(and(
                    eq(recallMonitorAlerts.tenantId, tenantId),
                    inArray(recallMonitorAlerts.id,
                        alerts.slice(start, start + 90).map((a) => a.id)),
                    // Level in the predicate: an alert another sweep
                    // just promoted to definite is not digest material.
                    eq(recallMonitorAlerts.level, 'possible'),
                    isNull(recallMonitorAlerts.notifiedAt),
                ))
                .returning({ id: recallMonitorAlerts.id });
            claimedIds.push(...claimed.map((row) => row.id));
        }
        } catch (err) {
            // A later claim batch failing must not strand the rows an
            // earlier batch stamped: no digest contains them yet.
            await releaseClaimedIds(claimedIds);
            throw err;
        }
        const claimed = alerts.filter((a) => claimedIds.includes(a.id));
        if (claimed.length === 0) continue;
        const releaseClaim = async () => {
            for (let start = 0; start < claimed.length; start += 90) {
                await db.update(recallMonitorAlerts)
                    .set({ notifiedAt: null })
                    .where(and(
                        eq(recallMonitorAlerts.tenantId, tenantId),
                        inArray(recallMonitorAlerts.id,
                            claimed.slice(start, start + 90).map((a) => a.id)),
                        eq(recallMonitorAlerts.notifiedAt, new Date(nowMs)),
                    ));
            }
        };
        const lines = claimed.slice(0, 10).map((a) =>
            `- ${a.itemLabel}${a.groupKey ? ` (${a.groupKey})` : ''}`
            + `${a.unitId && a.unitId !== '_default' ? ` [unit ${a.unitId}]` : ''}`
            + ` (inspection ${a.inspectionId}, item ${a.itemId})`);
        let recipients: number;
        try {
            recipients = await notifyCompany(db, tenantId, null, {
                type: 'equipment.recall_possible_digest',
                title: `${claimed.length} possible recall${claimed.length === 1 ? '' : 's'} on delivered equipment`,
                body: [
                    'Equipment in published reports may match a recall notice. '
                    + 'These are possible matches only — verify applicability '
                    + 'with the manufacturer before contacting clients.',
                    ...lines,
                    ...(claimed.length > 10 ? [`…and ${claimed.length - 10} more.`] : []),
                ].join('\n'),
                inspectionId: claimed[0].inspectionId,
                metadata: {
                    alertIds: claimed.map((a) => a.id),
                    items: claimed.map((a) => ({
                        inspectionId: a.inspectionId, reportId: a.reportId, unitId: a.unitId,
                        sectionId: a.sectionId, itemId: a.itemId,
                        groupKey: a.groupKey, itemLabel: a.itemLabel,
                        recallId: a.recallId,
                    })),
                },
            }, nowMs);
        } catch (err) {
            await releaseClaim();
            throw err;
        }
        if (recipients === 0) {
            // Nobody to notify: leave the alerts pending for a later
            // cycle instead of stamping them delivered.
            await releaseClaim();
        } else {
            sent += recipients;
        }
    }
    const remaining = await db.select({ id: recallMonitorAlerts.id })
        .from(recallMonitorAlerts).where(and(
            eq(recallMonitorAlerts.level, 'possible'),
            isNull(recallMonitorAlerts.notifiedAt),
        )).limit(1);
    // Zero-recipient tenants leave pending rows behind; that must not
    // block the weekly timestamp (and every later sweep) forever —
    // they retry next cycle. A full page with more behind it is the
    // only not-drained case.
    const drained = pending.length < 500 || remaining.length === 0;
    return { sent, drained, hadPending: true };
}

export async function notifyRecallAlert(
    db: AppDrizzle,
    inspection: { id: string; tenantId: string; inspectorId: string | null; reportId?: string },
    item: EquipmentItem,
    notice: { id: string; title: string; number: string | null; hazard: string | null; remedy: string | null; url: string | null },
    nowMs: number,
): Promise<number> {
    return notifyCompany(db, inspection.tenantId, inspection.inspectorId, {
        type: 'equipment.recall_monitor',
        title: `Recall: ${item.brand} ${item.model} in a published report`,
        body: [
            `${item.itemLabel} (${item.brand} ${item.model}`
            + `${item.serial ? `, serial ${item.serial}` : ''}) `
            + `matches a recall notice: ${notice.title}`
            + `${notice.number ? ` (${notice.number})` : ''}.`,
            ...(notice.hazard ? [`Hazard: ${notice.hazard}`] : []),
            ...(notice.remedy ? [`Remedy: ${notice.remedy}`] : []),
            ...(notice.url ? [notice.url] : []),
            `Item location: section ${item.sectionId}, item ${item.itemId}. `
            + 'Compare against the delivered report before contacting the client.',
        ].join('\n'),
        inspectionId: inspection.id,
        metadata: {
            reportId: inspection.reportId ?? '',
            unitId: item.unitId, sectionId: item.sectionId, itemId: item.itemId,
            ...(item.group ? { group: item.group } : {}),
            itemLabel: item.itemLabel, brand: item.brand,
            model: item.model, serial: item.serial ?? null,
            recallId: notice.id, level: 'recall',
        },
    }, nowMs);
}

/** Newest sync-state update across both sources, or null when neither synced. */
