/**
 * InspectionDocPersistence — snapshot version history, D1 hydration and
 * template restructure for the inspection collab document, split out of
 * `inspection-doc.ts`. Extends InspectionDocCore; InspectionDocDO extends
 * this. Everything here runs against the core's protected doc / storage /
 * persist seam.
 */
import * as Y from 'yjs';
import { drizzle } from 'drizzle-orm/d1';
import { eq, and } from 'drizzle-orm';
import type { DrizzleD1Database } from 'drizzle-orm/d1';
import { projectResults, seedResultsDoc, loadResultsProjection, removeFindingKeys } from '@core/field-ui/shared/results-doc';
import { findingKeysFromTemplateSnapshot } from '@core/field-ui/shared/finding-key';
import { inspectionResults, inspections } from '../lib/db/schema';
import { logger } from '../lib/logger';
import { isNonEmptyProjection, logDivergence, projectionsEqual } from './results-divergence';
import { asSnapshotArray, type ResultsSnapshot, type ResultsSnapshotMeta, type SnapshotReason } from './inspection-doc-snapshots';
import { newGeneration, storedGeneration, GEN_KEY } from './inspection-doc-generation';
import { InspectionDocCore, DERIVED_KEY, D1_ORIGIN, HYDRATE_ORIGIN, IDENTITY_KEY, SNAPSHOTS_KEY, SNAPSHOT_CAP, STORAGE_KEY, type PersistedIdentity } from './inspection-doc-core';

export class InspectionDocPersistence extends InspectionDocCore {
    // ── Snapshot version history (#181 Phase 4) ───────────────────────────────

    /**
     * Capture a projection snapshot of the CURRENT doc and append it to the
     * persisted snapshot array (capped to the last SNAPSHOT_CAP, oldest dropped).
     *
     * `seq` is derived from the stored max + 1 on every call, so it survives
     * hibernation (never held only in memory). `Date.now()` is allowed in the DO
     * runtime (this is not a Workflow script). The in-flight guard prevents two
     * concurrent triggers from racing the read-modify-write of the array.
     */
    protected async captureSnapshot(
        byUserId: string | null,
        reason: SnapshotReason = 'manual',
    ): Promise<ResultsSnapshot> {
        // The DO runs single-threaded; this guard serializes the read-modify-write
        // of the snapshot array across INTERLEAVED awaits (an auto-capture firing
        // while an on-demand capture is parked on storage I/O), not OS threads.
        while (this.capturing) {
            await new Promise<void>((resolve) => setTimeout(resolve, 5));
        }
        this.capturing = true;
        try {
            const stored = await this.ctx.storage.get(SNAPSHOTS_KEY);
            const snapshots = asSnapshotArray(stored);

            const maxSeq = snapshots.reduce((m, s) => (s.seq > m ? s.seq : m), -1);
            const snap: ResultsSnapshot = {
                seq:        maxSeq + 1,
                atMs:       Date.now(),
                byUserId,
                reason,
                projection: projectResults(this.doc),
            };

            snapshots.push(snap);
            // Cap to the last SNAPSHOT_CAP entries (drop oldest).
            const capped = snapshots.slice(-SNAPSHOT_CAP);
            await this.ctx.storage.put(SNAPSHOTS_KEY, capped);
            return snap;
        } finally {
            this.capturing = false;
        }
    }

    /**
     * PR-H connect-time capture (#181): take a 'connect' snapshot of the CURRENT
     * doc state, UNLESS it would be a no-op — i.e. the current projection deep-
     * equals the most recent stored snapshot's projection. The dedup avoids a
     * snapshot on every plain online reconnect when nothing has changed since the
     * last snapshot, while still capturing the pre-merge boundary whenever a
     * reconnecting client is about to merge buffered offline edits on top of a
     * state that has moved since the last snapshot.
     *
     * FAIL-OPEN: any failure here is logged and swallowed — a snapshot problem
     * must never break the collab connect (the caller proceeds to accept the WS).
     */
    protected async captureSnapshotOnConnect(byUserId: string | null): Promise<void> {
        try {
            const stored = await this.ctx.storage.get(SNAPSHOTS_KEY);
            const snapshots = asSnapshotArray(stored);

            // Dedup against the most-recently-stored snapshot (snapshots are
            // appended in seq order, so the last element is the newest).
            const latest = snapshots[snapshots.length - 1];
            const current = projectResults(this.doc);
            if (latest && projectionsEqual(latest.projection, current)) {
                return; // no change since the last snapshot — skip the no-op
            }

            await this.captureSnapshot(byUserId, 'connect');
        } catch (err) {
            logger.error(
                'collab: connect-time snapshot failed (fail-open)',
                { tenantId: this.tenantId, inspectionId: this.inspectionId },
                err instanceof Error ? err : undefined,
            );
        }
    }

    /**
     * List snapshot metadata (no `projection` payload), newest-first.
     */
    protected async listSnapshots(): Promise<ResultsSnapshotMeta[]> {
        const stored = await this.ctx.storage.get(SNAPSHOTS_KEY);
        const snapshots = asSnapshotArray(stored);
        return snapshots
            .map(({ seq, atMs, byUserId, reason }): ResultsSnapshotMeta =>
                // Spread `reason` only when present so the result conforms to
                // `exactOptionalPropertyTypes` (no explicit `undefined` on the
                // optional key) — legacy snapshots have no `reason`.
                reason === undefined
                    ? { seq, atMs, byUserId }
                    : { seq, atMs, byUserId, reason },
            )
            .sort((a, b) => b.seq - a.seq);
    }

    /**
     * Fetch ONE snapshot's full record (including the heavy `projection`) by seq,
     * or `null` when no snapshot with that seq is retained. The H2 compare/recover
     * UI uses this to diff two snapshots' projections.
     */
    protected async getSnapshot(seq: number): Promise<ResultsSnapshot | null> {
        const stored = await this.ctx.storage.get(SNAPSHOTS_KEY);
        const snapshots = asSnapshotArray(stored);
        return snapshots.find((s) => s.seq === seq) ?? null;
    }

    /**
     * Doc-replacement restore (Condition B): rebuild a FRESH Y.Doc from the
     * snapshot's projection — NOT `Y.applyUpdate` of an old binary state.
     *
     * Steps:
     *   1. Load the array; find the snapshot with `seq` (absent → { ok: false }).
     *   2. Capture a snapshot of the CURRENT state first so the restore is itself
     *      reversible.
     *   3. Build a fresh Y.Doc and load the target projection into it.
     *   4. Detach the listener from the old doc, swap `this.doc`, re-attach the
     *      IDENTICAL bound handler (so `.off`/`.on` line up).
     *   5. Broadcast a MSG_RESTORE control frame to every connected socket so
     *      each client drops its local state and resyncs from scratch (a plain
     *      additive update broadcast cannot revert deletions on a live client).
     *   6. Persist the restored projection to D1.
     */
    protected async restoreSnapshot(
        seq: number,
        byUserId: string | null,
    ): Promise<{ ok: boolean }> {
        const stored = await this.ctx.storage.get(SNAPSHOTS_KEY);
        const snapshots = asSnapshotArray(stored);
        const target = snapshots.find((s) => s.seq === seq);
        if (!target) return { ok: false };

        // (2) Capture current state first — makes the restore reversible.
        await this.captureSnapshot(byUserId, 'manual');

        // (3) Build a fresh doc from the target projection (doc-replacement).
        const fresh = new Y.Doc();
        loadResultsProjection(fresh, target.projection);

        // (4) Swap the doc, re-wiring the SAME bound update handler.
        this.doc.off('update', this.onDocUpdate);
        this.doc = fresh;
        this.doc.on('update', this.onDocUpdate);
        // Re-baseline the auto-snapshot cadence to the restored state so the next
        // periodic capture is measured from here (not the pre-restore counter).
        this.updatesSinceSnapshot = 0;
        this.gen = newGeneration();
        await this.ctx.storage.put({ [STORAGE_KEY]: Y.encodeStateAsUpdate(this.doc), [GEN_KEY]: this.gen }); // one write: the id names these bytes

        // (5) MSG_RESTORE: every client drops its local state and re-pulls (a plain update cannot revert deletions).
        this.broadcastRestore();

        // (6) Persist the restored projection to D1 + DO storage.
        await this.persist();

        return { ok: true };
    }

    // ── D8: Template restructure ──────────────────────────────────────────────

    /**
     * Re-read the (already-updated) `templateSnapshot` from D1, diff the current
     * results keys, seed new findingKeys and remove deleted ones, then persist
     * + broadcastRestore() so every connected client drops its local state and
     * resyncs from scratch.
     *
     * Called by the authorized `POST /:id/collab/restructure` route after the
     * templateSnapshot PATCH has already landed in D1. The DO is the sole writer
     * of `inspection_results.data`; this is the convergence seam.
     *
     * Tenant scoping: the D1 read includes eq(inspections.tenantId, …) — keeps
     * the gate -- tenant-scope baseline green.
     */
    async restructure(): Promise<void> {
        const { tenantId, inspectionId } = this;
        if (!tenantId || !inspectionId) return; // identity unknown — nothing to do

        const db: DrizzleD1Database = drizzle(this.env.DB);

        const inspectionRow = await db
            .select({ templateSnapshot: inspections.templateSnapshot })
            .from(inspections)
            .where(
                and(
                    eq(inspections.tenantId, tenantId),
                    eq(inspections.id,       inspectionId),
                ),
            )
            .get();

        const newKeys = findingKeysFromTemplateSnapshot(
            inspectionRow?.templateSnapshot ?? null,
        );
        const newSet = new Set(newKeys);

        const results = this.doc.getMap<unknown>('results');
        const current = [...results.keys()];

        const toAdd    = newKeys
            .filter((k) => !results.has(k))
            .map((findingKey) => ({ findingKey }));
        const toRemove = current.filter((k) => !newSet.has(k));

        seedResultsDoc(this.doc, toAdd);
        removeFindingKeys(this.doc, toRemove);

        await this.persist();
        this.broadcastRestore();
    }

    /**
     * I1: Load the persisted Y.Doc binary AND the stored tenant/inspection
     * identity from DO storage. Called inside blockConcurrencyWhile() so a
     * hibernation-reconstructed DO is always fully initialised before any
     * webSocketMessage fires or alarm() runs.
     */
    protected async hydrate(): Promise<void> {
        const [stored, identity, derived, gen] = await Promise.all([
            this.ctx.storage.get<Uint8Array>(STORAGE_KEY),
            this.ctx.storage.get<PersistedIdentity>(IDENTITY_KEY),
            this.ctx.storage.get<boolean>(DERIVED_KEY),
            this.ctx.storage.get<string>(GEN_KEY),
        ]);
        this.derivedFromD1 = derived === true;
        // A history starts here when none is stored: a new document, one from before ids, or one lost before its first save
        // (an id without a document names nothing: it is rebuilt from the database, a new history).
        this.gen = (stored instanceof Uint8Array && stored.length > 0 ? storedGeneration(gen) : null) ?? newGeneration();
        if (this.gen !== gen) await this.ctx.storage.put(GEN_KEY, this.gen);

        if (stored instanceof Uint8Array && stored.length > 0) {
            // HYDRATE_ORIGIN, not a bare apply — see the symbol.
            Y.applyUpdate(this.doc, stored, HYDRATE_ORIGIN);
            // NO-WIPE guard: prior collab state existed. The D1 blob must never be
            // imported on top of it (see hadStoredState + doHydrateFromD1).
            this.hadStoredState = true;
        }

        // Restore identity so persist() / alarm() can write D1 without waiting
        // for the next WS connection to deliver the identity headers again.
        if (identity) {
            this.tenantId          = identity.tenantId;
            this.inspectionId      = identity.inspectionId;
            this.reportId          = identity.reportId ?? null;
            this.identityPersisted = true; // already in storage — WS repairs legacy identities
        }
    }

    /**
     * One-time D1 hydration, memoized: the first caller starts the load; all
     * later/concurrent callers await the same promise. Guarantees exactly one
     * D1 read per DO lifetime regardless of how many clients connect.
     */
    protected hydrateFromD1Once(): Promise<void> {
        this.d1HydrationPromise ??= this.doHydrateFromD1();
        return this.d1HydrationPromise;
    }

    /**
     * Seed the full template structure (Condition A) and — only when there is no
     * prior collab state — import the existing D1 `inspection_results.data` blob
     * so collaborative editing starts from current truth.
     *
     * Requires identity (tenantId + inspectionId) to be set — only called from
     * fetch() after identity is established.
     *
     * Tenant scoping: both D1 reads include `eq(table.tenantId, this.tenantId)`
     * (the tenant-scoping invariant for every read in this DO).
     */
    protected async doHydrateFromD1(): Promise<void> {
        const { tenantId, inspectionId } = this;
        if (!tenantId || !inspectionId) return; // identity unknown — nothing to load

        const db: DrizzleD1Database = drizzle(this.env.DB);

        // ── Load the template snapshot + the existing results blob (tenant-scoped).
        const [inspectionRow, resultsRow] = await Promise.all([
            db
                .select({ templateSnapshot: inspections.templateSnapshot })
                .from(inspections)
                .where(
                    and(
                        eq(inspections.tenantId, tenantId),
                        eq(inspections.id,       inspectionId),
                    ),
                )
                .get(),
            db
                .select({ data: inspectionResults.data })
                .from(inspectionResults)
                .where(
                    and(
                        eq(inspectionResults.tenantId,     tenantId),
                        eq(inspectionResults.inspectionId, inspectionId),
                    ),
                )
                .get(),
        ]);

        // ── Condition A: ALWAYS seed every template item's findingKey structure
        // (idempotent — seedResultsDoc skips keys that already exist), so two
        // clients can never lazily create the same item Y.Map and race.
        const findingKeys = findingKeysFromTemplateSnapshot(
            inspectionRow?.templateSnapshot ?? null,
        );
        // D1_ORIGIN: everything below is derived from the database, so it must not read as a client edit (see DERIVED_KEY).
        this.doc.transact(() => {
            if (findingKeys.length > 0) {
                seedResultsDoc(
                    this.doc,
                    findingKeys.map((key) => ({ findingKey: key })),
                );
            }
            // ── NO-WIPE import: only when there is NO prior collab state. When prior
            // collab state existed (hadStoredState), the doc is authoritative and
            // ahead of D1 — importing the stale blob would clobber unflushed edits.
            const blob = resultsRow?.data;
            if (!this.hadStoredState && isNonEmptyProjection(blob)) loadResultsProjection(this.doc, blob);
        }, D1_ORIGIN);
        if (!this.hadStoredState) {
            this.derivedFromD1 = true;
            await this.ctx.storage.put(DERIVED_KEY, true);
        } else {
            // The blob is deliberately not imported here; say so when it disagrees with the document.
            await logDivergence(this.env.DB, { tenantId, inspectionId, reportId: this.reportId }, resultsRow?.data, this.doc);
        }
    }

}
