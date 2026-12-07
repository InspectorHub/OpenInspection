/**
 * An offline-package import interrupted mid-run: the package and what it had
 * already settled, kept so a reload resumes instead of restarting (#516).
 *
 * The import page holds the original file only in memory (`bytes` in
 * `useOfflinePackageImport`), so a reload or a navigation away used to lose
 * the run at the moment the import was slowest — a photo-heavy day. When a
 * part settles, the run's state is written to ONE slot here (throttled, so a
 * 24 MiB write does not land on every part); a finished import clears the
 * slot, and the next import overwrites it. The slot is per browser profile,
 * so the tenant it was exported for is recorded with it and an in-progress
 * import is only offered to that same company.
 *
 * Shape mirrors `~/lib/offline-package-leftovers`: raw IndexedDB, one
 * database, one object store, and every failure resolves to "nothing there" /
 * "not written" — a storage failure must never fail an import or wedge the
 * page. The store is injectable so tests can use the in-memory one:
 * happy-dom has no `indexedDB`.
 */
import type { HeldBack, NeedsAttention } from "@core/offline-package";

export interface InProgressImport {
    /** The package bytes, whole: the resume rebuilds the remaining part from them. */
    bytes: Uint8Array;
    fileName: string;
    /** Inspections the package names. Fixed for the whole run. */
    total: number;
    /** Ids already imported, in manifest order. */
    imported: string[];
    /** Inspections already held back, with their reasons, in manifest order. */
    heldBack: HeldBack[];
    /** Queued writes the server refused so far, for the merged report. */
    needsAttention: NeedsAttention[];
    /** Queued writes the server had already applied, for the merged report. */
    skipped: number;
    /** Queued writes executed by this import, for the merged report. */
    applied: number;
    /** Requests sent, retries included, for the merged report. */
    requests: number;
    /** The company the package was exported for; only it may resume it. */
    tenantId: string;
    savedAt: number;
}

export interface InProgressStore {
    read(): Promise<InProgressImport | null>;
    save(pkg: InProgressImport): Promise<void>;
    clear(): Promise<void>;
}

const DB_NAME = "offline-package-in-progress";
const STORE = "meta";
const SLOT = "slot";

function openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error("indexedDB open failed"));
    });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await openDb();
    try {
        return await new Promise<T>((resolve, reject) => {
            const tx = db.transaction(STORE, mode);
            const req = fn(tx.objectStore(STORE));
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error ?? new Error("indexedDB request failed"));
            tx.onerror = () => reject(tx.error ?? new Error("indexedDB transaction failed"));
            tx.onabort = () => reject(tx.error ?? new Error("indexedDB transaction aborted"));
        });
    } finally {
        db.close();
    }
}

/** The IndexedDB slot. Never throws: without storage there is simply no resume. */
export function indexedDbInProgressStore(): InProgressStore {
    if (typeof indexedDB === "undefined") {
        return { read: () => Promise.resolve(null), save: () => Promise.resolve(), clear: () => Promise.resolve() };
    }
    return {
        read: () => withStore("readonly", (store) => store.get(SLOT)).then(
            (value) => (isInProgress(value) ? value : null),
            () => null,
        ),
        save: (pkg) => withStore("readwrite", (store) => store.put(pkg, SLOT)).then(
            () => undefined,
            () => undefined,
        ),
        clear: () => withStore("readwrite", (store) => store.delete(SLOT)).then(
            () => undefined,
            () => undefined,
        ),
    };
}

function isInProgress(value: unknown): value is InProgressImport {
    if (typeof value !== "object" || value === null) return false;
    const v = value as Partial<InProgressImport>;
    return v.bytes instanceof Uint8Array
        && typeof v.fileName === "string"
        && typeof v.total === "number"
        && Array.isArray(v.imported)
        && Array.isArray(v.heldBack)
        && Array.isArray(v.needsAttention)
        && typeof v.skipped === "number"
        && typeof v.applied === "number"
        && typeof v.requests === "number"
        && typeof v.tenantId === "string"
        && typeof v.savedAt === "number";
}

/** An in-memory slot for tests (happy-dom has no `indexedDB`). */
export function memoryInProgressStore(): InProgressStore & { slot: InProgressImport | null } {
    let slot: InProgressImport | null = null;
    return {
        get slot() {
            return slot;
        },
        read: () => Promise.resolve(slot),
        save: (pkg) => {
            slot = pkg;
            return Promise.resolve();
        },
        clear: () => {
            slot = null;
            return Promise.resolve();
        },
    };
}
