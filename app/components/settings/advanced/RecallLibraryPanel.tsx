import { m } from "~/paraglide/messages";

/**
 * Admin view of the equipment recall library: both sources' sync state
 * (with the Open Government Licence – Canada attribution Health Canada
 * notices carry) and the workspace's not-a-match feedback, aggregated per
 * notice. Read-only — sync runs on its daily schedule; the manual trigger
 * stays an API operation for the standalone first-sync case.
 */

export interface RecallSourceState {
    source: string;
    attribution?: string | null;
    lastSuccessAt: string | null;
    recordCount: number;
    lastError: string | null;
    syncing: boolean;
    stale: boolean;
    feedbackCount: number;
}

export interface RecallFeedbackNotice {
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

function formatDate(iso: string): string {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? iso : date.toLocaleDateString();
}

function SourceRow({ state, label }: { state: RecallSourceState; label: string }) {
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
                        ? m.settings_recall_last_sync({ date: formatDate(state.lastSuccessAt) })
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
    return (
        <section className="bg-ih-bg-card rounded-lg border border-ih-border p-6 space-y-5">
            <h3 className="text-[11px] font-bold text-ih-fg-2 uppercase tracking-[0.2em]">
                {m.settings_recall_heading()}
            </h3>
            <p className="text-[13px] text-ih-fg-3">{m.settings_recall_desc()}</p>
            {!data ? (
                <p className="text-[13px] text-ih-fg-3">{m.settings_recall_unavailable()}</p>
            ) : (
                <>
                    <ul className="divide-y divide-ih-border">
                        <SourceRow state={data.cpsc} label={m.settings_recall_source_cpsc()} />
                        <SourceRow
                            state={data.healthCanada}
                            label={m.settings_recall_source_health_canada()}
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
                                                    date: formatDate(notice.lastDismissedAt),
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
