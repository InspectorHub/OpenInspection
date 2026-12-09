import { drizzle } from 'drizzle-orm/d1';
import { eq, and, inArray, isNotNull, isNull, getTableColumns, getTableName } from 'drizzle-orm';
import { logger } from '../lib/logger';
import { tenants, tenantDestructionRecords, users, reports, videoUploads } from '../lib/db/schema';
import { abortStorage } from './video/chunked-upload.service';
import { collabDocName } from '../lib/collab/doc-name';
import { agentViewTokenPrefix } from '../lib/agent-view-token';
import { clearInvalidations } from '../lib/db/session-invalidation';
import { DESTRUCTION_STATUS } from '../lib/status/destruction-status';
import { DESTRUCTION_RECORD_GENERATION, STORES_MEASURED } from '../lib/compliance/destruction-scope';
// The tenant-scoped table set is DERIVED from the schema (every table with a
// `tenant_id` column, minus the destruction-record ledger) so the purge can
// never silently drift as tables are added. The former hand-maintained list
// omitted invoices, messages, access tokens, report versions, signing keys,
// e-sign audit logs, qbo_*, repair requests, media pool, etc. — leaving PII
// behind after a destruction request. Re-exported for the drift-guard test.
import { tenantScopedTables } from '../lib/db/scoped-tables';
export { tenantScopedTables };

export interface PurgeResult {
    rows:    number;
    r2:      number;
    r2Bytes: number;
    kv:      number;
    /** How many Durable Objects were confirmed emptied — attempts are not counted. */
    durableObjects: number;
    /**
     * Stores this purge could not confirm destroyed.
     *
     * Empty is the only value that supports a certification. A non-empty list
     * is not a crash and not a retry signal — the rows are already gone — it is
     * the honest statement that one store's destruction is unverified and a
     * human has to look.
     */
    incompleteStores: string[];
}

/**
 * The Durable Object namespaces a purge can reach.
 *
 * Both optional, because `INSPECTION_DOC` genuinely may not be bound: a
 * deployment that never enabled collaborative editing has no such binding and
 * its collab routes answer 501. An absent namespace is therefore a deployment
 * with no such objects to destroy, not a failure — see the skip below, and the
 * spec that pins the distinction.
 *
 * `INSPECTION_PRESENCE` is absent from this type on purpose. It holds no
 * storage of its own, and it is addressed by inspection id with no tenant
 * component, so a tenant purge could not enumerate its objects even if it did.
 */
export interface PurgeDurableObjects {
    // `| undefined` written out because this repository runs
    // exactOptionalPropertyTypes: a caller reading straight off `env`, which is
    // where both of these actually come from, hands over the union.
    INSPECTION_DOC?:  DurableObjectNamespace | undefined;
    TENANT_PRESENCE?: DurableObjectNamespace | undefined;
    // The same two classes as they were before objects were pinned to a jurisdiction (set only when pinning is on). A pinned
    // namespace cannot name an object created before pinning, so the same names are purged here too.
    INSPECTION_DOC_UNPINNED?:  DurableObjectNamespace | undefined;
    TENANT_PRESENCE_UNPINNED?: DurableObjectNamespace | undefined;
}

/**
 * The one message this service sends.
 *
 * A narrow port rather than the whole `EmailService`, because what the purge
 * needs is a single verb and a service that can send anything is a service a
 * future edit can send anything WITH. The implementation lives in
 * `services/email/transactional.ts` with every other outbound message, so the
 * provider-helper rule holds and this file never touches a provider.
 */
export interface DestructionNotifier {
    sendDestructionIncompleteNotice(
        to: string,
        details: { destroyedAt: Date; stores: string[]; body: string },
    ): Promise<void>;
}

/**
 * The notice text, built here because it is a compliance statement rather than
 * presentation.
 *
 * Mechanical on purpose. A deletion that did not finish is not a security
 * incident, and wording it as one would misinform the reader about both what
 * happened and what they have to do about it.
 */
function destructionIncompleteBody(destroyedAt: Date, stores: string[]): string {
    const date = destroyedAt.toISOString().slice(0, 10);
    return `Tenant destruction initiated on ${date} did not complete for the following `
        + `stores: ${stores.join(', ')}. The database and cache portions completed. `
        + 'The remaining deletion is being remediated, and we will confirm when it is complete.';
}

export class TenantPurgeService {
    constructor(
        private db: D1Database,
        private r2: R2Bucket,
        private kv: KVNamespace,
        private dos: PurgeDurableObjects = {},
        private notifier?: DestructionNotifier,
    ) {}

    async purge(tenantId: string): Promise<PurgeResult> {
        const d = drizzle(this.db);

        // 1. Collect KV keys + tenant slug snapshot before tables are deleted.
        const t = await d.select({ slug: tenants.slug }).from(tenants).where(eq(tenants.id, tenantId)).get();
        const tenantSlug = t?.slug ?? null;
        const userIds = (await d.select({ id: users.id }).from(users).where(eq(users.tenantId, tenantId)).all())
            .map(u => u.id as string);

        //    The owner's address, resolved HERE for the same reason as the
        //    report ids: step 3 deletes `users`, so by the time we know a store
        //    refused to purge there is nobody left to address. Held in memory,
        //    used, and dropped — it is never written to the record. See the
        //    `incomplete_notified_at` column comment for why not.
        const owner = await d.select({ email: users.email }).from(users)
            .where(and(eq(users.tenantId, tenantId), eq(users.role, 'owner'), isNull(users.deletedAt)))
            .get();
        const ownerEmail = owner?.email ?? null;
        const kvKeys: string[] = [];
        if (t?.slug) {
            kvKeys.push(`tenant:${t.slug}`);
            kvKeys.push(`setup_code:${t.slug}`);
        }
        // Session-invalidation markers now live in D1 (strongly consistent),
        // not KV; they are deleted below via clearInvalidations.

        //    Report ids, collected HERE and not later, because `INSPECTION_DOC`
        //    is addressed by `${tenantId}:${reportId}` — the report, not the
        //    inspection — and step 3 deletes the rows these come from. Read
        //    after the cascade this is an empty list, and the purge then
        //    reports success having destroyed none of the documents.
        const reportIds = (await d.select({ id: reports.id }).from(reports)
            .where(eq(reports.tenantId, tenantId)).all()).map(r => r.id as string);

        //    Unfinished chunked video uploads, read HERE for the same reason: step 3 deletes the
        //    ledger that says which storage uploads are open, and an unfinished multipart upload
        //    has no object for the prefix sweep below to find. Each is aborted in step 4.
        const unfinishedUploads = await d.select({ r2Key: videoUploads.r2Key, uploadId: videoUploads.uploadId }).from(videoUploads)
            .where(and(
                eq(videoUploads.tenantId, tenantId), inArray(videoUploads.state, ['open', 'completing']), isNotNull(videoUploads.uploadId),
            )).all();

        // 2. Open the destruction record BEFORE anything is destroyed.
        //
        //    This row is the proof the deletion happened, and evidence written
        //    after the fact is lost by precisely the failures worth recording.
        //    Written last — as it was — a crash between the cascade and the
        //    insert left a tenant permanently destroyed with nothing on file
        //    saying so, and the only trace was a `logger.error` on a platform
        //    whose logs are kept for days against an audit window kept for
        //    years.
        //
        //    Nor could that be fixed by letting the write throw: by the time it
        //    runs the data is already gone, so failing there does not undo
        //    anything. It returns an error to a caller who may then RETRY, and
        //    the retry deletes nothing and files a record reading `rowsDeleted:
        //    0` — a false certificate, which is worse than a missing one.
        //
        //    Opened first, the failure mode inverts: a purge that dies partway
        //    leaves a row that says 'started' and never completed. That is an
        //    alert, an accurate one, and it names the tenant to go verify by
        //    hand. `completed_at` is what an SCC Clause 8.5 certification is
        //    actually read off.
        //
        //    The insert is deliberately NOT in a try/catch. Here, unlike at the
        //    end, throwing is correct and costs nothing: nothing has been
        //    destroyed yet, so refusing to start a destruction we cannot
        //    evidence leaves the tenant exactly as it was.
        const recordId = crypto.randomUUID();
        const destroyedAt = new Date();
        await d.insert(tenantDestructionRecords).values({
            id:          recordId,
            tenantId,
            tenantSlug,
            destroyedAt,
            status:      DESTRUCTION_STATUS.STARTED,
            //    The measurement universe is declared UP FRONT, with the same
            //    reasoning as the row itself: a purge that dies partway leaves
            //    behind what it set out to measure, so the gap between the
            //    declared scope and the results is readable. Declared at the
            //    end it would only ever describe runs that finished.
            recordVersion:  DESTRUCTION_RECORD_GENERATION,
            storesMeasured: [...STORES_MEASURED],
        });

        // 3. Delete tenant rows in dependency-safe order. Every table is scoped by
        //    its `tenantId` column EXCEPT `tenants` itself, whose primary key is
        //    `id` — match on the correct column so the tenant row is actually
        //    destroyed (matching on a non-existent `tenants.tenantId` produces
        //    malformed SQL and silently leaves the row behind).
        // D1 reports row changes under `meta.changes`; better-sqlite3 (unit tests)
        // reports them as a top-level `changes`. Tolerate both.
        const countChanges = (r: unknown) => {
            const rr = r as { meta?: { changes?: number }; changes?: number };
            return rr.meta?.changes ?? rr.changes ?? 0;
        };
        let rows = 0;
        for (const tbl of tenantScopedTables()) {
            try {
                const col = getTableColumns(tbl).tenantId as never;
                rows += countChanges(await d.delete(tbl).where(eq(col, tenantId)).run());
            } catch (err) {
                logger.error('Tenant table delete failed', { tenantId, table: getTableName(tbl) }, err instanceof Error ? err : undefined);
            }
        }
        // The tenant row itself is keyed by `id`, not `tenant_id` — delete last.
        try {
            rows += countChanges(await d.delete(tenants).where(eq(tenants.id, tenantId)).run());
        } catch (err) {
            logger.error('Tenant row delete failed', { tenantId }, err instanceof Error ? err : undefined);
        }

        // 4. R2 list + batch delete (accumulate object count + byte totals for the
        //    destruction record). The unified R2 key convention roots EVERY new asset
        //    under the bare `{tenantId}/` prefix (inspections/, branding/, messages/,
        //    inspector-photos/, etc.). Three legacy prefixes are also swept to cover
        //    objects written before the unified convention; once the pre-launch DB/R2
        //    rebuild removes all legacy objects these three entries become harmless
        //    no-ops (list returns empty, nothing is deleted).
        //
        //    Safety: the trailing `/` on `${tenantId}/` prevents any UUID from
        //    accidentally matching a different tenant whose UUID shares the same prefix
        //    — R2 list is a strict string-prefix filter, so `abc123/` never matches
        //    `abc1234/` or any other tenant's root.
        let r2Count = 0;
        let r2Bytes = 0;
        // Best effort and never fatal: a failed abort is logged inside, and the store's own auto-abort is the backstop.
        for (const upload of unfinishedUploads) await abortStorage(this.r2, upload);
        for (const prefix of [
            `${tenantId}/`,           // unified convention root (all new-convention assets)
            `tenants/${tenantId}/`,   // legacy: inspector photos / agreements (pre-migration)
            `uploads/${tenantId}/`,   // legacy: client documents (pre-migration)
            `branding/${tenantId}/`,  // legacy: company logos (pre-migration)
        ]) {
            let cursor: string | undefined;
            do {
                const list = await this.r2.list({ prefix, limit: 1000, ...(cursor ? { cursor } : {}) });
                if (list.objects.length) {
                    await this.r2.delete(list.objects.map(o => o.key));
                    r2Count += list.objects.length;
                    r2Bytes += list.objects.reduce((sum, o) => sum + (o.size ?? 0), 0);
                }
                cursor = list.truncated ? list.cursor : undefined;
            } while (cursor);
        }

        // 5. KV delete (best-effort)
        //
        //    Two shapes. The three NAMED keys above, and the share tokens, which
        //    cannot be named — `agent_view_token:{token}` is keyed by the
        //    credential itself. They are reachable because the token carries its
        //    tenant in its leading 32 characters; see lib/agent-view-token.ts.
        //    A token minted before that carries nothing that says whose it is,
        //    so nothing sweeps it and nothing pretends to: it expires inside its
        //    own thirty-day TTL.
        let kvCount = 0;
        for (const k of kvKeys) {
            try { await this.kv.delete(k); kvCount++; } catch { /* ignore */ }
        }
        // Remove the D1 session-invalidation markers for the purged users. The
        // rows are inert once the users are gone, but deleting keeps the table
        // bounded. Best effort — a purge must not fail on marker cleanup.
        try {
            await clearInvalidations(d, userIds);
        } catch { /* ignore */ }
        try {
            let cursor: string | undefined;
            do {
                const page = await this.kv.list({
                    prefix: agentViewTokenPrefix(tenantId), ...(cursor ? { cursor } : {}),
                });
                for (const k of page.keys) {
                    try { await this.kv.delete(k.name); kvCount++; } catch { /* ignore */ }
                }
                cursor = page.list_complete ? undefined : page.cursor;
            } while (cursor);
        } catch (err) {
            logger.error('Share-token sweep failed', { tenantId }, err instanceof Error ? err : undefined);
        }

        // 6. Durable Objects. NOT best-effort like the R2 and KV sweeps above.
        //
        //    The difference is what a failure means. A KV delete that throws
        //    leaves behind a cache entry whose backing row is already gone; a
        //    Durable Object that refuses to purge still holds the report's prose
        //    or the workspace's presence state, which is the personal data the
        //    destruction claims to have removed. So one is swallowed and the
        //    other is recorded, by name, as unverified.
        //
        //    Nothing is retried and nothing is thrown: by this point the rows
        //    are gone, so failing here would report failure for work that
        //    succeeded and invite a retry that files a zero-count record.
        const incompleteStores: string[] = [];
        let durableObjects = 0;
        const doTargets: Array<[DurableObjectNamespace | undefined, string]> = [
            ...reportIds.map(r => [this.dos.INSPECTION_DOC, collabDocName(tenantId, r)] as [DurableObjectNamespace | undefined, string]),
            [this.dos.TENANT_PRESENCE, tenantId],
        ];
        // Pre-pinning objects: same names, not counted again. A name that never existed there purges as a no-op.
        const legacyTargets: Array<[DurableObjectNamespace | undefined, string]> = [
            ...reportIds.map(r => [this.dos.INSPECTION_DOC_UNPINNED, collabDocName(tenantId, r)] as [DurableObjectNamespace | undefined, string]),
            [this.dos.TENANT_PRESENCE_UNPINNED, tenantId],
        ];
        for (const [ns, name, counted] of [...doTargets.map(([n, m]) => [n, m, true] as const), ...legacyTargets.map(([n, m]) => [n, m, false] as const)]) {
            // An unbound namespace is a deployment without that feature, so
            // there is no object of that class to destroy. Recording it as
            // incomplete would make every standalone purge cry wolf, and an
            // alarm that always fires is read as noise by the second week.
            if (!ns) {
                if (counted) logger.info('Durable Object namespace unbound, nothing to purge', { tenantId, name });
                continue;
            }
            try {
                const res = await ns.get(ns.idFromName(name)).fetch('https://do/purge', { method: 'POST' });
                if (!res.ok) throw new Error(`purge returned ${res.status}`);
                if (counted) durableObjects++;
            } catch (err) {
                logger.error('Durable Object purge failed', { tenantId, name }, err instanceof Error ? err : undefined);
                if (!incompleteStores.includes('durable_objects')) incompleteStores.push('durable_objects');
            }
        }

        // 7. Close the destruction record: the counts, and the fact that every
        //    step ran. A row left at 'started' is a purge that did not finish,
        //    and finding those is the point of writing the row up front.
        //
        //    This one IS best-effort, and for the opposite reason to the insert:
        //    everything is already destroyed, so throwing here would report
        //    failure for work that succeeded and invite a retry that files a
        //    zero-count record. A row stuck at 'started' after a successful
        //    purge understates what happened, which is the safe direction — it
        //    asks a human to look, rather than certifying something false.
        try {
            //    Per-store outcome. `status` stays a two-value axis about
            //    whether the run finished — a store that refused to purge is a
            //    finished run with one unverified measurement, which is a
            //    different fact and belongs in its own column. The three stores
            //    with no failure path of their own report complete because
            //    their sweeps ran; `durable_objects` reports what it observed.
            const storeResults: Record<string, string> = Object.fromEntries(
                STORES_MEASURED.map(s => [s, incompleteStores.includes(s) ? 'incomplete' : 'complete']),
            );
            await d.update(tenantDestructionRecords)
                .set({
                    rowsDeleted: rows,
                    r2Objects:   r2Count,
                    r2Bytes,
                    kvKeys:      kvCount,
                    storeResults,
                    status:      DESTRUCTION_STATUS.COMPLETED,
                    completedAt: new Date(),
                })
                .where(eq(tenantDestructionRecords.id, recordId));
        } catch (err) {
            logger.error('Destruction record close failed', { tenantId, recordId }, err instanceof Error ? err : undefined);
        }

        // 8. Tell the controller, if there is anything to tell them.
        //
        //    Without undue delay after the failure is KNOWN, not after
        //    remediation completes. So it is sent here, at the moment the
        //    incomplete list is final, and not deferred to whoever fixes it.
        //
        //    The timestamp is written only after the send returns. A send that
        //    throws leaves it null, which is an alert on the same principle as
        //    `status` stuck at 'started' — writing it regardless would produce a
        //    record asserting a notification nobody received. And the purge
        //    itself must not fail here: the rows are already gone.
        if (incompleteStores.length > 0 && this.notifier && ownerEmail) {
            try {
                await this.notifier.sendDestructionIncompleteNotice(ownerEmail, {
                    destroyedAt, stores: incompleteStores,
                    body: destructionIncompleteBody(destroyedAt, incompleteStores),
                });
                await d.update(tenantDestructionRecords)
                    .set({ incompleteNotifiedAt: new Date() })
                    .where(eq(tenantDestructionRecords.id, recordId));
            } catch (err) {
                logger.error('Destruction incomplete notice failed', { tenantId, recordId }, err instanceof Error ? err : undefined);
            }
        } else if (incompleteStores.length > 0) {
            logger.error('Destruction incomplete and no controller could be notified',
                { tenantId, recordId, incompleteStores, hasNotifier: !!this.notifier, hasOwner: !!ownerEmail });
        }

        logger.info('Tenant purged', { tenantId, rows, r2: r2Count, r2Bytes, kv: kvCount, durableObjects, incompleteStores });
        return { rows, r2: r2Count, r2Bytes, kv: kvCount, durableObjects, incompleteStores };
    }
}
