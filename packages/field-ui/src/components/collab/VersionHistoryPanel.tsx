import { useCallback, useEffect, useRef, useState } from "react";
import type * as Y from "yjs";
import { Modal, pendingProps, PENDING_CLASS, useActionLatch } from "@core/shared-ui";
import type { ResultsProjection } from "../../shared/results-doc.types";
import { diffProjections, type FindingDiff } from "../../shared/snapshot-diff";
import { pruneRecoveredField, useCompareRecovery } from "./use-compare-recovery";
import { VersionCompare } from "./VersionCompare";
import { useReturnFocusAfterCompare } from "./useReturnFocusAfterCompare";
import { useFieldDataSource } from "../../context";
import type { VersionSnapshotEntry } from "../../data-source-types";
import type { InspectionDateTimeFormat } from "../../shared/format-date";
import { m } from "../../i18n";
import { compositeKeysOnly, formatRelativeTime, reasonLabel } from "./version-history-helpers";

// Re-exported: these moved to ./version-history-helpers when this file
// crossed the 400-line ceiling, and callers importing them from here
// (including DiscardedCopyNotice) still work.
export { compositeKeysOnly, formatRelativeTime } from "./version-history-helpers";

/**
 * #181 — Version history panel (collab Phase 4 / PR-D, Task 12a).
 *
 * Lists the Durable-Object version snapshots for one report of an inspection, lets the
 * inspector capture an on-demand version, and restore the report content to a
 * prior snapshot (behind a custom confirm modal — repo rule forbids
 * `window.confirm`). All of it goes through the data source's
 * `resources.versionHistory` (list, get, capture, restore); the web host serves
 * it from the collab namespace.
 *
 * This is UI + wiring ONLY: a successful restore calls `onRestored(seq)` so the
 * editor can revalidate; live multi-client convergence is Task 12b.
 */

export interface VersionHistoryPanelProps {
    open: boolean;
    onClose: () => void;
    inspectionId: string;
    /** The report whose document history this is; absent means the primary report. */
    reportId?: string;
    /** Called after a restore succeeds (Task 12b will use this to trigger resync;
     *  for now the editor just revalidates / shows a toast). */
    onRestored?: (seq: number) => void;
    /**
     * #181 PR-H — the live Y.Doc (threaded from inspection-edit.tsx). Required for
     * the Compare → "Recover this value" flow, which writes the recovered scalar
     * back into the doc. When null the Compare action degrades to whole-version
     * restore only (single-value recovery is hidden).
     */
    doc?: Y.Doc | null;
    /**
     * #181 PR-H — the editor's current in-memory results map (the live `to` side
     * of a compare). A snapshot's projection is the `from` side. When absent the
     * Compare action is hidden (nothing to diff against).
     */
    currentResults?: ResultsProjection | null;
}

type LoadState = "idle" | "loading" | "ready" | "error";


export function VersionHistoryPanel({
    open,
    onClose,
    inspectionId,
    reportId,
    onRestored,
    doc,
    currentResults,
}: VersionHistoryPanelProps) {
    const [loadState, setLoadState] = useState<LoadState>("idle");
    const [snapshots, setSnapshots] = useState<VersionSnapshotEntry[]>([]);
    const [saving, setSaving] = useState(false);

    // Restore-confirmation modal state.
    const [confirmSeq, setConfirmSeq] = useState<number | null>(null);
    const [restoring, setRestoring] = useState(false);
    const [restoreError, setRestoreError] = useState<string | null>(null);
    // Same-frame guards: the pending state only lands after a render, so two clicks in one frame would each
    // capture a version (save) or each re-run the restore and write a second pre-restore version row.
    const saveLatch = useActionLatch(saving);
    const restoreLatch = useActionLatch(restoring);

    // #181 PR-H — Compare-against-current modal state.
    const [compareOpen, setCompareOpen] = useState(false);
    const [compareSeq, setCompareSeq] = useState<number | null>(null);
    const [compareDiffs, setCompareDiffs] = useState<FindingDiff[]>([]);
    const [compareBusy, setCompareBusy] = useState(false);

    const canCompare = !!currentResults;

    const returnFocus = useReturnFocusAfterCompare(confirmSeq !== null);

    // Tenant-anchored (#270): every collaborator on this document must read the
    // same date off this list. The zone is the viewer's display zone (UTC when the
    // host has none); the language follows the viewer and the date shape the tenant.
    const dataSource = useFieldDataSource();
    const versionHistory = dataSource.resources.versionHistory;
    const session = dataSource.session();
    const timeZone = session.timeZone ?? "UTC";
    const fmt: InspectionDateTimeFormat = {
        locale: session.locale,
        dateFormat: session.tenantDateFormat,
        timeFormat: session.tenantTimeFormat,
    };

    // #181 PR-H — open Compare for a row: fetch that snapshot's projection (the
    // `from` side) and diff it against the editor's live results (`to` = current).
    const handleCompare = useCallback(
        async (seq: number) => {
            if (!currentResults) return;
            setCompareSeq(seq);
            setCompareBusy(true);
            setCompareOpen(true);
            setCompareDiffs([]);
            try {
                const got = await versionHistory?.get(inspectionId, seq, reportId);
                if (!got?.ok || !got.data) throw new Error(got?.error ?? "snapshot has no projection");
                setCompareDiffs(
                    diffProjections(got.data.projection, compositeKeysOnly(currentResults)),
                );
            } catch (e) {
                console.error("Version compare load failed:", e);
                setCompareOpen(false);
                setCompareSeq(null);
            } finally {
                setCompareBusy(false);
            }
        },
        [versionHistory, inspectionId, reportId, currentResults],
    );

    // #181 PR-H — recover a single OLD scalar into the LIVE doc. The finding key
    // is the composite `unit:section:item`; `applyItemPatch` writes the scalar
    // CRDT field directly (one helper covers all 8 scalars). Live doc → DO persist.
    const { recoverField } = useCompareRecovery(doc);
    const handleRecoverField = useCallback(
        (findingKey: string, field: string, value: unknown) => {
            if (!recoverField(findingKey, field, value)) return;
            // Reflect the recovery: the recovered field now matches current, so it
            // drops out of the diff on the next compare. Recompute against live.
            if (currentResults) {
                // The live doc bind updates currentResults asynchronously; do a local
                // optimistic prune so the recovered row disappears immediately.
                setCompareDiffs((prev) => pruneRecoveredField(prev, findingKey, field));
            }
        },
        [recoverField, currentResults],
    );

    // A list answer for a report the panel no longer shows must not land:
    // its rows would offer restores against the newly addressed report.
    const loadToken = useRef(0);
    const loadSnapshots = useCallback(async () => {
        const token = ++loadToken.current;
        setLoadState("loading");
        try {
            const listed = await versionHistory?.list(inspectionId, reportId);
            if (token !== loadToken.current) return;
            if (!listed?.ok || !listed.data) throw new Error(listed?.error ?? "versions could not be read");
            setSnapshots(listed.data);
            setLoadState("ready");
        } catch (e) {
            if (token !== loadToken.current) return;
            console.error("Version history load failed:", e);
            setLoadState("error");
        }
    }, [versionHistory, inspectionId, reportId]);

    // Fetch the list each time the panel transitions to open.
    useEffect(() => {
        if (!open) return;
        // Reset transient state so a reopened panel starts clean.
        setConfirmSeq(null);
        setRestoreError(null);
        void loadSnapshots();
    }, [open, loadSnapshots]);

    async function handleSaveNow() {
        if (saving) return;
        setSaving(true);
        try {
            const captured = await versionHistory?.capture(inspectionId, reportId);
            if (!captured?.ok) throw new Error(captured?.error ?? "version was not captured");
            await loadSnapshots();
        } catch (e) {
            console.error("Capture version failed:", e);
            setLoadState("error");
        } finally {
            setSaving(false);
        }
    }

    async function handleConfirmRestore() {
        if (confirmSeq === null || restoring) return;
        setRestoring(true);
        setRestoreError(null);
        try {
            const restored = await versionHistory?.restore(inspectionId, confirmSeq, reportId);
            if (!restored?.ok) throw new Error(restored?.error || m.editor_collab_restore_failed());
            const restoredSeq = confirmSeq;
            setConfirmSeq(null);
            await loadSnapshots();
            onRestored?.(restoredSeq);
        } catch (e) {
            setRestoreError(e instanceof Error ? e.message : m.editor_collab_restore_failed());
        } finally {
            setRestoring(false);
        }
    }

    const saveAction = (
        <button
            type="button"
            // aria-disabled while saving: this sits inside an open Modal, where native disabled drops focus to <body>.
            {...pendingProps(saving, () => saveLatch(handleSaveNow))}
            className={`min-h-9 pointer-coarse:min-h-11 px-3 py-1.5 shrink-0 whitespace-nowrap rounded-md bg-ih-primary text-ih-fg-inverse text-[12px] font-bold hover:bg-ih-primary/85 inline-flex items-center justify-center gap-1.5 ${PENDING_CLASS}`}
        >
            {saving ? m.editor_collab_saving() : m.editor_collab_save_version_now()}
        </button>
    );

    return (
        <>
            <Modal open={open} onClose={onClose} title={m.editor_collab_version_history()} size="lg">
                <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                        <p className="min-w-[12rem] flex-1 text-[12px] text-ih-fg-3">
                            {m.editor_collab_history_desc()}
                        </p>
                        {saveAction}
                    </div>

                    {loadState === "loading" && (
                        <p className="py-6 text-center text-[13px] text-ih-fg-3">{m.editor_collab_loading_versions()}</p>
                    )}

                    {loadState === "error" && (
                        <div className="py-6 text-center space-y-2">
                            <p className="text-[13px] text-ih-bad-fg">{m.editor_collab_load_failed()}</p>
                            <button
                                type="button"
                                onClick={() => void loadSnapshots()}
                                className="h-8 px-3 rounded-md border border-ih-border text-[12px] font-semibold text-ih-fg-2 hover:bg-ih-bg-muted"
                            >
                                {m.editor_collab_try_again()}
                            </button>
                        </div>
                    )}

                    {loadState === "ready" && snapshots.length === 0 && (
                        <p className="py-6 text-center text-[13px] text-ih-fg-3">{m.editor_collab_no_versions()}</p>
                    )}

                    {loadState === "ready" && snapshots.length > 0 && (
                        <ul className="divide-y divide-ih-border rounded-lg border border-ih-border overflow-hidden">
                            {snapshots.map((snap) => (
                                <li
                                    key={snap.seq}
                                    className="flex items-center justify-between gap-3 px-3 py-2.5 bg-ih-bg-card"
                                >
                                    <div className="min-w-0">
                                        <div className="text-[13px] font-semibold text-ih-fg-1">
                                            {formatRelativeTime(snap.atMs, Date.now(), timeZone, fmt)}
                                        </div>
                                        <div className="text-[11px] text-ih-fg-3 truncate">
                                            {reasonLabel(snap.reason, snap.byUserId)}
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2 flex-shrink-0">
                                        {canCompare && (
                                            <button
                                                type="button"
                                                onClick={(e) => { returnFocus.rememberOpener(e.currentTarget); void handleCompare(snap.seq); }}
                                                className="h-8 px-3 rounded-md border border-ih-border text-[12px] font-semibold text-ih-fg-2 hover:bg-ih-bg-muted"
                                            >
                                                {m.editor_collab_compare()}
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setRestoreError(null);
                                                setConfirmSeq(snap.seq);
                                            }}
                                            className="h-8 px-3 rounded-md border border-ih-border text-[12px] font-semibold text-ih-fg-2 hover:bg-ih-bg-muted"
                                        >
                                            {m.editor_collab_restore()}
                                        </button>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </Modal>

            {/* Custom restore confirmation — NEVER window.confirm (repo rule). */}
            <Modal
                open={confirmSeq !== null}
                onClose={() => {
                    if (!restoring) setConfirmSeq(null);
                }}
                title={m.editor_collab_restore_confirm_title()}
                size="sm"
                footer={
                    <>
                        <button
                            type="button"
                            {...pendingProps(restoring, () => setConfirmSeq(null))}
                            className={`px-4 h-10 rounded-xl border border-ih-border text-sm font-semibold text-ih-fg-3 hover:bg-ih-bg-muted ${PENDING_CLASS}`}
                        >
                            {m.common_cancel()}
                        </button>
                        <button
                            type="button"
                            {...pendingProps(restoring, () => restoreLatch(handleConfirmRestore))}
                            className={`px-4 h-10 rounded-xl bg-ih-primary text-ih-fg-inverse text-sm font-semibold hover:bg-ih-primary/85 ${PENDING_CLASS}`}
                        >
                            {restoring ? m.editor_collab_restoring() : m.editor_collab_restore_version()}
                        </button>
                    </>
                }
            >
                <p className="text-[13px] text-ih-fg-2">
                    {m.editor_collab_restore_confirm_body()}
                </p>
                {restoreError && (
                    <p className="mt-3 text-[12px] text-ih-bad-fg">{restoreError}</p>
                )}
            </Modal>

            {/* #181 PR-H — Compare this snapshot against the CURRENT live state. */}
            <VersionCompare
                open={compareOpen}
                onClose={() => {
                    if (!compareBusy) {
                        setCompareOpen(false);
                        setCompareSeq(null);
                    }
                }}
                fromLabel={
                    compareSeq === null
                        ? m.editor_collab_selected_version()
                        : m.editor_collab_version_n({ seq: compareSeq })
                }
                toLabel={m.editor_collab_current()}
                diffs={compareDiffs}
                busy={compareBusy}
                // Single-value recovery requires the live doc; hide it otherwise.
                onRecoverField={doc ? handleRecoverField : undefined}
                onRestoreWhole={
                    compareSeq === null
                        ? undefined
                        : () => {
                              const seq = compareSeq;
                              returnFocus.markFromCompare();
                              setCompareOpen(false);
                              setCompareSeq(null);
                              setRestoreError(null);
                              setConfirmSeq(seq);
                          }
                }
            />
        </>
    );
}
