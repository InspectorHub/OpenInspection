/**
 * InspectionDocCore — the Durable Object's shared core, split out of
 * `inspection-doc.ts` (which was 1026 lines): the framing/storage constants,
 * the live Y.Doc and its fields, the constructor, the doc-update fan-out,
 * the persistence seam, identity, state transfer, and the persist timers /
 * broadcast helpers.
 *
 * `InspectionDocPersistence` (snapshots, D1 hydration, restructure) extends
 * this; `InspectionDocDO` extends that. `captureSnapshot` is abstract here
 * because the update fan-out's auto-snapshot cadence calls it, while the
 * implementation lives in the persistence layer.
 */
import { DurableObject } from 'cloudflare:workers';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import type { AppEnv } from '../types/hono';
import { projectResults } from '@core/field-ui/shared/results-doc';
import { logger } from '../lib/logger';
import { writeResultsProjection } from './inspection-doc-d1';
import { ACK_TAG, AckTracker, logPersistFailure } from './inspection-doc-ack';
import { GEN_KEY, generationFrame } from './inspection-doc-generation';
import { type ParsedStateImport, type TransferHost } from './inspection-doc-state-transfer';
import { type ResultsSnapshot, type SnapshotReason } from './inspection-doc-snapshots';

// ─── Constants ────────────────────────────────────────────────────────────────

/** Framing byte for y-protocols sync messages. */
export const MSG_SYNC = 0;

/**
 * Framing byte for the restore control frame, broadcast after a version restore (it carries the lineage id as a varstring).
 * Duplicated client-side in `packages/field-ui/src/collab/results-doc-connection.ts`; no shared package, keep the two in sync.
 */
const MSG_RESTORE = 2;

/** Framing byte for the ack frame; the native client holds the same literal (no shared package). */
const MSG_ACK = 3;

/** Debounce window before flushing the Y.Doc to DO storage (ms). */
const PERSIST_DEBOUNCE_MS = 1_000;

/** DO storage key for the serialised Y.Doc state vector. */
export const STORAGE_KEY = 'ydoc';

/** DO storage key for the persisted tenant/inspection identity. */
export const IDENTITY_KEY = 'identity';

/** DO storage key for the JSON array of projection snapshots (version history). */
export const SNAPSHOTS_KEY = 'snapshots';

/** Stored `true` while the document was built from the database and no client has changed it since (see the transfer module). */
export const DERIVED_KEY = 'derived-from-d1';

const STATE_KEYS = { ydoc: STORAGE_KEY, identity: IDENTITY_KEY, snapshots: SNAPSHOTS_KEY, derived: DERIVED_KEY, backup: 'replaced-derived-backup', gen: GEN_KEY } as const;

/** Origin of the changes made while building the document from the database: persisted like any other, but not a client edit. */
export const D1_ORIGIN: unique symbol = Symbol('collab-d1-origin');

/** Maximum snapshots retained; oldest are dropped when the cap is exceeded. */
export const SNAPSHOT_CAP = 25;

/** Auto-snapshot cadence: capture once every N real (non-restore) doc updates. */
const SNAPSHOT_EVERY = 20;

/**
 * Transaction origin sentinel used when restore rebuilds the doc.
 * `onDocUpdate` checks identity against this object to SKIP auto-snapshot
 * counting, so a restore (which itself loads a whole projection) never triggers
 * a snapshot storm.
 *
 * Since Task 12b the restore broadcast is a separate control frame
 * (broadcastRestore / MSG_RESTORE), so this sentinel is no longer passed to
 * broadcastDocUpdate. It is kept as defensive coverage: should any future
 * doc-internal emit fire during a doc swap, onDocUpdate still skips counting it.
 */
const RESTORE_ORIGIN: unique symbol = Symbol('collab-restore-origin');

/**
 * Origin for the DO-storage read-back in `hydrate()`. Reading state out of
 * storage is not a change to it, and this is what lets `onDocUpdate` tell the
 * two apart.
 *
 * Without it the read-back looked like an edit, and `hydrate()` runs in the
 * CONSTRUCTOR — so every reconstruction persisted state straight back to the
 * storage it came from (and to D1), armed a 1s alarm that WOKE THE DO into
 * hydrating again, and counted toward `SNAPSHOT_EVERY`. Measured over 24h on an
 * idle deployment: 7,015 alarms against 1,284 fetches, ten documents, all day.
 *
 * ⚠️ NOT for `doHydrateFromD1`: that runs once per DO lifetime and genuinely
 * introduces state DO storage lacks (the template seed; the results blob when
 * there was no prior collab state), which SHOULD persist. Only the storage
 * read-back is a no-op by construction.
 */
export const HYDRATE_ORIGIN: unique symbol = Symbol('collab-hydrate-origin');

/** Shape of the persisted identity stored across hibernation. */
export interface PersistedIdentity {
    tenantId:     string;
    inspectionId: string;
    /** Optional for identities written before report-grained documents shipped. */
    reportId?:    string | null;
}

export abstract class InspectionDocCore extends DurableObject<AppEnv> {
    /**
     * The live authoritative Y.Doc. NOT `readonly` — restore swaps in a fresh
     * doc (doc-replacement, Condition B). The update listener is the stable
     * bound method `onDocUpdate`, re-attached to the new doc after each swap.
     */
    protected doc: Y.Doc;
    protected persistTimer: ReturnType<typeof setTimeout> | null = null;
    /**
     * Count of real (non-restore) doc updates since the last auto-snapshot.
     * When it reaches SNAPSHOT_EVERY, a snapshot is captured and it resets to 0.
     */
    protected updatesSinceSnapshot = 0;
    protected readonly ack = new AckTracker(MSG_ACK);
    /**
     * In-flight guard so concurrent triggers (auto + on-demand + restore's
     * pre-capture) never double-write the snapshot array.
     */
    protected capturing = false;
    /**
     * Forwarded by the authorized route (Task 5); populated on first WS accept
     * and durably persisted to DO storage (I1) so hibernation reconstruction
     * can restore identity without waiting for a new WS connection.
     */
    protected tenantId:          string | null = null;
    protected inspectionId:      string | null = null;
    // Which DOCUMENT this Y.Doc is. The DO is addressed per report, and the D1
    // projection must be written per report too — an inspection now has one
    // results row PER report, so writing by inspection id would overwrite every
    // sibling document with this one. Fixing the DO address alone leaves that
    // second path open.
    protected reportId:          string | null = null;
    /** True once identity has been written to DO storage (avoids redundant puts). */
    protected identityPersisted: boolean       = false;
    /**
     * True when this DO already had a persisted Y.Doc binary in DO storage at
     * construction time (set in hydrate()). This is the NO-WIPE guard: when prior
     * collab state exists, the collaborative doc is authoritative and ahead of
     * D1, so the (potentially stale) D1 `inspection_results.data` blob MUST NOT be
     * imported on top of it — doing so would clobber unflushed collab edits. The
     * D1 blob is imported ONLY when this is false (no prior collab state).
     */
    protected hadStoredState: boolean = false;
    /** Mirrors the stored `derived-from-d1` marker: nothing but the database has shaped this document yet. */
    protected derivedFromD1: boolean = false;
    /** Lineage id of the history this document holds (see inspection-doc-generation.ts); minted in hydrate() when none is stored. */
    protected gen = '';
    protected readonly refusedSockets = new WeakSet<WebSocket>(); // upgrades answered with the generation frame only (inspection-doc-generation.ts)
    /** Memoizes the one-time D1 hydration so concurrent first connects await the same load (one D1 read per DO lifetime). Lazily created in hydrateFromD1Once. */
    protected d1HydrationPromise: Promise<void> | null = null;

    /**
     * Implemented by InspectionDocPersistence (snapshot version history):
     * capture a projection snapshot of the CURRENT doc. Declared here
     * because the doc-update handler's auto-snapshot cadence calls it.
     */
    protected abstract captureSnapshot(byUserId: string | null, reason?: SnapshotReason): Promise<ResultsSnapshot>;

    /**
     * Implemented by InspectionDocPersistence: load the persisted Y.Doc
     * binary and stored identity from DO storage. Declared here because the
     * constructor hydrates before any message can arrive.
     */
    protected abstract hydrate(): Promise<void>;

    constructor(ctx: DurableObjectState, env: AppEnv) {
        super(ctx, env);

        this.doc = new Y.Doc();

        // POC fix #1: hydrate before any webSocketMessage can arrive.
        // blockConcurrencyWhile suspends all incoming requests until the
        // Promise resolves, guaranteeing that a hibernation-reconstructed DO
        // always has the persisted state loaded before the first message.
        void ctx.blockConcurrencyWhile(() => this.hydrate()); // void: not awaitable in ctor; runtime gates on it internally

        // Relay doc updates to all connected sockets (except the originator)
        // and schedule a debounced persist. The handler is a STABLE bound method
        // (class field arrow) so restore can `.off`/`.on` the IDENTICAL reference
        // when it swaps in a fresh doc.
        this.doc.on('update', this.onDocUpdate);
    }

    /**
     * Stable doc-update handler — wired in the constructor and re-wired by
     * restore (doc-replacement) onto the fresh doc. Behaviour preserved from the
     * original inline ctor closure (broadcast + debounced persist), plus the
     * auto-snapshot cadence.
     *
     * Auto-snapshot: every SNAPSHOT_EVERY real updates, capture a snapshot.
     * Updates whose origin is RESTORE_ORIGIN are NOT counted — restore loads a
     * whole projection in one transaction and pre-captures its own snapshot, so
     * counting it would cause a snapshot storm.
     */
    protected onDocUpdate = (update: Uint8Array, origin: unknown): void => {
        // Before the broadcast as well as before the persist: a socket that
        // survived hibernation already applied these updates, and one
        // reconnecting gets them through sync — there is nobody to tell.
        if (origin === HYDRATE_ORIGIN) return;
        if (this.derivedFromD1 && origin !== D1_ORIGIN) { this.derivedFromD1 = false; this.ctx.storage.put(DERIVED_KEY, false).catch((err: Error) => logger.error('collab: could not clear the database-built marker', { tenantId: this.tenantId, inspectionId: this.inspectionId }, err)); }

        this.broadcastDocUpdate(update, origin);
        this.schedulePersist();

        if (origin === RESTORE_ORIGIN) return; // restore-driven — do not count

        this.updatesSinceSnapshot += 1;
        if (this.updatesSinceSnapshot >= SNAPSHOT_EVERY) {
            this.updatesSinceSnapshot = 0;
            void this.captureSnapshot(null, 'periodic');
        }
    };

    // ── Persistence seam (Task 5 extends this) ────────────────────────────────

    /**
     * Persist the current Y.Doc state to DO storage AND to D1.
     *
     * DO storage write: always (survives hibernation reconstruction).
     * D1 write: only when tenantId + inspectionId are known (set by the first
     * WS accept after the authorized route forwards the upgrade).
     *
     *   inspection_results.ydoc_state  ← Y.encodeStateAsUpdate(doc) (binary)
     *   inspection_results.data        ← projectResults(doc) (raw object; drizzle mode:'json' serializes once)
     *   inspection_results.lastSyncedAt← now
     *
     * Both columns are updated in a single `.set()` call so readers never
     * see a state where `data` lags behind `ydoc_state`.
     *
     * The WHERE clause scopes by BOTH tenantId AND inspectionId — the
     * tenant-scoping gate (`node scripts/check-tenant-scoping.mjs`) requires
     * every D1 write in this file to include `eq(table.tenantId, ...)`.
     */
    protected async persist(): Promise<void> {
        // ── DO storage ────────────────────────────────────────────────────────
        const stateUpdate = Y.encodeStateAsUpdate(this.doc);
        const sendAck = this.ack.prepare(this.doc, this.ackTargets()); // same tick as the line above
        await this.ctx.storage.put(STORAGE_KEY, stateUpdate);
        sendAck?.();

        // ── D1 projection write ───────────────────────────────────────────────
        const { tenantId, inspectionId } = this;
        if (!tenantId || !inspectionId) {
            // Identity not yet known (DO awakened before first WS connect).
            // Skip D1 write — DO storage is sufficient until a client connects.
            return;
        }

        if (this.reportId) {
            await this.ctx.storage.put<PersistedIdentity>(IDENTITY_KEY, {
                tenantId,
                inspectionId,
                reportId: this.reportId,
            });
            this.identityPersisted = true;
        }

        const written = await writeResultsProjection(
            this.env.DB,
            { tenantId, inspectionId, reportId: this.reportId },
            stateUpdate,
            projectResults(this.doc),
        );
        if (written === 'inspection_gone') await this.abandon();
    }

    protected ackTargets(): WebSocket[] { return this.ctx.getWebSockets(ACK_TAG); }

    /**
     * The inspection this document belongs to was hard-deleted. Stop: cancel the
     * debounce, drop the alarm so it is not re-armed, and empty storage so the
     * deleted inspection's content is not kept. The in-memory document is left
     * alone, as in the purge verb; a later edit from a socket still open simply
     * lands here again.
     */
    protected async abandon(): Promise<void> {
        if (this.persistTimer !== null) clearTimeout(this.persistTimer);
        this.persistTimer = null;
        logger.warn('Results document abandoned: its inspection no longer exists', { tenantId: this.tenantId, inspectionId: this.inspectionId });
        await this.ctx.storage.deleteAlarm();
        await this.ctx.storage.deleteAll();
    }

    /** Take the identity the authorized route forwarded (an absent header keeps what hibernation restored); true once tenant and inspection are known. */
    protected adoptIdentityHeaders(req: Request): boolean {
        const tenantId     = req.headers.get('x-tenant-id');
        const inspectionId = req.headers.get('x-inspection-id');
        const reportId     = req.headers.get('x-report-id');
        if (tenantId)     this.tenantId     = tenantId;
        if (inspectionId) this.inspectionId = inspectionId;
        if (reportId)     this.reportId     = reportId;
        return !!this.tenantId && !!this.inspectionId;
    }

    /** What the state-transfer verbs need from this object. */
    protected transferHost(): TransferHost {
        return {
            storage: this.ctx.storage, keys: STATE_KEYS,
            // Live: sockets are open, or changes are waiting to be stored. What is already stored is judged from storage itself.
            live:  () => this.ctx.getWebSockets().length > 0 || this.persistTimer !== null,
            flush: async () => { if (this.ctx.getWebSockets().length > 0) await this.persist(); },
            adopt: (imported, derived) => this.adoptImported(imported, derived),
        };
    }

    /** The imported document replaces whatever the in-memory one was (it is empty or still only database-derived: no sockets). */
    protected adoptImported({ bytes, identity, gen }: ParsedStateImport, derived: boolean): void {
        this.gen = gen;
        this.doc.off('update', this.onDocUpdate);
        this.doc = new Y.Doc();
        this.doc.on('update', this.onDocUpdate);
        Y.applyUpdate(this.doc, bytes, HYDRATE_ORIGIN);
        this.hadStoredState = true;
        this.derivedFromD1 = derived;
        this.tenantId = identity.tenantId;
        this.inspectionId = identity.inspectionId;
        this.reportId = identity.reportId ?? null;
        this.identityPersisted = true;
    }

    /**
     * I2 debounced persist: cancel any pending timer and schedule a new one.
     * Fires ~1 s after the last doc update in a burst (warm-path fast flush).
     * Also sets a DO storage alarm as a durable backstop: the alarm survives
     * hibernation; the in-memory setTimeout does not.
     */
    protected schedulePersist(): void {
        if (this.persistTimer !== null) clearTimeout(this.persistTimer);
        this.persistTimer = setTimeout(() => {
            this.persistTimer = null;
            this.persist().catch(logPersistFailure);
        }, PERSIST_DEBOUNCE_MS);

        // Alarm is overwritten (idempotent) on every update burst — it always
        // lands PERSIST_DEBOUNCE_MS from the latest update, matching setTimeout.
        void this.ctx.storage.setAlarm(Date.now() + PERSIST_DEBOUNCE_MS);
    }

    /**
     * I2 final-flush: if this is the last socket to disconnect, cancel any
     * pending debounce timer and persist immediately so the final burst of
     * edits is never lost.
     */
    protected async flushOnLastDisconnect(): Promise<void> {
        if (this.ctx.getWebSockets().length > 0) return; // other clients remain
        if (this.persistTimer !== null) {
            clearTimeout(this.persistTimer);
            this.persistTimer = null;
        }
        await this.persist();
    }

    /**
     * Broadcast a doc update to all connected sockets except the originator.
     * The origin is the WebSocket that sent the update (passed as the
     * `transactionOrigin` to Y.Doc by readSyncMessage).
     */
    protected broadcastDocUpdate(update: Uint8Array, origin: unknown): void {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MSG_SYNC);
        syncProtocol.writeUpdate(encoder, update);
        const msg = encoding.toUint8Array(encoder);
        for (const sock of this.ctx.getWebSockets()) {
            if (sock === origin) continue; // do not echo back to sender
            try { sock.send(msg); } catch { /* already closed */ }
        }
    }

    /** MSG_RESTORE to EVERY socket (no origin skip), carrying the lineage id: clients clear their store and re-pull (#181 Task 12b). */
    protected broadcastRestore(): void {
        const msg = generationFrame(MSG_RESTORE, this.gen);
        for (const sock of this.ctx.getWebSockets()) {
            try { sock.send(msg); } catch { /* already closed */ }
        }
    }
}
