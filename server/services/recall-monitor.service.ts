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
 * One invocation scans a bounded number of published inspections AND a
 * bounded number of equipment items (id + equipment-key cursor in
 * recall_monitor_state, wrapping at the end) and matches each recorded
 * equipment item through the same `checkRecalls` the panel uses. The
 * item bound matters: inspections alone do not bound the work when one
 * report records dozens of units.
 *
 * The alert ledger dedupes, with two transitions a plain insert-ignore
 * would lose: a possible alert that later classifies definite upgrades
 * and notifies, and a definite alert whose notification did not land
 * (notified_at still null) retries on the next sweep. The stamp is
 * written only after the notification, never before it.
 *
 * Sweeps follow the library, not the clock: a fresh sweep stamps the
 * sync state it started from, and the probe is due again when either
 * source syncs after that stamp — so monitoring runs after a sync
 * completes whenever that is, instead of hoping a fixed hour is late
 * enough.
 */
import { and, asc, eq, gt, gte, isNull } from 'drizzle-orm';
import { inspections, reports } from '../lib/db/schema';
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

    // Digest overflow drains between sweeps: a pending set larger than
    // one page continues on the next tick instead of waiting a week,
    // and the weekly timestamp advances only once fully drained. A
    // page-sized pending set waits for the wrap digest below, after
    // the scan — digesting first would send a possible-match digest
    // for an alert this sweep promotes to definite.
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

    const published = await db.select({
        id: inspections.id,
        tenantId: inspections.tenantId,
        inspectorId: inspections.inspectorId,
    }).from(inspections).where(and(
        eq(inspections.reportStatus, 'published'),
        isNull(inspections.deletedAt),
        ...(cursor
            ? [equipmentCursor
                ? gte(inspections.id, cursor)
                : gt(inspections.id, cursor)]
            : []),
    )).orderBy(asc(inspections.id)).limit(limit);

    let equipmentChecked = 0;
    let recallAlerts = 0;
    let possibleAlerts = 0;
    let inspectionsScanned = 0;
    let nextCursor: string | null = null;
    let nextEquipmentCursor: string | null = null;
    let budgetExhausted = false;

    for (const inspection of published) {
        if (budgetExhausted) break;
        inspectionsScanned++;
        // The primary report's findings and structure: reading results
        // by inspection alone could land on an ancillary report's row.
        const [{ row }, templateSnapshot] = await Promise.all([
            resolveAddressedResultsRow(db, inspection.tenantId, inspection.id),
            resolveAddressedTemplateSnapshot(db, inspection.tenantId, inspection.id),
        ]);
        if (!row) {
            // No results row: still advance past this inspection, or a
            // page of them repeats forever at the same cursor.
            nextCursor = inspection.id;
            nextEquipmentCursor = null;
            continue;
        }
        // Sorted by the resume key: template order is not key order,
        // and the resume guard compares keys.
        const items = extractEquipmentItems(templateSnapshot, row.data)
            .sort((a, b) => equipmentItemKey(a).localeCompare(equipmentItemKey(b)));
        for (const item of items) {
            const key = equipmentItemKey(item);
            if (inspection.id === cursor && equipmentCursor
                && key <= equipmentCursor) {
                continue;
            }
            if (equipmentChecked >= itemLimit) {
                // Resume inside this inspection, after the last item
                // actually checked. '!' resumes at its first item (it
                // sorts before every equipment key): a null equipment
                // cursor would skip the inspection entirely.
                budgetExhausted = true;
                const checkedHere: boolean = nextCursor === inspection.id
                    && nextEquipmentCursor !== null;
                nextCursor = inspection.id;
                nextEquipmentCursor = checkedHere
                    ? nextEquipmentCursor
                    : inspection.id === cursor
                        ? (equipmentCursor ?? '!')
                        : '!';
                break;
            }
            equipmentChecked++;
            nextCursor = inspection.id;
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
                        .where(and(eq(recallMonitorAlerts.id, alert.id), eq(recallMonitorAlerts.tenantId, inspection.tenantId)));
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
            nextEquipmentCursor = null;
        }
    }

    const wrapped = !budgetExhausted && published.length < limit;
    const digest = wrapped
        ? await sendPossibleDigest(db, nowMs, state?.lastDigestAt ?? null)
        : { sent: 0, drained: true, hadPending: false };
    const digestsSent = digest.sent;
    await db.update(recallMonitorState).set({
        cursorInspectionId: wrapped ? null : nextCursor,
        cursorEquipmentKey: wrapped ? null : nextEquipmentCursor,
        ...(sweepStamp !== null
            ? { librarySyncedAt: new Date(sweepStamp) } : {}),
        lastRunAt: new Date(nowMs),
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
    const published = await db.select({ id: inspections.id }).from(inspections)
        .where(and(
            eq(inspections.reportStatus, 'published'),
            isNull(inspections.deletedAt),
        )).limit(1);
    return published.length > 0;
}
