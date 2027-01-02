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

/**
 * Send the weekly possible-level digest when due: one notification per
 * company summarizing its un-notified possible alerts, then stamp them.
 * Returns digest notifications written.
 */
export async function sendPossibleDigest(
    db: AppDrizzle, nowMs: number, lastDigestAt: Date | null,
): Promise<number> {
    if (lastDigestAt
        && nowMs - lastDigestAt.getTime() < MONITOR_DIGEST_INTERVAL_MS) {
        return 0;
    }
    const pending = await db.select().from(recallMonitorAlerts).where(and(
        eq(recallMonitorAlerts.level, 'possible'),
        isNull(recallMonitorAlerts.notifiedAt),
    )).limit(500);
    if (pending.length === 0) return 0;
    const byTenant = new Map<string, typeof pending>();
    for (const alert of pending) {
        const list = byTenant.get(alert.tenantId) ?? [];
        list.push(alert);
        byTenant.set(alert.tenantId, list);
    }
    let sent = 0;
    for (const [tenantId, alerts] of byTenant) {
        const lines = alerts.slice(0, 10).map((a) =>
            `- ${a.itemLabel} (inspection ${a.inspectionId}, item ${a.itemId})`);
        sent += await notifyCompany(db, tenantId, null, {
            type: 'equipment.recall_possible_digest',
            title: `${alerts.length} possible recall${alerts.length === 1 ? '' : 's'} on delivered equipment`,
            body: [
                'Equipment in published reports may match a recall notice. '
                + 'These are possible matches only — verify applicability '
                + 'with the manufacturer before contacting clients.',
                ...lines,
                ...(alerts.length > 10 ? [`…and ${alerts.length - 10} more.`] : []),
            ].join('\n'),
            inspectionId: alerts[0].inspectionId,
            metadata: {
                alertIds: alerts.map((a) => a.id),
                items: alerts.map((a) => ({
                    inspectionId: a.inspectionId, sectionId: a.sectionId,
                    itemId: a.itemId, itemLabel: a.itemLabel,
                    recallId: a.recallId,
                })),
            },
        }, nowMs);
        for (const alert of alerts) {
            await db.update(recallMonitorAlerts)
                .set({ notifiedAt: new Date(nowMs) })
                .where(and(
                    eq(recallMonitorAlerts.id, alert.id),
                    eq(recallMonitorAlerts.tenantId, tenantId),
                ));
        }
    }
    return sent;
}

export async function notifyRecallAlert(
    db: AppDrizzle,
    inspection: { id: string; tenantId: string; inspectorId: string | null },
    item: EquipmentItem,
    notice: { id: string; title: string; number: string | null; hazard: string | null; remedy: string | null; url: string | null },
    nowMs: number,
): Promise<void> {
    await notifyCompany(db, inspection.tenantId, inspection.inspectorId, {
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
            unitId: item.unitId, sectionId: item.sectionId, itemId: item.itemId,
            ...(item.group ? { group: item.group } : {}),
            itemLabel: item.itemLabel, brand: item.brand,
            model: item.model, serial: item.serial ?? null,
            recallId: notice.id, level: 'recall',
        },
    }, nowMs);
}

/** Newest sync-state update across both sources, or null when neither synced. */
