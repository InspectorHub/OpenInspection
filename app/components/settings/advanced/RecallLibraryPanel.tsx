import { m } from "~/paraglide/messages";
import { useChromeDateTimeFormat, useDisplayTimeZone } from "~/hooks/useSessionContext";
import {
    formatShapedDate, type InspectionDateTimeFormat,
} from "@core/field-ui/shared/format-date";

/**
 * Admin view of the equipment recall library: both sources' sync state
 * (with the Open Government Licence – Canada attribution Health Canada
 * notices carry) and the workspace's not-a-match feedback, aggregated per
 * notice. Read-only — sync runs on its daily schedule; the manual trigger
 * stays an API operation for the standalone first-sync case.
 */

interface RecallSourceState {
    source: string;
    attribution?: string | null;
    lastSuccessAt: string | null;
    recordCount: number;
    lastError: string | null;
    syncing: boolean;
    stale: boolean;
    feedbackCount: number;
}

interface RecallFeedbackNotice {
    recallId: string;
    source: string;
    title: string | null;
    dismissals: number;
    models: string[];
    lastDismissedAt: string;
}

export interface RecallLibraryData {
    cpsc: RecallSourceState;
    healthCanada: RecallSourceState;
    feedback: RecallFeedbackNotice[];
}

/** Chrome resolution (#270), like ConnectionTestStatus: the admin's own
 *  zone and date shape, never the browser's locale. */
interface Display { timeZone: string; fmt: InspectionDateTimeFormat }

function formatDate(iso: string, display: Display): string {
    const ms = Date.parse(iso);
    return Number.isNaN(ms) ? iso : formatShapedDate(ms, display.timeZone, display.fmt);
}

function SourceRow({ state, label, display }: { state: RecallSourceState; label: string; display: Display }) {
    return (
        <li className="py-3">
            <div className="flex flex-wrap items-baseline gap-x-3">
                <span className="text-[13px] font-bold text-ih-fg-1">{label}</span>
                <span className="text-[12px] text-ih-fg-3">
                    {state.recordCount === 1
                        ? m.settings_recall_records_one({ count: state.recordCount })
                        : m.settings_recall_records_other({ count: state.recordCount })}
                </span>
                <span className="text-[12px] text-ih-fg-3">
                    {state.lastSuccessAt
                        ? m.settings_recall_last_sync({ date: formatDate(state.lastSuccessAt, display) })
                        : m.settings_recall_never_synced()}
                </span>
                {state.syncing && (
                    <span className="text-[12px] text-ih-fg-3">{m.settings_recall_syncing()}</span>
                )}
                {state.stale && state.lastSuccessAt && (
                    <span className="text-[12px] font-bold text-ih-watch-fg">
                        {m.settings_recall_stale()}
                    </span>
                )}
            </div>
            {state.lastError && (
                <p className="mt-1 text-[12px] text-ih-bad-fg">
                    {m.settings_recall_last_error({ error: state.lastError })}
                </p>
            )}
            {state.attribution && (
                <p className="mt-1 text-[12px] text-ih-fg-3">{state.attribution}</p>
            )}
        </li>
    );
}

export function RecallLibraryPanel({ data }: { data: RecallLibraryData | null }) {
    const display: Display = { timeZone: useDisplayTimeZone(), fmt: useChromeDateTimeFormat() };
    return (
        <section className="bg-ih-bg-card rounded-ih-card border border-ih-border p-6 space-y-5">
            <h3 className="text-[11px] font-bold text-ih-fg-2 uppercase tracking-[0.2em]">
                {m.settings_recall_heading()}
            </h3>
            <p className="text-[13px] text-ih-fg-3">{m.settings_recall_desc()}</p>
            {!data ? (
                <p className="text-[13px] text-ih-fg-3">{m.settings_recall_unavailable()}</p>
            ) : (
                <>
                    <ul className="divide-y divide-ih-border">
                        <SourceRow state={data.cpsc} label={m.settings_recall_source_cpsc()} display={display} />
                        <SourceRow
                            state={data.healthCanada}
                            label={m.settings_recall_source_health_canada()}
                            display={display}
                        />
                    </ul>
                    <div>
                        <h4 className="text-[11px] font-bold text-ih-fg-2 uppercase tracking-[0.2em]">
                            {m.settings_recall_feedback_heading()}
                        </h4>
                        {data.feedback.length === 0 ? (
                            <p className="mt-2 text-[13px] text-ih-fg-3">
                                {m.settings_recall_feedback_none()}
                            </p>
                        ) : (
                            <ul className="mt-2 divide-y divide-ih-border">
                                {data.feedback.map((notice) => (
                                    <li key={notice.recallId} className="py-3">
                                        <div className="flex flex-wrap items-baseline gap-x-3">
                                            <span className="text-[13px] font-bold text-ih-fg-1">
                                                {notice.title ?? notice.recallId}
                                            </span>
                                            <span className="text-[12px] text-ih-fg-3">
                                                {notice.dismissals === 1
                                                    ? m.settings_recall_feedback_dismissals_one({
                                                        count: notice.dismissals,
                                                    })
                                                    : m.settings_recall_feedback_dismissals_other({
                                                        count: notice.dismissals,
                                                    })}
                                            </span>
                                            <span className="text-[12px] text-ih-fg-3">
                                                {m.settings_recall_feedback_last({
                                                    date: formatDate(notice.lastDismissedAt, display),
                                                })}
                                            </span>
                                        </div>
                                        {notice.models.length > 0 && (
                                            <p className="mt-1 text-[12px] text-ih-fg-3">
                                                {m.settings_recall_feedback_models({
                                                    models: notice.models.join(", "),
                                                })}
                                            </p>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </>
            )}
        </section>
    );
}
