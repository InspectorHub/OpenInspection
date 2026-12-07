/**
 * State of the offline-package import page: choose, preview, run, result.
 *
 * Why this runs in the browser with a component-level `fetch` (inside
 * `sendOfflinePackage`) and not through a route action: a package is up to
 * 24 MiB and a full import spends most of a request's subrequest budget, so an
 * action that buffered the upload and then forwarded it would add the session and
 * loader revalidation work on top. The accepted exception to "actions first" is
 * documented in `~/lib/offline-package-send`. The consequence is that the
 * same-frame guard lives with the caller: the page wraps `start` in
 * `useActionLatch`, because two clicks can land before `running` is rendered.
 *
 * The preview reads only the manifest and the two indexes (`readPackageSummary`).
 * Nothing leaves the browser until `start` is called.
 *
 * #516 — a run interrupted by a reload resumes instead of restarting: every
 * settled part writes the run's state (the whole package plus what it already
 * settled) to the in-progress slot, and the page offers to resume it. A resume
 * sends only the inspections that had not settled; what was already imported
 * stays imported, and the final report merges both halves.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
    extractHeldBackPackage, IMPORT_LIMIT_CEILINGS, PackageFormatError, readPackageSummary, runImport,
    type HeldBack, type ImportOptions, type ImportReport, type NeedsAttention, type PackageSummary,
} from "@core/offline-package";
import { formatFileSize } from "@core/shared-ui";
import { sendOfflinePackage } from "~/lib/offline-package-send";
import { indexedDbLeftoverStore, type LeftoverPackage, type LeftoverStore } from "~/lib/offline-package-leftovers";
import { indexedDbInProgressStore, type InProgressImport, type InProgressStore } from "~/lib/offline-package-in-progress";
import { m } from "~/paraglide/messages";

/**
 * Progress counted in inspections, not in parts: the package names a fixed number of inspections, and each one ends
 * up imported or left behind exactly once. The number of parts is not known up front (a refusal cuts the named
 * inspection away and the rest is sent again), so a part counter would keep growing while the import runs.
 */
export interface ImportProgress {
    /** Inspections that have been imported or left behind so far. */
    done: number;
    /** Inspections the package names. Fixed for the whole run. */
    total: number;
    imported: number;
    heldBack: number;
    /** #516 — when this run started (epoch ms): the panel ticks the elapsed time from it. */
    startedAt: number;
    /** #516 — requests sent, retries included. */
    requests: number;
    /** #516 — the part currently being retried, or null when no retry is waiting. */
    retry: { attempt: number; maxAttempts: number; waitingForKey: boolean } | null;
}

export type ImportState =
    | { kind: "idle"; error: string | null }
    | { kind: "preview"; fileName: string; summary: PackageSummary; error: string | null }
    | { kind: "running"; fileName: string; summary: PackageSummary; progress: ImportProgress }
    | { kind: "done"; fileName: string; summary: PackageSummary; report: ImportReport };

const IDLE: ImportState = { kind: "idle", error: null };

/** Why a chosen file is refused before it is even opened, or null. */
function refusalForFile(file: { name: string; size: number }): string | null {
    if (!/\.zip$/i.test(file.name)) return m.offline_import_err_not_zip();
    if (file.size === 0) return m.offline_import_err_empty();
    const max = IMPORT_LIMIT_CEILINGS.compressedBytes;
    if (file.size > max) return m.offline_import_err_too_large({ actual: formatFileSize(file.size), max: formatFileSize(max) });
    return null;
}

/** The settled half of a run, for merging a resumed run's report into the first half's. */
interface RunBaseline {
    imported: string[];
    heldBack: HeldBack[];
    needsAttention: NeedsAttention[];
    skipped: number;
    applied: number;
    requests: number;
}

const EMPTY_BASELINE: RunBaseline = { imported: [], heldBack: [], needsAttention: [], skipped: 0, applied: 0, requests: 0 };

/** #516 — most often the in-progress snapshot is written: a 24 MiB write on
 *  every settled part would dominate a fast import, and a part takes seconds
 *  on a real connection, so a reload loses at most this much work plus the
 *  part in flight (which is sent again, idempotently). */
const SAVE_THROTTLE_MS = 5_000;

export function useOfflinePackageImport(
    options: ImportOptions = {},
    tenantId?: string,
    /** Test seam: the slot the leftovers are kept in. Defaults to IndexedDB. */
    leftoverStore?: LeftoverStore,
    /** Test seam: the slot an interrupted import is kept in. Defaults to IndexedDB. */
    inProgressStore?: InProgressStore,
) {
    const [state, setState] = useState<ImportState>(IDLE);
    // The package bytes can be 24 MiB; they stay out of React state so a re-render never copies them.
    const bytes = useRef<Uint8Array | null>(null);
    const fileNameRef = useRef("");
    // The summary `choose` already read from these same bytes; `start` reuses it instead of parsing a second time.
    const summaryRef = useRef<PackageSummary | null>(null);
    const optionsRef = useRef(options);
    optionsRef.current = options;
    // Same as `optionsRef`: `start` is a `[]`-deps callback, so the tenant it
    // saves leftovers under is read through a ref, not captured at first render.
    const tenantIdRef = useRef(tenantId);
    tenantIdRef.current = tenantId;
    // #485 — the leftovers of the last import with anything held back, kept
    // past a reload in the store above. The store is fixed at first render:
    // swapping it mid-page would orphan whatever the previous one held.
    const storeRef = useRef(leftoverStore ?? indexedDbLeftoverStore());
    const [leftover, setLeftover] = useState<LeftoverPackage | null>(null);
    // #516 — the interrupted run, if one is waiting to be resumed. Same
    // fixed-at-first-render store, same tenant rule as the leftovers.
    const inProgressStoreRef = useRef(inProgressStore ?? indexedDbInProgressStore());
    const [inProgress, setInProgress] = useState<InProgressImport | null>(null);
    // The latest snapshot, for the pagehide save: the throttled write may be
    // up to SAVE_THROTTLE_MS stale when the page goes away.
    const snapshotRef = useRef<InProgressImport | null>(null);
    const lastSavedAtRef = useRef(0);

    // A leftover from another company is not this page's to offer: the slot
    // is per browser profile, and the download would only fail to import.
    useEffect(() => {
        let live = true;
        void storeRef.current.read().then((saved) => {
            if (live && saved && (tenantId === undefined || saved.tenantId === tenantId)) setLeftover(saved);
        });
        return () => {
            live = false;
        };
    }, [tenantId]);

    // #516 — an interrupted run from another company is not this page's to resume.
    useEffect(() => {
        let live = true;
        void inProgressStoreRef.current.read().then((saved) => {
            if (live && saved && (tenantId === undefined || saved.tenantId === tenantId)) setInProgress(saved);
        });
        return () => {
            live = false;
        };
    }, [tenantId]);

    const discardLeftover = useCallback(() => {
        void storeRef.current.clear();
        setLeftover(null);
    }, []);

    const discardInProgress = useCallback(() => {
        snapshotRef.current = null;
        void inProgressStoreRef.current.clear();
        setInProgress(null);
    }, []);

    const choose = useCallback(async (file: File) => {
        bytes.current = null;
        summaryRef.current = null;
        const refusal = refusalForFile(file);
        if (refusal) {
            setState({ kind: "idle", error: refusal });
            return;
        }
        try {
            const read = new Uint8Array(await file.arrayBuffer());
            const summary = readPackageSummary(read);
            bytes.current = read;
            summaryRef.current = summary;
            fileNameRef.current = file.name;
            setState({ kind: "preview", fileName: file.name, summary, error: null });
        } catch {
            setState({ kind: "idle", error: m.offline_import_err_unreadable() });
        }
    }, []);

    const reset = useCallback(() => {
        bytes.current = null;
        summaryRef.current = null;
        setState(IDLE);
    }, []);

    /**
     * Runs the import of `zipToSend` (the whole package, or — on a resume —
     * only the inspections that had not settled). `originalBytes` is what the
     * result panel downloads held-back inspections from: on a resume it is
     * the first run's file, not the remaining part. `baseline` is what the
     * first half already settled, for the progress counts and the merged
     * report. The caller guards it against a second call in the same frame.
     */
    const run = useCallback(async (zipToSend: Uint8Array, originalBytes: Uint8Array, summary: PackageSummary, fileName: string, baseline: RunBaseline) => {
        bytes.current = originalBytes;
        summaryRef.current = summary;
        fileNameRef.current = fileName;
        // A snapshot from an earlier run must not be the one the pagehide
        // save writes for this run: it describes another package.
        snapshotRef.current = null;
        lastSavedAtRef.current = 0;
        const total = Math.max(1, summary.counts.inspections);
        const settledBaseline = baseline.imported.length + baseline.heldBack.length;
        const startedAt = Date.now();
        const initial: ImportProgress = {
            done: settledBaseline, total,
            imported: baseline.imported.length, heldBack: baseline.heldBack.length,
            startedAt, requests: baseline.requests, retry: null,
        };
        setState({ kind: "running", fileName, summary, progress: initial });
        const saveSnapshot = (p: { importedIds: string[]; heldBackRows: HeldBack[]; needsAttention: NeedsAttention[]; skipped: number; applied: number; requests: number }, force: boolean): void => {
            const nowMs = Date.now();
            if (!force && nowMs - lastSavedAtRef.current < SAVE_THROTTLE_MS) return;
            lastSavedAtRef.current = nowMs;
            const snapshot: InProgressImport = {
                bytes: originalBytes, fileName, total,
                imported: [...baseline.imported, ...p.importedIds],
                heldBack: [...baseline.heldBack, ...p.heldBackRows],
                needsAttention: [...baseline.needsAttention, ...p.needsAttention],
                skipped: baseline.skipped + p.skipped,
                applied: baseline.applied + p.applied,
                requests: baseline.requests + p.requests,
                tenantId: tenantIdRef.current ?? "",
                savedAt: nowMs,
            };
            snapshotRef.current = snapshot;
            void inProgressStoreRef.current.save(snapshot);
        };
        try {
            const report = await runImport(zipToSend, (part) => sendOfflinePackage(part), {
                ...optionsRef.current,
                onProgress: (p) => {
                    optionsRef.current.onProgress?.(p);
                    saveSnapshot(p, false);
                    setState((s) => s.kind === "running"
                        ? {
                            ...s,
                            progress: {
                                done: Math.min(s.progress.total, settledBaseline + p.imported + p.heldBack),
                                total: s.progress.total,
                                imported: baseline.imported.length + p.imported,
                                heldBack: baseline.heldBack.length + p.heldBack,
                                startedAt: s.progress.startedAt,
                                requests: baseline.requests + p.requests,
                                retry: null,
                            },
                        }
                        : s);
                },
                onPartRetry: (retry) => {
                    setState((s) => s.kind === "running" ? { ...s, progress: { ...s.progress, retry } } : s);
                },
            });
            // The run finished: the in-progress slot is done, whatever the outcome.
            snapshotRef.current = null;
            void inProgressStoreRef.current.clear();
            setInProgress(null);
            // Merge the resumed half into the first half's report, in manifest order.
            const order = new Map(summary.manifest.inspections.map((row, i) => [row.id, i] as const));
            const byManifest = (a: string, b: string): number => (order.get(a) ?? 0) - (order.get(b) ?? 0);
            const merged: ImportReport = {
                imported: [...baseline.imported, ...report.imported].sort(byManifest),
                heldBack: [...baseline.heldBack, ...report.heldBack].sort((a, b) => byManifest(a.id, b.id)),
                skipped: baseline.skipped + report.skipped,
                applied: baseline.applied + report.applied,
                needsAttention: [...baseline.needsAttention, ...report.needsAttention],
                requests: baseline.requests + report.requests,
            };
            // #485 — keep the leftovers past a reload: the extracted held-back
            // package is the recovery copy, and it is small (only what was left
            // behind). A clean import clears the slot. Keeping it must never
            // fail the import itself, so every failure here is swallowed.
            if (merged.heldBack.length > 0) {
                try {
                    const ids = merged.heldBack.map((h) => h.id);
                    const saved: LeftoverPackage = { bytes: extractHeldBackPackage(originalBytes, ids), ids, tenantId: tenantIdRef.current ?? "", savedAt: Date.now() };
                    await storeRef.current.save(saved);
                    setLeftover(saved);
                } catch {
                    // No recovery copy kept; the in-memory download still works this visit.
                }
            } else {
                void storeRef.current.clear();
                setLeftover(null);
            }
            setState({ kind: "done", fileName, summary, report: merged });
        } catch (error) {
            // `runImport` rejects only for a package it cannot read; nothing was sent.
            const message = error instanceof PackageFormatError ? m.offline_import_err_unreadable() : m.offline_import_run_failed();
            setState({ kind: "preview", fileName, summary, error: message });
        }
    }, []);

    /** Runs the import of the chosen package. The caller guards it against a second call in the same frame. */
    const start = useCallback(async () => {
        const zip = bytes.current;
        const summary = summaryRef.current;
        // Both are set together by `choose`, which refuses a file it cannot read; neither is set before a file is chosen.
        if (!zip || !summary) return;
        await run(zip, zip, summary, fileNameRef.current, EMPTY_BASELINE);
    }, [run]);

    /**
     * #516 — resumes an interrupted import: only the inspections that had not
     * settled are sent, as their own package. The caller guards it against a
     * second call in the same frame, like `start`.
     */
    const resumeInProgress = useCallback(async (saved: InProgressImport) => {
        const settled = new Set([...saved.imported, ...saved.heldBack.map((h) => h.id)]);
        let summary: PackageSummary;
        try {
            summary = readPackageSummary(saved.bytes);
        } catch {
            // The saved file is unreadable: the slot is unusable, so clear it
            // rather than offering a resume that can never start.
            discardInProgress();
            return;
        }
        const remaining = summary.manifest.inspections.map((row) => row.id).filter((id) => !settled.has(id));
        if (remaining.length === 0) {
            // Nothing left to send: the slot is stale, clear it rather than offering it again.
            discardInProgress();
            return;
        }
        const baseline: RunBaseline = {
            imported: saved.imported,
            heldBack: saved.heldBack,
            needsAttention: saved.needsAttention,
            skipped: saved.skipped,
            applied: saved.applied,
            requests: saved.requests,
        };
        setInProgress(null);
        await run(extractHeldBackPackage(saved.bytes, remaining), saved.bytes, summary, saved.fileName, baseline);
    }, [run, discardInProgress]);

    // Leaving mid-import abandons the parts not yet sent (the file is unchanged and can be imported again,
    // but the person should be asked first). The browser shows its own standard prompt, so no copy here.
    const running = state.kind === "running";
    useEffect(() => {
        if (!running) return;
        const warn = (event: BeforeUnloadEvent): void => { event.preventDefault(); };
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [running]);

    // #516 — the page going away mid-import: the throttled snapshot may be
    // stale, so write the latest one (best-effort; a save that does not
    // finish before the page dies simply leaves the older snapshot).
    useEffect(() => {
        if (!running) return;
        const save = (): void => {
            if (snapshotRef.current) void inProgressStoreRef.current.save(snapshotRef.current);
        };
        window.addEventListener("pagehide", save);
        return () => window.removeEventListener("pagehide", save);
    }, [running]);

    return { state, choose, reset, start, bytes, leftover, discardLeftover, inProgress, resumeInProgress, discardInProgress };
}
