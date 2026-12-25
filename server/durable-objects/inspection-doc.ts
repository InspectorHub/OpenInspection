/**
 * InspectionDocDO — One Durable Object instance per inspection.
 *
 * Holds the authoritative Y.Doc for collaborative results editing.
 * Uses the WebSocket Hibernation API (ctx.acceptWebSocket) so idle DOs
 * do not bill. The DO is data-only: awareness/presence stays in
 * InspectionPresenceDO.
 *
 * POC fixes applied (see poc/181-yjs-collab:workers/poc-collab-do.ts):
 *   1. Hydration in the constructor via ctx.blockConcurrencyWhile() — a
 *      hibernation-reconstructed DO is never empty when the first
 *      webSocketMessage fires (POC only hydrated in fetch(), too late).
 *   2. Awareness entirely dropped — byte0=1 path removed; this DO is
 *      data-only (presence lives in InspectionPresenceDO).
 *   3. Task-5 seam — persist() is a named method so Task 5 can extend it
 *      to also write the projected results to D1 (without touching the DO
 *      sync or hydration logic).
 *
 * WebSocket message framing (byte 0; 1 was awareness, dropped here):
 *   0 = sync (y-protocols/sync: step1 / step2 / update)
 *   2 = restore, a bare control frame the DO only SENDS after a version restore:
 *       clients drop local state and resync (a plain update cannot revert
 *       deletions on a live client, #181 Task 12b)
 *   3 = ack, sent only to sockets that opted in, after the storage write
 *       (inspection-doc-ack.ts). Unknown inbound framing bytes are dropped.
 *   4 = generation (lineage id), the FIRST frame of every socket (inspection-doc-generation.ts); the restore frame carries it too
 *
 * Identity: tenantId + inspectionId are passed in request headers by the
 * authorized route (Task 5). The DO reads them for logging only and never
 * trusts the WebSocket client for auth.
 */
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as syncProtocol from 'y-protocols/sync';
import { followupResponse } from '../lib/collab/followup-patch';
import { PURGE_IF_IDLE_HEADER, PURGE_TENANT_HEADER, purgeAllowed, purgePathMatches, purgePrecondition } from './purge-path';
import { CLOSE_REASON, CLOSE_REPORT_PUBLISHED, isDocLocked, lockDoc, refusedSocketResponse, unlockDoc, upgradeRefused } from './inspection-doc-lock';
import { importResponse, newestImportSeq, resolvePendingResponse } from './inspection-doc-import';
import { asSnapshotArray } from './inspection-doc-snapshots';
import { matchSnapshotBySeqPath } from './inspection-doc-snapshot-path';
import { ackTags } from './inspection-doc-ack';
import { GEN_HEADER, GEN_KEY, MSG_GENERATION, generationFrame, isStaleClaim, isStaleSocket, staleLineageResponse } from './inspection-doc-generation';
import { loadTemplateSnapshot, renameLegacyKeysResponse } from './inspection-doc-legacy-keys';
import { MSG_SYNC, STORAGE_KEY, SNAPSHOTS_KEY, IDENTITY_KEY, type PersistedIdentity } from './inspection-doc-core';
import { InspectionDocPersistence } from './inspection-doc-persistence';
import { handleStateTransfer } from './inspection-doc-state-transfer';

// ─── InspectionDocDO ─────────────────────────────────────────────────────────

export class InspectionDocDO extends InspectionDocPersistence {
    // ── fetch ─────────────────────────────────────────────────────────────────

    async fetch(req: Request): Promise<Response> {
        const url = new URL(req.url);

        if (url.pathname.endsWith('/ws')) {
            if (req.headers.get('Upgrade') !== 'websocket') {
                return new Response('expected websocket upgrade', { status: 426 });
            }

            // A published report takes no edits (see ./inspection-doc-lock): the route's header is D1's answer.
            if (await upgradeRefused(this.ctx, req.headers.get('x-report-locked'), Number(req.headers.get('x-report-checked-at')) || 0)) return refusedSocketResponse(this.ctx);

            // Identity is forwarded by the authorized route — store for D1
            // persistence. The DO never uses these for access control (the
            // authorized route is the trust boundary).
            this.adoptIdentityHeaders(req);

            // M3: fail-closed — reject the upgrade if identity is unknown from
            // both headers and stored state (hydrate() would have loaded it).
            if (!this.tenantId || !this.inspectionId) {
                return new Response('missing tenant/inspection identity', { status: 400 });
            }

            // I1: persist identity to DO storage on the first WS accept so a
            // hibernation-reconstructed DO knows its tenant/inspection even
            // before the next client connects (alarm() can then flush to D1).
            if (!this.identityPersisted || req.headers.get('x-report-id')) {
                await this.ctx.storage.put<PersistedIdentity>(IDENTITY_KEY, {
                    tenantId:     this.tenantId,
                    inspectionId: this.inspectionId,
                    reportId:     this.reportId,
                });
                this.identityPersisted = true;
            }

            // Hydrate from D1 once per DO lifetime, AFTER identity is known and
            // BEFORE step1 is sent so the step1 state vector reflects the seeded
            // template structure (Condition A) and any imported D1 blob. The
            // memoized promise guarantees a single D1 load; concurrent connects
            // await the same promise.
            await this.hydrateFromD1Once();
            if (isStaleClaim(req.headers.get(GEN_HEADER), this.gen)) return staleLineageResponse(this.ctx, this.gen, this.refusedSockets); // another history: refused, see inspection-doc-generation.ts
            // PR-H pre-merge boundary snapshot (#181): capture the CURRENT doc
            // state attributed to the connecting user BEFORE accepting the socket
            // and BEFORE this client's buffered offline edits arrive (those come
            // later via webSocketMessage step2). This preserves the state — and
            // any about-to-be-overwritten scalar value — so the H2 compare/recover
            // UI can surface a value LWW would otherwise silently drop.
            //
            // FAIL-OPEN: a snapshot problem must NEVER break collab connect, so the
            // capture is wrapped in try/catch and only logged. The dedup inside
            // captureSnapshotOnConnect skips no-op captures on plain online
            // reconnects (nothing changed since the last snapshot).
            await this.captureSnapshotOnConnect(req.headers.get('x-user-id'));

            const pair   = new WebSocketPair();
            const client = pair[0];
            const server = pair[1];

            // Hibernation API — the DO can sleep between messages.
            this.ctx.acceptWebSocket(server, ackTags(req));

            // Send sync step 1 (our current state vector) to the new client.
            server.send(generationFrame(MSG_GENERATION, this.gen)); // first: a client judges its offline store before replying to step 1
            const syncEncoder = encoding.createEncoder();
            encoding.writeVarUint(syncEncoder, MSG_SYNC);
            syncProtocol.writeSyncStep1(syncEncoder, this.doc);
            server.send(encoding.toUint8Array(syncEncoder));

            return new Response(null, { status: 101, webSocket: client });
        }

        // ── Snapshot version-history routes ──────────────────────────────────
        // These arrive from the authorized route (server/api/inspections/collab.ts),
        // which has already done the 5-check fail-closed auth and forwards
        // x-tenant-id / x-inspection-id / x-user-id. The DO trusts the route as
        // the sole trust boundary (same as the /ws path).
        if (url.pathname.endsWith('/snapshots')) {
            if (req.method === 'GET') {
                return Response.json(await this.listSnapshots());
            }
            if (req.method === 'POST') {
                const snap = await this.captureSnapshot(req.headers.get('x-user-id'), 'manual');
                return Response.json({ seq: snap.seq, atMs: snap.atMs });
            }
            return new Response('method not allowed', { status: 405 });
        }

        // ── GET …/snapshots/<seq> — one snapshot's FULL record (incl projection).
        // The H2 compare/recover UI diffs two snapshots → it needs each one's
        // full projection (the list view omits it). The seq is the last path
        // segment; it is validated as a non-negative integer (the authorized
        // route also validates, but the DO re-guards as the persistence boundary).
        const snapshotBySeq = matchSnapshotBySeqPath(url.pathname);
        if (snapshotBySeq !== null && req.method === 'GET') {
            const snap = await this.getSnapshot(snapshotBySeq);
            return snap
                ? Response.json(snap)
                : new Response('snapshot not found', { status: 404 });
        }

        // One-off copy into an object in another jurisdiction (see do-jurisdiction.ts and ./inspection-doc-state-transfer.ts).
        const transfer = await handleStateTransfer(req, url.pathname, this.transferHost());
        if (transfer) return transfer;

        // Stores what the open sockets have sent, without locking: a caller about to decide something from the database (is the
        // report unchanged since its last version?) asks for this first, because the debounce may not have run yet.
        if (url.pathname.endsWith('/flush') && req.method === 'POST') {
            const open = this.ctx.getWebSockets().length;
            if (open > 0) await this.persist();
            return Response.json({ flushed: open > 0 });
        }

        // Publish marks the document locked and closes the open sockets; "Edit and republish" and retract clear it.
        if (url.pathname.endsWith('/lock') && req.method === 'POST') {
            return Response.json({ closed: await lockDoc(this.ctx, () => this.persist()) });
        }
        if (url.pathname.endsWith('/unlock') && req.method === 'POST') {
            await unlockDoc(this.ctx);
            return Response.json({ ok: true });
        }

        if (url.pathname.endsWith('/restore') && req.method === 'POST') {
            let seq: unknown;
            try {
                const body = (await req.json()) as { seq?: unknown };
                seq = body.seq;
            } catch {
                return new Response('invalid body', { status: 400 });
            }
            if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) {
                return new Response('invalid seq', { status: 400 });
            }
            const out = await this.restoreSnapshot(seq, req.headers.get('x-user-id'));
            return out.ok
                ? Response.json({ ok: true })
                : new Response('snapshot not found', { status: 404 });
        }

        // Legacy bare finding keys -> composite keys, inside the document; same trust boundary as /followup.
        if (url.pathname.endsWith('/rename-legacy-keys') && req.method === 'POST') {
            if (!this.adoptIdentityHeaders(req)) return new Response('missing tenant/inspection identity', { status: 400 });
            const { tenantId, inspectionId } = this;
            if (!tenantId || !inspectionId) return new Response('missing tenant/inspection identity', { status: 400 });
            return renameLegacyKeysResponse(this.doc, {
                inspectionId,
                loadSnapshot: () => loadTemplateSnapshot(this.env.DB, tenantId, inspectionId, this.reportId),
                hydrate:      () => this.hydrateFromD1Once(),
                snapshot:     () => this.captureSnapshot(null, 'pre-rename'),
                persist:      () => this.persist(),
            });
        }

        // D8: re-read the already-updated templateSnapshot from D1, diff the
        // current results keys, seed additions and remove deletions, then persist
        // + broadcast so all clients resync. The authorized route forwards the same
        // identity headers as /restore; identity is set below from request headers.
        if (url.pathname.endsWith('/restructure') && req.method === 'POST') {
            this.adoptIdentityHeaders(req);
            await this.restructure();
            return Response.json({ ok: true });
        }

        // An offline client's Yjs update, behind a mandatory snapshot; hydrated first, like /followup.
        if (url.pathname.endsWith('/import') && req.method === 'POST') {
            if (!this.adoptIdentityHeaders(req)) return new Response('missing tenant/inspection identity', { status: 400 });
            await this.hydrateFromD1Once();
            return importResponse(
                this.doc,
                new Uint8Array(await req.arrayBuffer()),
                () => this.captureSnapshot(req.headers.get('x-user-id'), 'import'),
                () => this.persist(),
                async () => newestImportSeq(asSnapshotArray(await this.ctx.storage.get(SNAPSHOTS_KEY))),
            );
        }

        // Swap pending photo entries for their R2 keys after an offline import; same trust boundary as /import.
        if (url.pathname.endsWith('/resolve-pending') && req.method === 'POST') {
            this.adoptIdentityHeaders(req);
            await this.hydrateFromD1Once();
            return resolvePendingResponse(this.doc, await req.text(), { tenantId: this.tenantId, inspectionId: this.inspectionId }, () => this.persist());
        }

        // #119 — record a carried item's follow-up disposition. Same identity
        // headers and same trust boundary as /restructure above. The D1 hydration
        // is NOT optional: this is the one mutating path that can reach a DO with
        // no prior state, and patching an empty document and persisting it would
        // write an empty projection over the round's carried items.
        if (url.pathname.endsWith('/followup') && req.method === 'POST') {
            if (!this.adoptIdentityHeaders(req)) return new Response('missing tenant/inspection identity', { status: 400 });
            return followupResponse(this.doc, req, () => this.hydrateFromD1Once(), () => this.persist());
        }

        // Destruction. Called by TenantPurgeService for every report the tenant
        // owned, because this object is addressed by `${tenantId}:${reportId}`
        // and so is reachable by name only if the caller knows the report ids (the purge collects them BEFORE the cascade deletes them).
        //
        // `deleteAll` empties both the Y.Doc updates and the snapshot ring. The
        // in-memory `this.doc` is deliberately left alone: an object with live
        // sockets is an editing session in progress on a workspace being
        // destroyed, and there is nothing correct to show it. It writes nothing
        // back: every write path goes through storage that has just been emptied.
        if (purgePathMatches(url.pathname) && req.method === 'POST') {
            const refused = await purgePrecondition(req, () => this.ctx.getWebSockets().length > 0 || this.persistTimer !== null, async () => { const m = await this.ctx.storage.get([STORAGE_KEY, SNAPSHOTS_KEY]); return { ydoc: m.get(STORAGE_KEY), snapshots: m.get(SNAPSHOTS_KEY) }; }); // opt-in: only the verified source purge sets these headers
            if (refused) return Response.json({ error: refused }, { status: 409 });
            const expectedTenant = req.headers.get(PURGE_TENANT_HEADER);
            if (expectedTenant !== null) {
                const identity = await this.ctx.storage.get<PersistedIdentity>(IDENTITY_KEY);
                // The lineage id is minted on wake, so it alone does not count as content.
                const holdsData = [...(await this.ctx.storage.list({ limit: 2 })).keys()].some((k) => k !== GEN_KEY);
                const verdict = purgeAllowed(expectedTenant, identity?.tenantId ?? null, holdsData);
                if (verdict !== 'ok') return Response.json({ error: verdict }, { status: 403 });
            }
            // Liveness re-checked LAST, immediately before the delete — but only for the idle-opt-in purge,
            // the one the verified source purge sends: an unconditional purge deliberately destroys objects
            // whose editors are still connected. purgePrecondition probes liveness first, but four awaited
            // storage reads sit between that probe and the delete below; the workerd input gate should hold
            // other inputs across those awaits, and this re-check makes "live is the last thing tested before
            // deleteAll" hold by construction instead of by platform guarantee. The delete is irreversible;
            // the probe is cheap.
            if (req.headers.get(PURGE_IF_IDLE_HEADER) === '1' && (this.ctx.getWebSockets().length > 0 || this.persistTimer !== null)) {
                return Response.json({ error: 'live' }, { status: 409 });
            }
            await this.ctx.storage.deleteAlarm();
            await this.ctx.storage.deleteAll();
            return Response.json({ purged: true });
        }

        return new Response('not found', { status: 404 });
    }

    // ── WebSocket hibernation handlers ────────────────────────────────────────

    async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
        // Only binary frames carry y-protocols messages.
        if (typeof raw === 'string' || isStaleSocket(this.refusedSockets, this.ctx, ws)) return; // a refused-lineage socket takes no writes
        // A socket that was open when the report was published: its update is not applied, and the close code says why.
        if (await isDocLocked(this.ctx)) { ws.close(CLOSE_REPORT_PUBLISHED, CLOSE_REASON); return; }

        const data = raw instanceof ArrayBuffer ? new Uint8Array(raw) : raw;
        if (data.length === 0) return;

        const decoder = decoding.createDecoder(data);
        const msgType = decoding.readVarUint(decoder);

        if (msgType === MSG_SYNC) {
            // Build a reply encoder; readSyncMessage writes a step2 reply when
            // the incoming message is a step1. For step2 / update messages it
            // returns the type but writes nothing — we skip the send.
            const replyEncoder = encoding.createEncoder();
            encoding.writeVarUint(replyEncoder, MSG_SYNC);
            const syncMsgType = syncProtocol.readSyncMessage(
                decoder,
                replyEncoder,
                this.doc,
                ws, // origin — passed to the doc.on('update') listener
            );
            if (syncMsgType === syncProtocol.messageYjsSyncStep1) {
                ws.send(encoding.toUint8Array(replyEncoder));
            }
            return;
        }
        // Unknown framing byte — silently drop (no awareness path in this DO).
    }

    async webSocketClose(ws: WebSocket): Promise<void> {
        try { ws.close(); } catch { /* already closed */ }
        if (!isStaleSocket(this.refusedSockets, this.ctx, ws)) await this.flushOnLastDisconnect(); // a refused socket never held the document: no write
    }

    async webSocketError(ws: WebSocket): Promise<void> {
        try { ws.close(1011, 'error'); } catch { /* already closed */ }
        if (!isStaleSocket(this.refusedSockets, this.ctx, ws)) await this.flushOnLastDisconnect(); // a refused socket never held the document: no write
    }

    /**
     * I2 — durable alarm backstop: called by the DO runtime when the alarm
     * fires. Persists the Y.Doc if the in-memory setTimeout was lost to
     * hibernation before it could fire.
     */
    async alarm(): Promise<void> {
        // An older DO may have identity without reportId. Do not fall back to
        // an inspection-scoped D1 write from an alarm: that can target the
        // wrong report or repeatedly collide with the report-grained index.
        if (!this.reportId) return;
        await this.persist();
    }
}
