import { useState } from "react";
import { Card, Button, Modal } from "@inspectorhub/shared-ui";
import { BlockHeading } from "./BlockHeading";
import { formatInspectionDateTime, type InspectionDateTimeFormat } from "../format";
import type { HubSubmitPort } from "../types";
import { fromLocalInputValue, toLocalInputValue } from "./detail-helpers";
import { useHubMessages } from "../messages";

export interface TeamMember {
    id: string;
    name: string;
    email: string;
}

/**
 * When the inspection happens and who runs it.
 *
 * Both facts were read-only here and editable only from the report editor's
 * settings sheet, which is the wrong place twice over: they describe the order,
 * not the report, and the card that displayed them sent you somewhere else to
 * change them ("Reschedule in editor"). They are edited here now.
 *
 * The date field is `datetime-local`, not `date`. The settings sheet used a
 * date-only input whose BFF sanitizer stamped 09:00 onto whatever came back, so
 * saving an unrelated field on a 2 PM inspection silently moved it to the
 * morning. Keeping the time in the control is what stops that.
 */
export function ScheduleCard({
    inspectionId,
    date,
    inspectorId,
    inspectorName,
    members,
    membersStatus = "ready",
    onRequestMembers,
    onRetryMembers,
    displayTz,
    canEdit = true,
    dateTimeFormat,
    savePort,
}: {
    inspectionId: string;
    date: string | null;
    inspectorId: string | null;
    inspectorName: string | null;
    members: TeamMember[];
    /**
     * Whether `members` has arrived. The list loads when the editor is first
     * opened; until it is `ready` the picker and Save are off, because a picker
     * with no list to show reads as "no inspector" and saving would unassign the
     * one the inspection has. Defaults to ready for callers that already hold it.
     */
    membersStatus?: "idle" | "loading" | "ready" | "error";
    /** Called when the editor opens, so the list can start loading. */
    onRequestMembers?: () => void;
    onRetryMembers?: () => void;
    displayTz: string;
    /** False once an office user's window to change who, where and when has closed (the inspection has started). */
    canEdit?: boolean;
    /** The viewer's locale + date/time shape, supplied by the host. */
    dateTimeFormat: InspectionDateTimeFormat;
    /** #106 — the host's guarded submit: rescheduling moves the appointment and reassigns the inspector. */
    savePort: HubSubmitPort;
}) {
    const messages = useHubMessages();
    const fmt = dateTimeFormat;
    const [open, setOpen] = useState(false);
    const saving = savePort.submitting;

    const membersReady = membersStatus === "ready";
    const statusId = `hub-schedule-members-status-${inspectionId}`;

    const save = (form: HTMLFormElement) => {
        // Enter in the date field submits the form whatever the buttons say.
        if (!membersReady) return;
        const data = new FormData(form);
        const local = String(data.get("date") ?? "");
        const nextInspector = String(data.get("inspectorId") ?? "");
        const sent = savePort.submit({
            intent: "save-order",
            payload: JSON.stringify({
                // An emptied field means "leave the date alone" rather than
                // "unschedule": the PATCH schema has no null for `date`, and
                // pretending otherwise would swallow the save.
                ...(local ? { date: fromLocalInputValue(local) } : {}),
                inspectorId: nextInspector === "" ? null : nextInspector,
            }),
        });
        // Close only on a call the guard accepted.
        if (sent) setOpen(false);
    };

    const error = savePort.error;

    return (
        <Card className="p-5">
            <BlockHeading title={messages.inspections_hub_block_schedule()} />
            <p className="text-[15px] font-medium text-ih-fg-1">
                {date
                    ? formatInspectionDateTime(date, undefined, displayTz, fmt)
                    : messages.inspections_hub_schedule_unscheduled()}
            </p>
            {/* Labelled. An inspector's name is often just their email, and a
                bare email under a date reads as a contact on the job rather
                than the person running it — this card is the only place that
                fact appears, so it has to say what it is. */}
            <p className="text-[12px] text-ih-fg-3 mt-1 mb-4">
                {inspectorName
                    ? messages.inspections_hub_schedule_inspector_named({ name: inspectorName })
                    : messages.inspections_hub_schedule_inspector_none()}
            </p>
            {error && <p className="text-[12px] text-ih-bad-fg mb-2">{error}</p>}
            {canEdit && (
                <Button variant="secondary" size="sm" onClick={() => { setOpen(true); onRequestMembers?.(); }} pending={saving}>
                    {messages.inspections_hub_schedule_edit()}
                </Button>
            )}

            <Modal open={open && canEdit} onClose={() => setOpen(false)} title={messages.inspections_hub_schedule_edit()}>
                <form
                    id={`schedule-form-${inspectionId}`}
                    onSubmit={(e) => {
                        e.preventDefault();
                        save(e.currentTarget);
                    }}
                    className="space-y-4"
                >
                    <label className="block">
                        <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-ih-fg-3">
                            {messages.inspections_hub_schedule_field_datetime()}
                        </span>
                        <input
                            type="datetime-local"
                            name="date"
                            lang="en"
                            defaultValue={toLocalInputValue(date)}
                            className="mt-1 w-full h-10 px-3 rounded-md border border-ih-border bg-ih-bg-card text-ih-fg-1 text-[16px] font-medium focus:border-ih-primary focus:shadow-ih-focus outline-none"
                            data-testid="hub-schedule-date"
                        />
                    </label>
                    <label className="block">
                        <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-ih-fg-3">
                            {messages.inspections_hub_schedule_field_inspector()}
                        </span>
                        <select
                            // Remounts when the list arrives, so the current inspector is
                            // selected from the real options rather than carried over.
                            key={membersReady ? "ready" : "pending"}
                            name="inspectorId"
                            defaultValue={inspectorId ?? ""}
                            disabled={!membersReady}
                            aria-describedby={membersReady ? undefined : statusId}
                            className="mt-1 w-full h-10 px-3 rounded-md border border-ih-border bg-ih-bg-card text-ih-fg-1 text-[16px] font-medium focus:border-ih-primary focus:shadow-ih-focus outline-none disabled:opacity-60"
                            data-testid="hub-schedule-inspector"
                        >
                            <option value="">{messages.inspections_hub_schedule_inspector_unassigned()}</option>
                            {membersReady
                                ? members.map((u) => (
                                    <option key={u.id} value={u.id}>
                                        {u.name || u.email}
                                    </option>
                                ))
                                : null}
                            {/* The current inspector stays selectable when the list lacks them
                                (a deactivated user, or the list not in yet), or saving would
                                silently unassign them. */}
                            {inspectorId && !(membersReady && members.some((u) => u.id === inspectorId)) && (
                                <option value={inspectorId}>{inspectorName ?? inspectorId}</option>
                            )}
                        </select>
                    </label>
                    <div id={statusId} role="status" aria-live="polite" className="text-[12px]" data-testid="hub-schedule-members-status">
                        {!membersReady && (membersStatus === "error" ? (
                            <span className="flex items-center gap-2">
                                <span className="text-ih-bad-fg">{messages.inspections_hub_pickers_error()}</span>
                                <Button variant="secondary" size="sm" type="button" onClick={() => onRetryMembers?.()}>
                                    {messages.inspections_hub_pickers_retry()}
                                </Button>
                            </span>
                        ) : (
                            <span className="text-ih-fg-3">{messages.common_loading()}</span>
                        ))}
                    </div>
                    <div className="flex items-center justify-end gap-2 pt-1">
                        <Button variant="secondary" size="sm" type="button" onClick={() => setOpen(false)}>
                            {messages.common_cancel()}
                        </Button>
                        <Button variant="primary" size="sm" type="submit" pending={saving} disabled={!membersReady}>
                            {messages.common_save()}
                        </Button>
                    </div>
                </form>
            </Modal>
        </Card>
    );
}
