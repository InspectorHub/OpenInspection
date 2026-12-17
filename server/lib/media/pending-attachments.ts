import { and, eq } from 'drizzle-orm';
import { inspectionMessages } from '../db/schema';
import { logger } from '../logger';

/**
 * Delete abandoned message attachments.
 *
 * Two kinds land here. Uploads for an unsent message under
 * `{tenant}/messages/_pending/…`: anything still there a day later belongs
 * to a message nobody sent. And contact-thread uploads under
 * `{tenant}/messages/contact-{contactId}/…` that no message references —
 * uploaded, then the send never happened (or the message was later erased
 * with its inspection). Per-inspection uploads are the orphan sweep's job,
 * which can list one inspection's folder; a contact thread has no such
 * owner to sweep by, so it is reaped here, where the walk already happens.
 * A referenced thread attachment is never touched, however old.
 *
 * Note what CANNOT be done here: R2 `list()` filters by key PREFIX, and
 * both segments sit mid-key after the tenant id, so there is no prefix that
 * selects these objects. The sweep has to walk the listing and test each key —
 * which is why it is bounded by PAGES per invocation and carries R2's own
 * cursor across invocations instead. Walking the whole bucket every five
 * minutes, which is what it used to do, is a cost that grows with the bucket
 * and is paid whether or not a single abandoned upload exists.
 */
export interface PendingCleanupOptions {
    /** R2 list pages to walk in this invocation. Each page is up to 1000 keys. */
    pages: number;
    /** R2 cursor to resume from, or null to start at the beginning of the bucket. */
    cursor: string | null;
    /**
     * The database, for deciding whether a contact-thread object is still
     * referenced by a message. Without it, thread objects are left alone —
     * deleting on a guess is how a sent attachment disappears.
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    db?: any;
}

export interface PendingCleanupResult {
    deleted: number;
    /** R2 cursor to resume from, or null when the whole bucket has been walked. */
    nextCursor: string | null;
}

const PENDING_SEGMENT = '/messages/_pending/';
/** `{tenant}/messages/contact-{contactId}/{attachmentId}.{ext}` */
const THREAD_KEY = /^([^/]+)\/messages\/contact-([^/]+)\/[^/]+$/;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 1000;

export async function cleanupPendingAttachments(
    photos: R2Bucket,
    nowMs: number,
    opts: PendingCleanupOptions,
): Promise<PendingCleanupResult> {
    const cutoff = nowMs - MAX_AGE_MS;
    let cursor: string | undefined = opts.cursor ?? undefined;
    let deleted = 0;
    // Referenced keys per (tenant, contact), read once per thread per walk:
    // a thread's sent attachments are checked on every pass, and the answer
    // only changes when a message is sent or erased.
    const referenced = new Map<string, Set<string>>();
    const isReferenced = async (tenantId: string, contactId: string, key: string): Promise<boolean> => {
        const cacheKey = `${tenantId}\0${contactId}`;
        let keys = referenced.get(cacheKey);
        if (!keys) {
            keys = new Set<string>();
            const rows = await opts.db.select({ attachments: inspectionMessages.attachments })
                .from(inspectionMessages)
                .where(and(
                    eq(inspectionMessages.tenantId, tenantId),
                    eq(inspectionMessages.contactId, contactId),
                )) as Array<{ attachments: Array<{ key: string }> | null }>;
            for (const row of rows) {
                for (const att of row.attachments ?? []) keys.add(att.key);
            }
            referenced.set(cacheKey, keys);
        }
        return keys.has(key);
    };

    for (let page = 0; page < opts.pages; page++) {
        const list: R2Objects = await photos.list({ limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) });
        for (const obj of list.objects) {
            if (obj.uploaded.getTime() >= cutoff) continue;
            if (obj.key.includes(PENDING_SEGMENT)) {
                await photos.delete(obj.key);
                deleted++;
                continue;
            }
            if (!opts.db) continue;
            const thread = THREAD_KEY.exec(obj.key);
            if (!thread) continue;
            const [, tenantId, contactId] = thread as unknown as [string, string, string];
            if (!(await isReferenced(tenantId, contactId, obj.key))) {
                await photos.delete(obj.key);
                deleted++;
            }
        }
        cursor = list.truncated ? list.cursor : undefined;
        if (!cursor) break;
    }
    if (deleted > 0) logger.info('[cron] cleaned up abandoned message attachments', { deleted });
    return { deleted, nextCursor: cursor ?? null };
}
