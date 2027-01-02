/**
 * Continuous recall monitoring: delivered equipment vs the current
 * library. Only a definite Recall notifies immediately; possible
 * matches accumulate into a weekly digest per company. One invocation
 * scans a bounded number of published reports and equipment items
 * (cursor in recall_monitor_state, wrapping at the end) through the
 * same `checkRecalls` the panel uses. The alert ledger dedupes, with
 * possible-to-definite promotion and unnotified-definite retry. A
 * fresh sweep stamps the library state it started from; a later sync
 * makes the probe due again.
 */
import { and, desc, eq, gt, isNotNull, isNull, or } from 'drizzle-orm';
import { inspections, reports, reportVersions } from '../lib/db/schema';
import {
    recallMonitorAlerts, recallMonitorState,
} from '../lib/db/schema/recall';
import type { AppDrizzle } from '../lib/route-helpers';
import { checkRecalls } from '../lib/recall/match';
import {
    equipmentItemKey, extractEquipmentItems,
} from '../lib/recall/equipment-items';
import {
    resolveAddressedResultsRow, resolveAddressedTemplateSnapshot,
} from '../lib/inspection/addressed-report';
import { readSyncState } from '../lib/recall/sync-state';
import {
    MONITOR_DIGEST_INTERVAL_MS, notifyRecallAlert, sendPossibleDigest,
} from './recall-monitor-notify';
import { logger } from '../lib/logger';
import { publishedScanUnits } from './recall-monitor-candidates';

/** Published inspections scanned per invocation. */
export const MONITOR_INSPECTIONS_PER_CHUNK = 5;
/**
 * Equipment items matched per invocation, across inspections. Each
 * check is several index queries; with sync states preloaded once,
 * 5 inspections (2 reads each) + 6 checks stays inside the free-tier
 * subrequest budget with headroom for alert writes.
 */
const MONITOR_ITEMS_PER_CHUNK = 6;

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

async function librarySyncStamp(db: AppDrizzle): Promise<number | null> {
    const [cpsc, healthCanada] = await Promise.all([
        readSyncState(db, 'cpsc'), readSyncState(db, 'health_canada'),
    ]);
    const stamps = [cpsc, healthCanada]
        .filter((row) => row?.lastSuccessAt)
        .map((row) => row!.updatedAt.getTime());
    return stamps.length > 0 ? Math.max(...stamps) : null;
}

/** Run one bounded monitor chunk. */
export async function runRecallMonitorChunk(
    db: AppDrizzle,
    opts: { nowMs?: number; limit?: number; itemLimit?: number } = {},
): Promise<MonitorChunkResult> {
    const nowMs = opts.nowMs ?? Date.now();
    const limit = opts.limit ?? MONITOR_INSPECTIONS_PER_CHUNK;
    const itemLimit = opts.itemLimit ?? MONITOR_ITEMS_PER_CHUNK;
    const state = await ensureMonitorState(db, nowMs);
    const cursor = state?.cursorInspectionId ?? null;
    const cursorReport = state?.cursorReportId ?? null;
    const equipmentCursor = state?.cursorEquipmentKey ?? null;
    const freshSweep = cursor === null;
    // Sync states read once per chunk and preloaded into every check.
    const [cpscState, hcState] = await Promise.all([
        readSyncState(db, 'cpsc'), readSyncState(db, 'health_canada'),
    ]);
    const syncStates = { cpsc: cpscState, healthCanada: hcState };
    // Stamp the library state this sweep answers from; a sync landing
    // after it makes the next probe due again.
    const sweepStamp = freshSweep
        ? ([cpscState, hcState]
            .filter((row) => row?.lastSuccessAt)
            .map((row) => row!.updatedAt.getTime())
            .reduce((max, ms) => Math.max(max, ms), 0) || nowMs)
        : null;

    // Digest overflow (>1 page) drains between sweeps, advancing the
    // weekly timestamp only once fully drained. A page-sized pending
    // set waits for the wrap digest, after the scan promotes what it can.
    if (freshSweep
        && (!state?.lastDigestAt
            || nowMs - state.lastDigestAt.getTime()
                >= MONITOR_DIGEST_INTERVAL_MS)) {
        const overflow = await db.select({ id: recallMonitorAlerts.id })
            .from(recallMonitorAlerts).where(and(
                eq(recallMonitorAlerts.level, 'possible'),
                isNull(recallMonitorAlerts.notifiedAt),
            )).limit(501);
        if (overflow.length > 500) {
            const digest = await sendPossibleDigest(
                db, nowMs, state?.lastDigestAt ?? null,
            );
            await db.update(recallMonitorState).set({
                lastRunAt: new Date(nowMs),
                ...(digest.drained ? { lastDigestAt: new Date(nowMs) } : {}),
                updatedAt: new Date(nowMs),
            }).where(eq(recallMonitorState.id, 'default'));
            return {
                inspectionsScanned: 0, equipmentChecked: 0,
                recallAlerts: 0, possibleAlerts: 0,
                digestsSent: digest.sent, wrapped: false, more: true,
            };
        }
    }

    const { published, hasMoreCandidates } = await publishedScanUnits(
        db, cursor, cursorReport, equipmentCursor, limit);

    let equipmentChecked = 0;
    let recallAlerts = 0;
    let possibleAlerts = 0;
    let inspectionsScanned = 0;
    let nextCursor: string | null = null;
    let nextCursorReport: string | null = null;
    let nextEquipmentCursor: string | null = null;
    let budgetExhausted = false;

    for (const inspection of published) {
        if (budgetExhausted) break;
        inspectionsScanned++;
        // This report's own findings and structure: reading results
        // by inspection alone could land on a sibling report's row.
        const addressedReportId = inspection.reportId || undefined;
        const [{ row }, liveTemplate] = await Promise.all([
            resolveAddressedResultsRow(
                db, inspection.tenantId, inspection.id, addressedReportId),
            resolveAddressedTemplateSnapshot(
                db, inspection.tenantId, inspection.id, addressedReportId),
        ]);
        // A reopened report's delivered equipment is its frozen
        // published version; the editable draft may already differ.
        // No readable version means the delivered state is unknown:
        // skip the unit rather than alert on the draft.
        let data: unknown = row?.data;
        let templateSnapshot: unknown = liveTemplate;
        if (inspection.reportStatus !== 'published' && inspection.reportId) {
            const version = await db.select({
                snapshotJson: reportVersions.snapshotJson,
            }).from(reportVersions).where(and(
                eq(reportVersions.tenantId, inspection.tenantId),
                eq(reportVersions.inspectionId, inspection.id),
                inspection.reportKind === 'primary'
                    ? or(eq(reportVersions.reportId, inspection.reportId),
                        isNull(reportVersions.reportId))
                    : eq(reportVersions.reportId, inspection.reportId),
            )).orderBy(desc(reportVersions.versionNumber)).limit(1);
            let frozen: { data?: unknown; inspection?: {
                templateSnapshot?: unknown;
            } } | null = null;
            try {
                frozen = version[0]
                    ? JSON.parse(version[0].snapshotJson) as typeof frozen
                    : null;
            } catch { frozen = null; }
            if (!frozen || typeof frozen.data !== 'object'
                || frozen.data === null) {
                nextCursor = inspection.id;
                nextCursorReport = inspection.reportId;
                nextEquipmentCursor = null;
                continue;
            }
            data = frozen.data;
            if (inspection.reportKind === 'primary'
                && frozen.inspection?.templateSnapshot) {
                templateSnapshot = frozen.inspection.templateSnapshot;
            }
        }
        if (!row && inspection.reportStatus === 'published') {
            // No results row: still advance past this inspection, or a
            // page of them repeats forever at the same cursor.
            nextCursor = inspection.id;
            nextCursorReport = inspection.reportId;
            nextEquipmentCursor = null;
            continue;
        }
        // Sorted by the resume key: template order is not key order,
        // and the resume guard compares keys.
        const items = extractEquipmentItems(templateSnapshot, data)
            // Raw string order, matching the resume guard's comparison.
            .sort((a, b) => (equipmentItemKey(a) < equipmentItemKey(b) ? -1 : 1));
        for (const item of items) {
            const key = equipmentItemKey(item);
            if (inspection.id === cursor
                && inspection.reportId === (cursorReport ?? '')
                && equipmentCursor && key <= equipmentCursor) {
                continue;
            }
            if (equipmentChecked >= itemLimit) {
                // Resume inside this inspection, after the last item
                // actually checked. '!' resumes at its first item (it
                // sorts before every equipment key): a null equipment
                // cursor would skip the inspection entirely.
                budgetExhausted = true;
                const checkedHere: boolean = nextCursor === inspection.id
                    && nextCursorReport === inspection.reportId
                    && nextEquipmentCursor !== null;
                nextCursor = inspection.id;
                nextCursorReport = inspection.reportId;
                nextEquipmentCursor = checkedHere
                    ? nextEquipmentCursor
                    : inspection.id === cursor
                        && inspection.reportId === (cursorReport ?? '')
                        ? (equipmentCursor ?? '!')
                        : '!';
                break;
            }
            equipmentChecked++;
            nextCursor = inspection.id;
            nextCursorReport = inspection.reportId;
            nextEquipmentCursor = key;
            const result = await checkRecalls(db, item, nowMs, syncStates);
            if (result.tier !== 'recall' && result.tier !== 'possible') continue;
            const groupKey = (item.group ?? '').trim().toLowerCase();
            for (const notice of result.notices) {
                // Per-notice level decides: quiet brand rows never alert,
                // possible rows digest even inside a recall answer.
                if (notice.level === 'quiet') continue;
                const level = notice.level;
                const existing = await db.select()
                    .from(recallMonitorAlerts).where(and(
                        eq(recallMonitorAlerts.tenantId, inspection.tenantId),
                        eq(recallMonitorAlerts.inspectionId, inspection.id),
                        eq(recallMonitorAlerts.reportId, inspection.reportId),
                        eq(recallMonitorAlerts.unitId, item.unitId),
                        eq(recallMonitorAlerts.sectionId, item.sectionId),
                        eq(recallMonitorAlerts.itemId, item.itemId),
                        eq(recallMonitorAlerts.groupKey, groupKey),
                        eq(recallMonitorAlerts.recallId, notice.id),
                    )).limit(1);
                const alert = existing[0];
                if (alert?.level === 'recall' && alert.notifiedAt) continue;
                if (alert?.level === 'possible' && level === 'possible') continue;
                let alertId = alert?.id;
                if (!alert) {
                    alertId = crypto.randomUUID();
                    await db.insert(recallMonitorAlerts).values({
                        id: alertId,
                        tenantId: inspection.tenantId,
                        inspectionId: inspection.id,
                        reportId: inspection.reportId,
                        unitId: item.unitId,
                        sectionId: item.sectionId,
                        itemId: item.itemId,
                        groupKey,
                        itemLabel: item.itemLabel,
                        recallId: notice.id,
                        level,
                        // Stamped only after the notification lands; a
                        // definite alert left unstamped retries next sweep.
                        notifiedAt: null,
                        createdAt: new Date(nowMs),
                    }).onConflictDoNothing();
                    // A concurrent chunk may have won the insert; re-read
                    // so the upgrade/notify decision uses the stored row.
                    const stored = await db.select()
                        .from(recallMonitorAlerts).where(and(
                            eq(recallMonitorAlerts.tenantId, inspection.tenantId),
                            eq(recallMonitorAlerts.inspectionId, inspection.id),
                            eq(recallMonitorAlerts.reportId, inspection.reportId),
                            eq(recallMonitorAlerts.unitId, item.unitId),
                            eq(recallMonitorAlerts.sectionId, item.sectionId),
                            eq(recallMonitorAlerts.itemId, item.itemId),
                            eq(recallMonitorAlerts.groupKey, groupKey),
                            eq(recallMonitorAlerts.recallId, notice.id),
                        )).limit(1);
                    if (stored[0]?.level === 'recall' && stored[0].notifiedAt) continue;
                    if (stored[0]?.level === 'possible' && level === 'possible') {
                        possibleAlerts++;
                        continue;
                    }
                    alertId = stored[0]?.id ?? alertId;
                }
                if (level === 'possible') { possibleAlerts++; continue; }
                if (alert?.level === 'possible') {
                    // Promotion clears the digest stamp: the definite
                    // notification has not happened yet, and a failed
                    // one must retry instead of reading as delivered.
                    await db.update(recallMonitorAlerts)
                        .set({ level: 'recall', notifiedAt: null })
                        .where(and(eq(recallMonitorAlerts.id, alert.id),
                            eq(recallMonitorAlerts.tenantId, inspection.tenantId),
                            eq(recallMonitorAlerts.level, 'possible')));
                }
                // Atomic claim before notifying: overlapping chunks
                // cannot both deliver the same definite alert.
                const claimed = await db.update(recallMonitorAlerts)
                    .set({ notifiedAt: new Date(nowMs) })
                    .where(and(
                        eq(recallMonitorAlerts.id, alertId!),
                        eq(recallMonitorAlerts.tenantId, inspection.tenantId),
                        isNull(recallMonitorAlerts.notifiedAt),
                    ))
                    .returning({ id: recallMonitorAlerts.id });
                if (claimed.length === 0) continue;
                recallAlerts++;
                const releaseClaim = () => db.update(recallMonitorAlerts)
                    .set({ notifiedAt: null })
                    .where(and(
                        eq(recallMonitorAlerts.id, alertId!),
                        eq(recallMonitorAlerts.tenantId, inspection.tenantId),
                        eq(recallMonitorAlerts.notifiedAt, new Date(nowMs)),
                    ));
                try {
                    const recipients = await notifyRecallAlert(
                        db, inspection, item, notice, nowMs,
                    );
                    if (recipients === 0) await releaseClaim();
                } catch (err) {
                    await releaseClaim();
                    throw err;
                }
            }
        }
        if (!budgetExhausted) {
            nextCursor = inspection.id;
            nextCursorReport = inspection.reportId;
            nextEquipmentCursor = null;
        }
    }

    const wrapped = !budgetExhausted && !hasMoreCandidates
        && published.length < limit;
    const digest = wrapped
        ? await sendPossibleDigest(db, nowMs, state?.lastDigestAt ?? null)
        : { sent: 0, drained: true, hadPending: false };
    const digestsSent = digest.sent;
    await db.update(recallMonitorState).set({
        cursorInspectionId: wrapped ? null : nextCursor,
        cursorReportId: wrapped ? null : nextCursorReport,
        cursorEquipmentKey: wrapped ? null : nextEquipmentCursor,
        ...(sweepStamp !== null
            ? { librarySyncedAt: new Date(sweepStamp) } : {}),
        // lastRunAt marks when the sweep STARTED: a report published
        // mid-sweep behind the cursor stays newer than it and makes
        // the probe due again instead of being missed forever.
        ...(freshSweep ? { lastRunAt: new Date(nowMs) } : {}),
        ...(digest.hadPending && digest.drained
            ? { lastDigestAt: new Date(nowMs) } : {}),
        updatedAt: new Date(nowMs),
    }).where(eq(recallMonitorState.id, 'default'));

    if (recallAlerts > 0 || possibleAlerts > 0) {
        logger.info('recall monitor chunk', {
            inspectionsScanned, equipmentChecked,
            recallAlerts, possibleAlerts, digestsSent,
        });
    }
    return {
        inspectionsScanned,
        equipmentChecked,
        recallAlerts,
        possibleAlerts,
        digestsSent,
        wrapped,
        more: !wrapped,
    };
}

/**
 * Cron probe: a sweep in progress, a digest due, or a library sync that
 * landed after the last sweep started (with published equipment to
 * scan). State reads only — no scan work on an idle tick.
 */
export async function recallMonitorDue(db: AppDrizzle, nowMs: number): Promise<boolean> {
    const state = await ensureMonitorState(db, nowMs);
    if (state?.cursorInspectionId) return true;
    const pending = await db.select({ id: recallMonitorAlerts.id })
        .from(recallMonitorAlerts).where(and(
            eq(recallMonitorAlerts.level, 'possible'),
            isNull(recallMonitorAlerts.notifiedAt),
        )).limit(1);
    if (pending.length > 0
        && (!state?.lastDigestAt
            || nowMs - state.lastDigestAt.getTime() >= MONITOR_DIGEST_INTERVAL_MS)) {
        return true;
    }
    // A report published since the last sweep is monitored against
    // the current library without waiting for the next sync.
    if (state?.lastRunAt) {
        const newlyPublished = await db.select({ id: reports.id })
            .from(reports)
            .where(gt(reports.publishedAt, state.lastRunAt))
            .limit(1);
        if (newlyPublished.length > 0) return true;
    }
    const stamp = await librarySyncStamp(db);
    const libraryMoved = state?.librarySyncedAt == null
        || (stamp !== null && stamp > state.librarySyncedAt.getTime());
    if (!libraryMoved) return false;
    const publishedReport = await db.select({ id: reports.id }).from(reports)
        .innerJoin(inspections, and(
            eq(inspections.id, reports.inspectionId),
            eq(inspections.tenantId, reports.tenantId),
        )).where(and(
            or(eq(reports.status, 'published'),
                isNotNull(reports.publishedAt)),
            isNull(inspections.deletedAt),
        )).limit(1);
    if (publishedReport.length > 0) return true;
    const legacy = await db.select({ id: inspections.id }).from(inspections)
        .where(and(
            eq(inspections.reportStatus, 'published'),
            isNull(inspections.deletedAt),
        )).limit(1);
    return legacy.length > 0;
}
