import { useState } from "react";
import { Card, Pill, pendingProps, PENDING_CLASS } from "@inspectorhub/shared-ui";
import { BlockHeading } from "./BlockHeading";
import { ConfirmDialog } from "../ConfirmDialog";
import type { HubSubmitPort } from "../types";
import { useHubMessages, type HubMessages } from "../messages";

/**
 * Mirrors the `reports` entry of `InspectionHubSchema`. Kept as a named export
 * so the route's payload interface points at THIS rather than repeating the
 * shape — a second hand-written copy of a payload is how `invoice.payUrl` went
 * missing on the frontend for a release.
 */
export interface ReportRow {
    id: string;
    kind: "primary" | "ancillary";
    title: string;
    status: string;
    publishedAt: string | null;
    /** A published report open for editing again; clients still read its latest published version. */
    editingAgain: boolean;
    versionCount: number;
    /** The "vN" a reader means: the highest signed version number (version numbers have gaps across reports). */
    latestVersionNumber: number | null;
    hasContent: boolean;
    /**
     * Whether the inspector has written the report-level narrative — the FLAG,
     * not the prose. The text is unbounded free text and arrives from the
     * per-report narrative endpoint an editor opens; a list payload carries
     * only the boolean, for the same reason `hasContent` is a boolean rather
     * than the findings map.
     */
    hasNarrative: boolean;
    canDelete: boolean;
    deleteBlockedReason: "primary" | "published" | null;
    /**
     * #23 — the courtesy translation's state for this deliverable.
     *
     * `withheld` is the one that matters and the one that was completely
     * silent: a report edited and republished stops showing its translation by
     * design, nobody was told, and the first signal was a client asking where
     * the Spanish went. Absent while the state has not been read yet.
     */
    translationState?: "none" | "live" | "withheld";
}

/**
 * The order's deliverables.
 *
 * One order, several reports: a standard inspection publishes today and the
 * radon report publishes on Thursday, each with its own document, its own
 * signature chain and its own notification. Until this card existed the page
 * showed a single report status pill derived from the inspection row, so an
 * order carrying three documents looked exactly like an order carrying one.
 *
 * `canDelete` is READ, never re-derived. The rule lives in one function on the
 * server (`reportDeleteBlock`) which the DELETE endpoint also enforces, so this
 * card cannot offer an action the API refuses — and the disabled control states
 * the reason rather than failing silently when clicked.
 */
export function ReportsCard({
    reports,
    canManage,
    formatDate,
    translationEnabled = false,
    submitPort,
}: {
    reports: ReportRow[];
    canManage: boolean;
    formatDate: (iso: string) => string;
    /**
     * #23 — whether this workspace may PRODUCE a translation.
     *
     * Gates REGENERATE only. Removal stays offered while it is off, because
     * cleaning up after switching the feature off is exactly when it is needed.
     */
    translationEnabled?: boolean;
    /**
     * #69 — where to read what clients asked for after these reports went out,
     * or null while the order is unpublished.
     *
     * A HREF, not a boolean: publication is the order-wide `reportStatus`, and
     * this card only knows each deliverable's own `publishedAt`. Re-deriving
     * the rule from those would give a second, subtly different answer to
     * "is this order published" — so the route decides and this card renders.
     */
    /** #106 — deleting a report is irreversible; it goes through the host's guard. */
    submitPort: HubSubmitPort;
}) {
    const messages = useHubMessages();
    const busy = submitPort.submitting;
    const [deleting, setDeleting] = useState<ReportRow | null>(null);
    // Both translation actions cost or destroy, so both confirm — a custom
    // modal, never window.confirm.
    const [regenerating, setRegenerating] = useState<ReportRow | null>(null);
    const [removingTranslation, setRemovingTranslation] = useState<ReportRow | null>(null);

    const error = submitPort.error;

    return (
        <Card className="p-5">
            <BlockHeading title={messages.inspections_hub_block_reports()} />

            {reports.length === 0 ? (
                <p className="text-[12px] text-ih-fg-3">{messages.inspections_hub_reports_empty()}</p>
            ) : (
                <ul className="divide-y divide-ih-border" data-testid="hub-reports-list">
                    {reports.map((report) => {
                        const published = report.publishedAt;
                        return (
                            <li
                                key={report.id}
                                className="flex items-start justify-between gap-3 py-2 text-[13px]"
                                data-testid="hub-report-row"
                            >
                                <span className="min-w-0">
                                    <span className="flex items-center gap-2 flex-wrap">
                                        <span className="text-ih-fg-1 font-medium truncate">{report.title}</span>
                                        {report.kind === "primary" && (
                                            <Pill tone="neutral">{messages.inspections_hub_reports_primary()}</Pill>
                                        )}
                                        <Pill tone={published ? "sat" : "monitor"}>
                                            {published
                                                ? messages.inspections_hub_reports_status_published()
                                                : messages.inspections_hub_reports_status_in_progress()}
                                        </Pill>
                                        {report.editingAgain && <Pill tone="warning">{messages.inspections_hub_reports_unpublished_edits()}</Pill>}
                                    </span>
                                    <TranslationState
                                        report={report}
                                        translationEnabled={translationEnabled}
                                        canManage={canManage}
                                        busy={busy}
                                        onRegenerate={() => setRegenerating(report)}
                                        onRemove={() => setRemovingTranslation(report)}
                                    />
                                    <span className="mt-0.5 block text-[11px] text-ih-fg-3">
                                        {published && messages.inspections_hub_reports_published_on({ date: formatDate(published) })}
                                        {published && report.versionCount > 0 && " · "}
                                        {report.versionCount === 1 && messages.inspections_hub_reports_versions_one()}
                                        {report.versionCount > 1
                                            && messages.inspections_hub_reports_versions_other({ count: report.versionCount })}
                                    </span>
                                    {/* What is still outstanding on this deliverable.
                                        Spoken only when the narrative is MISSING and only
                                        before publication: a badge on every finished row is
                                        noise, and after delivery an unwritten narrative has
                                        stopped being a to-do. The cue shows the gap rather
                                        than a tick, because the gap is the actionable
                                        half. */}
                                    {!published && !report.hasNarrative && (
                                        <span className="mt-0.5 block text-[11px] text-ih-watch-fg">
                                            {messages.inspections_hub_reports_no_narrative()}
                                        </span>
                                    )}
                                </span>

                                {canManage && (
                                    <button
                                        type="button"
                                        // Only the in-flight part is aria-disabled: the confirm dialog
                                        // closes in the batch that sets busy and returns focus here.
                                        {...pendingProps(busy, () => setDeleting(report))}
                                        disabled={!report.canDelete}
                                        // Disabled controls give no title on hover in every
                                        // browser, so the reason also rides `aria-label` —
                                        // a greyed-out button that will not say why is the
                                        // silent no-op this card exists to avoid.
                                        title={blockedReason(messages, report) ?? undefined}
                                        aria-label={blockedReason(messages, report) ?? undefined}
                                        className={`shrink-0 text-[12px] font-bold text-ih-fg-3 enabled:hover:text-ih-bad-fg enabled:hover:underline disabled:opacity-40 disabled:cursor-not-allowed ${PENDING_CLASS}`}
                                    >
                                        {messages.inspections_hub_reports_delete()}
                                    </button>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}

            {error && <p className="text-[12px] text-ih-bad-fg mt-3">{error}</p>}


            {/* Names the report AND what is destroyed with it. A report is not a
                row: it carries the content somebody filled in and its own
                editing history, and none of it comes back. */}
            {/* Spends money on the workspace's own provider. Says so.
                ⚠️ `confirmLabel` is NOT optional here in practice: ConfirmDialog
                defaults it to "Delete", which on a regenerate dialog tells the
                inspector the opposite of what the button does. Caught in the
                browser, not by a test — every assertion about this dialog was
                about its title and body. */}
            <ConfirmDialog
                open={!!regenerating}
                title={messages.courtesy_translation_regenerate_confirm_title()}
                message={messages.courtesy_translation_regenerate_confirm_body()}
                confirmLabel={messages.courtesy_translation_regenerate()}
                tone="default"
                busy={busy}
                onCancel={() => setRegenerating(null)}
                onConfirm={() => {
                    if (!regenerating) return;
                    if (submitPort.submit(
                        { intent: "report-translation", action: "regenerate", reportId: regenerating.id },
                    )) setRegenerating(null);
                }}
            />

            {/* Takes something away from everyone holding a link. Says so. */}
            <ConfirmDialog
                open={!!removingTranslation}
                title={messages.courtesy_translation_remove_confirm_title()}
                message={messages.courtesy_translation_remove_confirm_body()}
                confirmLabel={messages.courtesy_translation_remove()}
                busy={busy}
                onCancel={() => setRemovingTranslation(null)}
                onConfirm={() => {
                    if (!removingTranslation) return;
                    if (submitPort.submit(
                        { intent: "report-translation", action: "remove", reportId: removingTranslation.id },
                    )) setRemovingTranslation(null);
                }}
            />

            <ConfirmDialog
                open={!!deleting}
                title={messages.inspections_hub_reports_delete_title()}
                message={
                    deleting?.hasContent
                        ? messages.inspections_hub_reports_delete_filled({ name: deleting.title })
                        : messages.inspections_hub_reports_delete_empty({ name: deleting?.title ?? "" })
                }
                busy={busy}
                onCancel={() => setDeleting(null)}
                onConfirm={() => {
                    if (!deleting) return;
                    // Keep the confirmation open when the guard refuses — closing
                    // it would say the report had been deleted.
                    if (submitPort.submit({ intent: "report-delete", reportId: deleting.id })) {
                        setDeleting(null);
                    }
                }}
            />
        </Card>
    );
}

function blockedReason(messages: HubMessages, report: ReportRow): string | null {
    if (report.deleteBlockedReason === "primary") return messages.inspections_hub_reports_blocked_primary();
    if (report.deleteBlockedReason === "published") return messages.inspections_hub_reports_blocked_published();
    return null;
}

/**
 * The translation state for one deliverable, and the two actions on it.
 *
 * Renders NOTHING when there is no state to show and nothing to offer — an
 * unpublished report with no translation and a workspace with the feature off
 * has no business carrying a row of disabled controls.
 *
 * The withheld state NAMES THE REPAIR rather than only the fact. "Withheld" on
 * its own tells an inspector something is wrong and not what to do about it,
 * and the thing to do is one button away.
 */
function TranslationState({
    report,
    translationEnabled,
    canManage,
    busy,
    onRegenerate,
    onRemove,
}: {
    report: ReportRow;
    translationEnabled: boolean;
    canManage: boolean;
    busy: boolean;
    onRegenerate: () => void;
    onRemove: () => void;
}) {
    const messages = useHubMessages();
    const state = report.translationState;
    if (!state) return null;
    if (state === "none" && !translationEnabled) return null;

    return (
        <span className="mt-1 flex items-center gap-2 flex-wrap" data-testid="hub-report-translation">
            <Pill tone={state === "live" ? "sat" : state === "withheld" ? "monitor" : "neutral"}>
                {state === "live"
                    ? messages.courtesy_translation_state_live()
                    : state === "withheld"
                        ? messages.courtesy_translation_state_withheld()
                        : messages.courtesy_translation_state_none()}
            </Pill>
            {state === "withheld" && (
                <span className="text-[11px] text-ih-fg-3">
                    {messages.courtesy_translation_state_withheld_why()}
                </span>
            )}
            {canManage && translationEnabled && (
                <button
                    type="button"
                    {...pendingProps(busy, onRegenerate)}
                    className={`text-[12px] font-bold text-ih-fg-3 enabled:hover:text-ih-fg-1 enabled:hover:underline disabled:opacity-40 disabled:cursor-not-allowed ${PENDING_CLASS}`}
                >
                    {messages.courtesy_translation_regenerate()}
                </button>
            )}
            {/* Offered even when production is switched off — see the prop. */}
            {canManage && state !== "none" && (
                <button
                    type="button"
                    {...pendingProps(busy, onRemove)}
                    className={`text-[12px] font-bold text-ih-fg-3 enabled:hover:text-ih-bad-fg enabled:hover:underline disabled:opacity-40 disabled:cursor-not-allowed ${PENDING_CLASS}`}
                >
                    {messages.courtesy_translation_remove()}
                </button>
            )}
        </span>
    );
}
