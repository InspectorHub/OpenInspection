/**
 * Push delivery: turning a staff notification row into device pushes, once.
 *
 * THE ROW IS THE UNIT. Every path that tells a staff member something — a
 * client message, an office-alert automation, a manual send — already
 * writes one `notifications` row for them, with the recipient's in-app
 * preference already applied (a muted notice is never written). Push is a
 * second delivery of that same row, so it inherits the audience and the
 * wording instead of restating them. The one preference read here is the
 * `push` channel itself: silencing push keeps the inbox notice and stops
 * the buzz, including for required office alerts (whose inbox row is
 * never optional). Contact-addressed rows (clients and agents) never
 * push: they have no registered devices, and the app is a staff surface.
 *
 * ONCE, BY CLAIM. `pushed_at` is stamped before sending, conditionally on
 * still being NULL, so the immediate send (a client message pushes as it
 * lands) and the five-minute sweep can never both deliver one row. A
 * provider failure a retry can fix clears the stamp again; everything else
 * — sent, already read, no device, platform unconfigured, aged out —
 * leaves it settled.
 *
 * WHEN. A notice whose automation rows are still in their delay is not
 * due: `send_at` is the only thing between a delayed rule and the
 * recipient, and push must not jump it. A notice that became due more
 * than the push window ago is settled without sending — a push about
 * yesterday is noise, and the inbox still holds the notice itself. That
 * window is also what makes enabling push safe on a live deployment: the
 * backlog of unsettled rows ages out silently instead of blasting every
 * phone at once.
 */
import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lt, notExists, sql } from 'drizzle-orm';
import { automationLogs, automations, notifications, pushDevices, users } from '../../lib/db/schema';
import { logger } from '../../lib/logger';
import { sendPush, type PushFetch } from './api-base';
import { anyPushConfigured, pushConfiguredFor, type PushConfig } from './config';
import { pushContent } from './payload';
import { isPreferenceMuted } from '../../lib/notifications/preference-port';
import { automationClassId } from '../../lib/notifications/automation-classes';
import { deletePushDevicesForUser } from './devices';

// Accepts the D1 drizzle instance or the better-sqlite3 test db — same builder surface.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any;

/** How long after a notice becomes due a push about it is still worth sending. */
const PUSH_WINDOW_MS = 2 * 60 * 60 * 1000;
/** How far back the sweep looks. Delayed rules can make a notice due days after it was written. */
const PUSH_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
/** A device not re-registered in this long is presumed gone; the app re-registers on every sign-in. */
const DEVICE_STALE_MS = 180 * 24 * 60 * 60 * 1000;

export interface PushDeliverDeps {
    config: PushConfig;
    fetchImpl?: PushFetch;
    now?: () => Date;
}

type NotificationRow = typeof notifications.$inferSelect;

const toMs = (value: Date | number): number =>
    value instanceof Date ? value.getTime() : Number(value);

/**
 * Deliver one notification now, if it is still owed a push. Returns true
 * when this call settled the row. Never throws: push is a courtesy copy of
 * a notice that already exists, and its failure must not fail the act that
 * produced the notice.
 */
export async function deliverPushForNotification(
    db: AnyDb,
    deps: PushDeliverDeps,
    tenantId: string,
    notificationId: string,
): Promise<boolean> {
    try {
        const row = await db.select().from(notifications)
            .where(and(eq(notifications.tenantId, tenantId), eq(notifications.id, notificationId)))
            .get() as NotificationRow | undefined;
        if (!row || row.userId === null || row.pushedAt !== null) return false;
        return await settleOrSend(db, deps, row);
    } catch (err) {
        logger.error('push: delivery failed', { notificationId },
            err instanceof Error ? err : new Error(String(err)));
        return false;
    }
}

/** Is there unsettled, due work? The cron probe — one LIMIT-1 read. */
export async function hasDuePush(db: AnyDb, config: PushConfig, now: Date): Promise<boolean> {
    if (!anyPushConfigured(config)) return false;
    const row = await db.select({ id: notifications.id }).from(notifications)
        .where(dueCondition(db, now))
        .limit(1).get();
    return row !== undefined;
}

function dueCondition(db: AnyDb, now: Date) {
    return and(
        isNull(notifications.pushedAt),
        isNotNull(notifications.userId),
        gte(notifications.createdAt, new Date(now.getTime() - PUSH_LOOKBACK_MS)),
        // Not yet dispatched: an automation row for this notice is still in
        // its delay. A notice with no automation rows (a client message) is
        // due at once.
        notExists(db.select({ id: automationLogs.id }).from(automationLogs).where(and(
            eq(automationLogs.noticeId, notifications.id),
            gt(automationLogs.sendAt, now),
        ))),
    );
}

/**
 * One bounded sweep: settle or send up to `batch` due notices, oldest
 * first, and drop devices not seen in a long while. Returns how many
 * notices this pass settled. Rows left unsettled (a retryable provider
 * failure, or a notice not yet due) are found again by the next tick.
 */
export async function sweepDuePush(
    db: AnyDb,
    deps: PushDeliverDeps,
    batch: number,
): Promise<number> {
    const now = deps.now?.() ?? new Date();
    // Stale-device cleanup runs FIRST and unconditionally: registrations
    // must not accumulate forever on a deployment that never configured
    // push (or has no due notices), and the cron probe reports stale
    // devices as work for exactly this reason.
    await deleteStaleDevices(db, now);
    if (!anyPushConfigured(deps.config)) return 0;
    const rows = await db.select().from(notifications)
        .where(dueCondition(db, now))
        .orderBy(asc(notifications.createdAt))
        .limit(batch) as NotificationRow[];
    let settled = 0;
    for (const row of rows) {
        try {
            if (await settleOrSend(db, deps, row)) settled += 1;
        } catch (err) {
            logger.error('push: sweep delivery failed', { notificationId: row.id },
                err instanceof Error ? err : new Error(String(err)));
        }
    }
    return settled;
}

/** Is there a device past the stale horizon? The cron probe's second half. */
export async function hasStalePushDevices(db: AnyDb, now: Date): Promise<boolean> {
    const row = await db.select({ id: pushDevices.id }).from(pushDevices)
        .where(lt(pushDevices.updatedAt, new Date(now.getTime() - DEVICE_STALE_MS)))
        .limit(1).get();
    return row !== undefined;
}

async function deleteStaleDevices(db: AnyDb, now: Date): Promise<void> {
    // Oldest first, bounded: a backlog drains over successive ticks in a
    // stable order instead of one unbounded delete.
    const stale = await db.select({ id: pushDevices.id }).from(pushDevices)
        .where(lt(pushDevices.updatedAt, new Date(now.getTime() - DEVICE_STALE_MS)))
        .orderBy(asc(pushDevices.updatedAt))
        .limit(100) as Array<{ id: string }>;
    if (stale.length === 0) return;
    await db.delete(pushDevices)
        .where(inArray(pushDevices.id, stale.map((row) => row.id)));
    logger.info('push: removed stale devices', { count: stale.length });
}

/**
 * Claim one row and either settle it or send it. The claim is the
 * conditional stamp; losing it means another sender owns the row.
 */
async function settleOrSend(db: AnyDb, deps: PushDeliverDeps, row: NotificationRow): Promise<boolean> {
    const now = deps.now?.() ?? new Date();
    const claimed = await db.update(notifications)
        .set({ pushedAt: now })
        .where(and(eq(notifications.tenantId, row.tenantId), eq(notifications.id, row.id), isNull(notifications.pushedAt)))
        .returning({ id: notifications.id }) as Array<{ id: string }>;
    if (claimed.length === 0) return false;

    const settle = (): boolean => true;
    const retryLater = async (): Promise<boolean> => {
        await db.update(notifications)
            .set({ pushedAt: null })
            .where(and(eq(notifications.tenantId, row.tenantId), eq(notifications.id, row.id), eq(notifications.pushedAt, now)));
        return false;
    };

    // Already read or archived: the person has seen it; a push now is a
    // second telling. Contact rows never reach here (userId is checked by
    // the callers), but the guard keeps this function honest alone.
    if (row.userId === null || row.readAt !== null || row.archivedAt !== null) return settle();

    // Aged out of the push window. Due time is when the notice became
    // visible: its creation, or its automation rows' send_at when a rule
    // delayed it — whichever is later.
    const logs = await db.select({ sendAt: automationLogs.sendAt }).from(automationLogs)
        .where(eq(automationLogs.noticeId, row.id)) as Array<{ sendAt: Date | number }>;
    const dueAtMs = Math.max(
        toMs(row.createdAt),
        ...logs.map((log) => toMs(log.sendAt)),
    );
    if (dueAtMs > now.getTime()) return retryLater(); // still in its delay; not a failure
    if (now.getTime() - dueAtMs > PUSH_WINDOW_MS) return settle();

    // Membership is re-checked at delivery, not just at registration: a
    // member removed after the notice was written (or whose devices a
    // removal path missed) must not receive it. Their devices go with
    // the check, so the stale registration cannot outlive the removal.
    const member = await db.select({ id: users.id }).from(users).where(and(
        eq(users.tenantId, row.tenantId),
        eq(users.id, row.userId),
        isNull(users.deletedAt),
    )).get();
    if (!member) {
        await deletePushDevicesForUser(db, { tenantId: row.tenantId, userId: row.userId });
        return settle();
    }

    // The push-channel preference: silenced means settle without sending,
    // the inbox row untouched. Fail-open on a lookup error, like the
    // in-app preference read — a failed query must not silence a notice.
    const classId = await pushClassId(db, row);
    if (classId) {
        let muted = false;
        try {
            muted = await isPreferenceMuted(
                db, row.tenantId, classId, 'push', [{ kind: 'user', id: row.userId }],
            );
        } catch { /* leave false */ }
        if (muted) return settle();
    }

    const devices = await db.select().from(pushDevices).where(and(
        eq(pushDevices.tenantId, row.tenantId),
        eq(pushDevices.userId, row.userId),
    )) as Array<typeof pushDevices.$inferSelect>;
    const reachable = devices.filter((device) => pushConfiguredFor(deps.config, device.platform));
    if (reachable.length === 0) return settle();

    const content = pushContent({
        id: row.id,
        type: row.type,
        title: row.title,
        body: row.body,
        entityType: row.entityType,
        entityId: row.entityId,
        inspectionId: row.inspectionId ?? (row.entityType === 'inspection' ? row.entityId : null),
    });

    // The badge is the recipient's unread inbox count, and the provider
    // TTL is what remains of the push window — both aligned with the
    // inbox rather than with how many pushes happened to land.
    const unread = await db.select({ c: sql<number>`count(*)` }).from(notifications)
        .where(and(
            eq(notifications.tenantId, row.tenantId),
            eq(notifications.userId, row.userId),
            isNull(notifications.readAt),
            isNull(notifications.archivedAt),
        )).get() as { c: number } | undefined;
    const options = {
        ttlSeconds: Math.max(0, Math.floor((dueAtMs + PUSH_WINDOW_MS - now.getTime()) / 1000)),
        badge: unread?.c ?? 0,
    };

    let needsRetry = false;
    for (const device of reachable) {
        const outcome = await sendPush(
            deps.config, device.platform, device.token, content, deps.fetchImpl, options,
        );
        if (outcome === 'dead-token') {
            await db.delete(pushDevices).where(and(eq(pushDevices.tenantId, device.tenantId), eq(pushDevices.id, device.id)));
        } else if (outcome === 'retry') {
            needsRetry = true;
        }
    }
    // One device's transient failure retries the row; devices that already
    // received it replace the copy under the same collapse id rather than
    // stacking a second one.
    return needsRetry ? retryLater() : settle();
}

/**
 * Which notification class a row is, for the push preference. A client
 * message names its class directly; an automation notice carries the rule
 * id in its metadata, and the rule's seed identity names the class (the
 * same mapping the send boundary uses). Anything else is unclassified and
 * cannot be muted — the fail-closed direction for a notice we cannot name.
 */
async function pushClassId(db: AnyDb, row: NotificationRow): Promise<string | undefined> {
    if (row.type === 'message.received') return 'message-received';
    const metadata = row.metadata as { automationId?: unknown; classId?: unknown } | null;
    if (typeof metadata?.classId === 'string') return metadata.classId;
    if (typeof metadata?.automationId !== 'string') return undefined;
    const rule = await db.select({ name: automations.name, trigger: automations.trigger })
        .from(automations)
        .where(and(eq(automations.tenantId, row.tenantId), eq(automations.id, metadata.automationId)))
        .get() as { name: string; trigger: string } | undefined;
    return automationClassId(rule);
}
