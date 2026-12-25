/**
 * Web host for the field-ui collab connection.
 *
 * `@core/field-ui` is host-agnostic: it takes its persistence store, its
 * WebSocket URL and its "network is back" signal as options. This file supplies
 * the browser's versions of all three, plus the device-local cleanup the delete
 * flow needs. Everything that touches `indexedDB`, `window` or `location` for
 * the results document lives here.
 */
import type * as Y from "yjs";
import { IndexeddbPersistence } from "y-indexeddb";
import { connectResultsDoc, encodeStoreSegment, resultsDocName } from "@core/field-ui/collab/results-doc-connection";
import type {
    ResultsDocPersistence,
} from "@core/field-ui/collab/results-doc-connection";
import { purgeInspectionOfflineData } from "@core/field-ui/collab/offline-purge";
import type { OfflinePurgeHost } from "@core/field-ui/collab/offline-purge";
import type { CollabConnector } from "@core/field-ui/data-source";
import type { ResultsDocHost } from "@core/field-ui/collab/use-results-doc";
import { webMediaStore } from "./web-media-store";
import { discardedDbName, lineageDbName, readDiscardedStore, webLineageStore } from "./web-lineage-store";

/**
 * Delete an IndexedDB database by name, resolving once the delete settles.
 * Resolves on success, block, OR error so a restore-resync is never wedged by a
 * transient IndexedDB failure (best-effort cleanup — the fresh empty doc + remote
 * step2 are the authoritative convergence path).
 */
function deleteDatabase(name: string): Promise<void> {
    return new Promise<void>((resolve) => {
        try {
            const req = indexedDB.deleteDatabase(name);
            req.onsuccess = () => resolve();
            req.onerror = () => resolve();
            req.onblocked = () => resolve();
        } catch {
            resolve();
        }
    });
}

/**
 * Open the y-indexeddb mirror of a results doc. `name` is `results-<id>` (what
 * the web app has always used), so data written before this seam existed keeps
 * loading. `clearData` drops the database; the connection calls it after
 * `destroy()` on a version restore.
 */
export function webPersistence(name: string, doc: Y.Doc): ResultsDocPersistence {
    const persistence = new IndexeddbPersistence(name, doc);
    return {
        whenSynced: persistence.whenSynced,
        destroy: () => persistence.destroy(),
        clearData: () => deleteDatabase(name),
    };
}

/**
 * Build the WebSocket URL for the inspection collaborative doc endpoint.
 *
 * Converts `https:` -> `wss:` and `http:` -> `ws:`. The inspection id is
 * percent-encoded so ids containing slashes or other special characters route
 * correctly. `gen` (the generation the open document belongs to) rides as `?gen=`: the server refuses a socket naming another history.
 */
export function buildCollabWsUrl(
    inspectionId: string,
    loc: { protocol: string; host: string },
    gen?: string | null,
    reportId?: string,
): string {
    const wsProtocol = loc.protocol === "https:" ? "wss:" : "ws:";
    const path = `/api/inspections/${encodeURIComponent(inspectionId)}/collab/ws`;
    const query = new URLSearchParams();
    if (gen) query.set("gen", gen);
    if (reportId) query.set("reportId", reportId);
    const suffix = query.toString();
    return `${wsProtocol}//${loc.host}${path}${suffix ? `?${suffix}` : ""}`;
}

/** The collab URL on the page's own origin (https/localhost when there is no window). */
export function webCollabWsUrl(inspectionId: string, gen?: string | null, reportId?: string): string {
    const loc = typeof window !== "undefined"
        ? window.location
        : { protocol: "https:", host: "localhost" };
    return buildCollabWsUrl(inspectionId, loc, gen, reportId);
}

/** Subscribe to the browser's `online` event; returns the unsubscribe. */
export function webSubscribeOnline(onOnline: () => void): () => void {
    if (typeof window === "undefined") return () => { /* nothing to unsubscribe */ };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
}

/** The host pieces `useResultsDoc` needs (persistence, socket URL, online signal, lineage store), as one stable reference. */
export const webCollabHost: ResultsDocHost = {
    persistence: webPersistence,
    wsUrl: webCollabWsUrl,
    subscribeOnline: webSubscribeOnline,
    lineage: webLineageStore,
};

/**
 * Erase one inspection's persisted results docs from this browser profile:
 * the primary report's, and every ancillary report's (`results-v2.<id>.<reportId>`
 * and its lineage/backup siblings), which only enumeration can find — the
 * purge is not told which reports were opened here. Enumeration is
 * best-effort: where it is unavailable the primary names still go.
 */
export async function webClearResultsData(inspectionId: string): Promise<void> {
    const known = [resultsDocName(inspectionId), lineageDbName(inspectionId), discardedDbName(inspectionId)];
    const segment = encodeStoreSegment(inspectionId);
    const prefixes = [`results-v2.${segment}.`, `results-gen-v2.${segment}.`, `results-discarded-v2.${segment}.`];
    let enumerated: string[] = [];
    try {
        const databases = await indexedDB.databases();
        enumerated = databases
            .map((db) => db.name)
            .filter((name): name is string => typeof name === "string" && prefixes.some((prefix) => name.startsWith(prefix)));
    } catch {
        // Enumeration unavailable: the known primary names below still go.
    }
    await Promise.all([...new Set([...known, ...enumerated])].map(deleteDatabase));
}

/** What `purgeInspectionOfflineData` needs from the web host. */
export const webOfflinePurgeHost: OfflinePurgeHost = {
    available: () => typeof indexedDB !== "undefined",
    media: webMediaStore,
    clearResultsData: webClearResultsData,
};

/**
 * The web `FieldDataSource.collab`: the results-document connection and the offline purge over this
 * host's pieces. `connect` opens the connection at once (the socket opens after IndexedDB has applied its
 * stored state, as `connectResultsDoc` guarantees) and returns a live handle: `doc` is read through a getter
 * because a version restore replaces the document, and `persistenceSynced` settles the first time IndexedDB
 * has applied its state.
 */
export const webCollabConnector: CollabConnector = {
    connect(inspectionId, opts) {
        let markPersisted: () => void = () => undefined;
        const persistenceSynced = new Promise<void>((resolve) => {
            markPersisted = resolve;
        });
        const { handle, destroy } = connectResultsDoc(inspectionId, {
            ...webCollabHost,
            ...(opts.reportId ? { reportId: opts.reportId } : {}),
            onChange: (updated) => {
                if (updated.persistenceSynced) markPersisted();
                opts.onChange?.();
            },
            ...(opts.onSynced ? { onSynced: opts.onSynced } : {}),
            ...(opts.onDiscarded ? { onDiscarded: opts.onDiscarded } : {}),
        });
        return {
            get doc() {
                return handle.doc;
            },
            persistenceSynced,
            synced: () => handle.synced,
            locked: () => handle.locked === true,
            held: () => handle.lineageHold === true,
            discarded: () => handle.discarded,
            destroy,
        };
    },
    async purge(inspectionId) {
        await purgeInspectionOfflineData(inspectionId, webOfflinePurgeHost);
    },
    // #478 — the one backup slot the lineage guard kept, read back for the
    // editor's review/restore path. Null when the slot is empty (or unreadable).
    async readDiscardedBackup(inspectionId, reportId) {
        const slot = await readDiscardedStore(inspectionId, reportId);
        return slot === null ? null : { update: slot.update, atMs: slot.atMs };
    },
    // #478 — delete that slot once the notice is resolved (restored, or kept
    // current), so a later open of the same inspection does not meet a stale
    // copy. Best-effort like the other deletes here: a missing database, a
    // blocked delete or an error all resolve, never reject.
    async clearDiscardedBackup(inspectionId, reportId) {
        await deleteDatabase(discardedDbName(inspectionId, reportId));
    },
};
