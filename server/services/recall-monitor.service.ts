/**
 * Continuous recall monitoring: delivered equipment vs the current library.
 *
 * RecallChek's monthly monitoring is the paid incumbent's headline; here it
 * is a cron sweep over the tenant's own published inspections, matched
 * against the local library, with the data never leaving the deployment.
 *
 * ── Notification discipline ─────────────────────────────────────────────────
 * Only a definite Recall notifies immediately. Possible matches accumulate
 * into a weekly digest per company — possible is common (brand-level hits
 * especially) and notifying per possible would train companies to ignore
 * the channel that carries the definite ones. Every alert carries the
 * item location (inspection + section + item label + brand/model) so the
 * recipient can open the delivered report at the right equipment and
 * compare against what the report originally said.
 *
 * ── Chunking ────────────────────────────────────────────────────────────────
 * One invocation scans a bounded number of published inspections (id
 * cursor in recall_monitor_state, wrapping at the end) and matches each
 * recorded equipment item through the same `checkRecalls` the panel uses.
 * The alert ledger's unique key dedupes: re-scanning an inspection whose
 * equipment still matches a notice already alerted writes nothing and
 * notifies nobody. A notice that newly matches — published since the last
 * sweep, or newly parsed — is the only thing that can alert.
 */
import { and, asc, eq, gt, inArray, isNull } from 'drizzle-orm';
import {
    inspections, inspectionResults, users,
} from '../lib/db/schema';
import {
    recallMonitorAlerts, recallMonitorState,
} from '../lib/db/schema/recall';
import type { AppDrizzle } from '../lib/route-helpers';
import { ROLE } from '../lib/auth/roles';
import { checkRecalls } from '../lib/recall/match';
import { extractEquipmentItems } from '../lib/recall/equipment-items';
import { insertNotificationRow } from './notification.service';
import { logger } from '../lib/logger';

/** Published inspections scanned per invocation. */
export const MONITOR_INSPECTIONS_PER_CHUNK = 10;
/** Possible-level digest cadence. */
const MONITOR_DIGEST_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

export interface MonitorChunkResult {
    inspectionsScanned: number;
    equipmentChecked: number;
    /** New definite-recall alerts (notified immediately). */
    recallAlerts: number;
    /** New possible alerts (held for the digest). */
    possibleAlerts: number;
    /** Digest notifications written this chunk. */
    digestsSent: number;
    /** True when the scan wrapped to the beginning this chunk. */
    wrapped: boolean;
    more: boolean;
}

async function ensureMonitorState(db: AppDrizzle, nowMs: number) {
    await db.insert(recallMonitorState).values({
        id: 'default', updatedAt: new Date(nowMs),
    }).onConflictDoNothing();
    const rows = await db.select().from(recallMonitorState)
        .where(eq(recallMonitorState.id, 'default')).limit(1);
    return rows[0] ?? null;
}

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
async function sendPossibleDigest(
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

/** Run one bounded monitor chunk. */
export async function runRecallMonitorChunk(
    db: AppDrizzle,
    opts: { nowMs?: number; limit?: number } = {},
): Promise<MonitorChunkResult> {
    const nowMs = opts.nowMs ?? Date.now();
    const limit = opts.limit ?? MONITOR_INSPECTIONS_PER_CHUNK;
    const state = await ensureMonitorState(db, nowMs);
    const cursor = state?.cursorInspectionId ?? null;

    const published = await db.select({
        id: inspections.id,
        tenantId: inspections.tenantId,
        inspectorId: inspections.inspectorId,
        templateSnapshot: inspections.templateSnapshot,
    }).from(inspections).where(and(
        eq(inspections.reportStatus, 'published'),
        isNull(inspections.deletedAt),
        ...(cursor ? [gt(inspections.id, cursor)] : []),
    )).orderBy(asc(inspections.id)).limit(limit);

    let equipmentChecked = 0;
    let recallAlerts = 0;
    let possibleAlerts = 0;

    for (const inspection of published) {
        const resultRows = await db.select({ data: inspectionResults.data })
            .from(inspectionResults)
            .where(and(
                eq(inspectionResults.tenantId, inspection.tenantId),
                eq(inspectionResults.inspectionId, inspection.id),
            )).limit(1);
        if (resultRows.length === 0) continue;
        const items = extractEquipmentItems(
            inspection.templateSnapshot, resultRows[0].data,
        );
        for (const item of items) {
            equipmentChecked++;
            const result = await checkRecalls(db, item, nowMs);
            if (result.tier !== 'recall' && result.tier !== 'possible') continue;
            for (const notice of result.notices) {
                // Per-notice level decides: quiet brand rows never alert,
                // possible rows digest even inside a recall answer.
                if (notice.level === 'quiet') continue;
                const level = notice.level;
                const inserted = await db.insert(recallMonitorAlerts).values({
                    id: crypto.randomUUID(),
                    tenantId: inspection.tenantId,
                    inspectionId: inspection.id,
                    unitId: '_default',
                    sectionId: item.sectionId,
                    itemId: item.itemId,
                    itemLabel: item.itemLabel,
                    recallId: notice.id,
                    level,
                    notifiedAt: level === 'recall' ? new Date(nowMs) : null,
                    createdAt: new Date(nowMs),
                }).onConflictDoNothing()
                    .returning({ id: recallMonitorAlerts.id });
                if (inserted.length === 0) continue; // already alerted
                if (level === 'possible') { possibleAlerts++; continue; }
                recallAlerts++;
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
                        sectionId: item.sectionId, itemId: item.itemId,
                        itemLabel: item.itemLabel, brand: item.brand,
                        model: item.model, serial: item.serial ?? null,
                        recallId: notice.id, level,
                    },
                }, nowMs);
            }
        }
    }

    const wrapped = published.length < limit;
    const digestsSent = wrapped
        ? await sendPossibleDigest(db, nowMs, state?.lastDigestAt ?? null)
        : 0;
    await db.update(recallMonitorState).set({
        cursorInspectionId: wrapped
            ? null : published[published.length - 1].id,
        lastRunAt: new Date(nowMs),
        ...(digestsSent > 0 ? { lastDigestAt: new Date(nowMs) } : {}),
        updatedAt: new Date(nowMs),
    }).where(eq(recallMonitorState.id, 'default'));

    if (recallAlerts > 0 || possibleAlerts > 0) {
        logger.info('recall monitor chunk', {
            inspectionsScanned: published.length, equipmentChecked,
            recallAlerts, possibleAlerts, digestsSent,
        });
    }
    return {
        inspectionsScanned: published.length,
        equipmentChecked,
        recallAlerts,
        possibleAlerts,
        digestsSent,
        wrapped,
        more: !wrapped,
    };
}

/** Cron probe: is there published equipment to scan, or a digest due? */
export async function recallMonitorDue(db: AppDrizzle, nowMs: number): Promise<boolean> {
    const state = await ensureMonitorState(db, nowMs);
    if (state?.cursorInspectionId) return true;
    const published = await db.select({ id: inspections.id }).from(inspections)
        .where(and(
            eq(inspections.reportStatus, 'published'),
            isNull(inspections.deletedAt),
        )).limit(1);
    if (published.length > 0) return true;
    const pending = await db.select({ id: recallMonitorAlerts.id })
        .from(recallMonitorAlerts).where(and(
            eq(recallMonitorAlerts.level, 'possible'),
            isNull(recallMonitorAlerts.notifiedAt),
        )).limit(1);
    return pending.length > 0
        && (!state?.lastDigestAt
            || nowMs - state.lastDigestAt.getTime() >= MONITOR_DIGEST_INTERVAL_MS);
}
