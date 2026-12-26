import { formatPriceCents, type WizardStepId } from "./wizard-steps";
import type { NewInspectionSummary } from "./wizard-review";
import { formatInspectionDateTime, type InspectionDateTimeFormat } from "../format";
import { useHubMessages } from "../messages";

/**
 * What pressing Create will produce, stated while it is still being decided.
 *
 * This was the bottom half of the last step, which made it a thing you read once,
 * at the end — and its rows were plain text, so correcting a wrong template meant
 * pressing Back three times and knowing which step owned it. Here it is a column
 * beside the form for the whole flow, and every row is the way to the step that
 * decides it. The page has the width; this is what to spend it on.
 *
 * Rows with no answer are omitted rather than shown blank: People and Services
 * are legal skips, and "Client: —" reads like a field someone forgot.
 */
function ReviewRow({
    label,
    value,
    step,
    onJump,
    isCurrent,
    tone,
}: {
    label: string;
    value: string;
    /** The step that owns this answer. */
    step: WizardStepId;
    onJump: (step: WizardStepId) => void;
    isCurrent: boolean;
    /**
     * A warning state, not a value: a blocked date or an overlap is read as
     * "the answer is wrong", not as "the answer is this". The tone colours
     * the value only — the row stays a jump target like every other row.
     */
    tone?: "danger" | "warn";
}) {
    return (
        <button
            type="button"
            onClick={() => onJump(step)}
            aria-current={isCurrent ? "step" : undefined}
            className="w-full flex items-start justify-between gap-3 py-2 text-left group hover:bg-ih-bg-card px-2 -mx-2 rounded"
        >
            <span className="text-[12px] text-ih-fg-3 shrink-0">{label}</span>
            <span
                className={`text-[12px] text-right group-hover:text-ih-primary-text ${
                    tone === "danger" ? "text-ih-bad-fg font-bold" : tone === "warn" ? "text-ih-watch-fg font-bold" : "text-ih-fg-1"
                }`}
            >
                {value}
            </span>
        </button>
    );
}

export function ReviewPanel({
    summary,
    scheduledIso,
    timeZone,
    currentStep,
    viewerCanInspect = true,
    holidayEffect = "none",
    holidayName = null,
    conflictCount = 0,
    servicesEmpty = false,
    servicesTotalVisible = false,
    onJump,
    dateTimeFormat,
}: {
    summary: NewInspectionSummary;
    /** Null until a date is set — an unscheduled inspection has no "when" to state. */
    scheduledIso: string | null;
    timeZone: string;
    currentStep: WizardStepId;
    /** False for a viewer who is never the inspector (office staff): no inspector chosen reads as unassigned, not as "You". */
    viewerCanInspect?: boolean;
    /**
     * #503 — the schedule state for the chosen date, surfaced here from step 1
     * instead of only on the Confirm step: a holiday block used to stop the
     * inspector at Confirm, after Property/People/Services were done, and an
     * overlap was advisory-only there. "none" when no check has run yet.
     */
    holidayEffect?: "none" | "block" | "advisory";
    holidayName?: string | null;
    /** Overlapping inspections for the chosen slot (advisory, never blocking). */
    conflictCount?: number;
    /**
     * A service catalogue exists and none is selected. Empty is allowed, but
     * it is stated as a warning row rather than omitted, so Create is never
     * pressed over a $0.00 nobody noticed. `servicesTotalVisible` adds the
     * $0.00 only for viewers who may see prices.
     */
    servicesEmpty?: boolean;
    servicesTotalVisible?: boolean;
    onJump: (step: WizardStepId) => void;
    /** The viewer's locale + date/time shape, supplied by the host. */
    dateTimeFormat: InspectionDateTimeFormat;
}) {
    const messages = useHubMessages();
    const fmt = dateTimeFormat;
    const row = (step: WizardStepId) => ({ step, onJump, isCurrent: currentStep === step });

    return (
        <aside className="rounded-xl border border-ih-border bg-ih-bg-muted p-4 lg:sticky lg:top-4">
            <p className="text-[12px] font-bold text-ih-fg-3 uppercase tracking-wide mb-1">
                {messages.newinsp_review_heading()}
            </p>
            <div className="divide-y divide-ih-border">
                {summary.address ? (
                    <ReviewRow label={messages.newinsp_review_address()} value={summary.address} {...row("property")} />
                ) : null}
                {summary.template && (
                    <ReviewRow label={messages.newinsp_review_template()} value={summary.template} {...row("property")} />
                )}
                {scheduledIso && (
                    <ReviewRow
                        label={messages.newinsp_review_when()}
                        value={formatInspectionDateTime(scheduledIso, undefined, timeZone, fmt)}
                        {...row("confirm")}
                    />
                )}
                {/* #503 — the date defaults to today, so the "when" above is
                    visible from step 1; what was invisible until Confirm was
                    whether that when is even bookable. A block or an overlap
                    is stated here, beside every step, and jumps to the step
                    that can change the date. */}
                {holidayEffect === "block" && (
                    <ReviewRow
                        label={messages.newinsp_review_blocked_label()}
                        value={
                            holidayName
                                ? messages.newinsp_review_blocked_value({ name: holidayName })
                                : messages.newinsp_review_blocked_generic()
                        }
                        tone="danger"
                        {...row("confirm")}
                    />
                )}
                {holidayEffect === "advisory" && holidayName && (
                    <ReviewRow
                        label={messages.newinsp_review_holiday_label()}
                        value={holidayName}
                        tone="warn"
                        {...row("confirm")}
                    />
                )}
                {conflictCount > 0 && (
                    <ReviewRow
                        label={messages.newinsp_review_conflict_label()}
                        value={
                            conflictCount === 1
                                ? messages.newinsp_review_conflict_one()
                                : messages.newinsp_review_conflict_many({ count: conflictCount })
                        }
                        tone="warn"
                        {...row("confirm")}
                    />
                )}
                {summary.client && (
                    <ReviewRow label={messages.newinsp_review_client()} value={summary.client} {...row("people")} />
                )}
                {summary.agent && (
                    <ReviewRow label={messages.newinsp_review_agent()} value={summary.agent} {...row("people")} />
                )}
                {servicesEmpty && !summary.services && (
                    <ReviewRow
                        label={messages.newinsp_review_services()}
                        value={servicesTotalVisible
                            ? `${messages.newinsp_review_services_none()} · ${formatPriceCents(0)}`
                            : messages.newinsp_review_services_none()}
                        tone="warn"
                        {...row("services")}
                    />
                )}
                {summary.services && (
                    <ReviewRow
                        label={messages.newinsp_review_services()}
                        value={summary.services.totalCents === null
                            ? summary.services.names.join(", ")
                            : `${summary.services.names.join(", ")} · ${formatPriceCents(summary.services.totalCents)}`}
                        {...row("services")}
                    />
                )}
                <ReviewRow
                    label={messages.newinsp_review_assignee()}
                    value={summary.assignee ?? (viewerCanInspect ? messages.newinsp_review_assignee_you() : messages.newinsp_review_assignee_none())}
                    {...row("confirm")}
                />
            </div>
            {/* Before anything has been entered, the panel is a heading over one
                row — say what it is for instead of looking broken. */}
            {!summary.address && !summary.template && !summary.client && !summary.services && !servicesEmpty && (
                <p className="mt-2 text-[12px] text-ih-fg-2">{messages.newinsp_review_empty_hint()}</p>
            )}
        </aside>
    );
}
