import type { ReactNode } from "react";
import type { WizardTeamMember } from "./wizard-types";
import { ScheduleStep } from "./ScheduleStep";
import { TeamStep } from "./TeamStep";
import { useHubMessages } from "../messages";
import type { HolidayCheck, ScheduleConflict } from "./useWizardSchedule";


/**
 * The wizard's final step.
 *
 * Schedule and Team were a step each, and each held exactly one decision — a
 * date, and a two-way radio. Whichever came last was where "Create" lived, so
 * the wizard's last screen showed one field and no statement of what pressing
 * Create would produce. Both controls live here now.
 *
 * The review that used to sit under them moved out to `ReviewPanel`, beside the
 * form for every step: read once at the end it could only catch a mistake after
 * the fact, and its rows are now the way back to the step that owns them.
 */
export function ConfirmStep({
    createError,
    date,
    setDate,
    time,
    setTime,
    timeZone,
    timeZoneDeclared,
    timeZoneSettingsHref,
    conflicts,
    holiday,
    locale,
    renderConflictLink,
    onOpenConflict,
    findATime,
    showTeam,
    soloMode,
    setSoloMode,
    inspectorId,
    setInspectorId,
    teamMembers,
}: {
    /** #482 — a failed create keeps the wizard open and reports here instead
     *  of closing and discarding the form. Null when no create has failed. */
    createError?: string | null;
    date: string;
    setDate: (v: string) => void;
    time: string;
    setTime: (v: string) => void;
    timeZone: string;
    timeZoneDeclared?: boolean;
    timeZoneSettingsHref?: string;
    conflicts?: ScheduleConflict[];
    holiday?: HolidayCheck;
    locale: string;
    renderConflictLink?: (conflict: ScheduleConflict, className: string) => ReactNode;
    onOpenConflict?: (conflict: ScheduleConflict) => void;
    /**
     * The host's "find a time" control, rendered beside the Schedule heading.
     * It receives the pick handler that writes date, time and (when
     * unambiguous) inspector at once. Omitted: no control.
     */
    findATime?: (onPick: (pick: { date: string; time: string; inspectorId: string | null }) => void) => ReactNode;
    /** False in a solo workspace — there is nobody to assign to, so the control is not offered. */
    showTeam: boolean;
    soloMode: boolean;
    setSoloMode: (v: boolean) => void;
    inspectorId: string;
    setInspectorId: (v: string) => void;
    teamMembers: WizardTeamMember[];
}) {
    const messages = useHubMessages();
    return (
        <div className="space-y-5">
            {createError && (
                <p role="alert" className="rounded-md bg-ih-bad-bg px-3 py-2.5 text-ih-bad-fg">
                    {createError}
                </p>
            )}
            <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                    <p className="text-[12px] font-bold text-ih-fg-3 uppercase tracking-wide">
                        {messages.new_inspection_step_schedule()}
                    </p>
                    {/* The picker below asks "when do you want it"; this asks
                        "when could it actually happen". It lives here because a
                        chosen slot writes THREE of this step's fields at once. */}
                    {findATime?.((pick) => {
                        setDate(pick.date);
                        setTime(pick.time);
                        if (pick.inspectorId) {
                            setInspectorId(pick.inspectorId);
                            setSoloMode(false);
                        }
                    })}
                </div>
                <ScheduleStep
                    date={date}
                    setDate={setDate}
                    time={time}
                    setTime={setTime}
                    conflicts={conflicts}
                    holiday={holiday}
                    locale={locale}
                    renderConflictLink={renderConflictLink}
                    onOpenConflict={onOpenConflict}
                    timeZone={timeZone}
                    timeZoneDeclared={timeZoneDeclared}
                    timeZoneSettingsHref={timeZoneSettingsHref}
                />
            </section>

            {showTeam && (
                <section className="space-y-3">
                    <p className="text-[12px] font-bold text-ih-fg-3 uppercase tracking-wide">
                        {messages.new_inspection_step_team()}
                    </p>
                    <TeamStep
                        soloMode={soloMode}
                        setSoloMode={setSoloMode}
                        inspectorId={inspectorId}
                        setInspectorId={setInspectorId}
                        teamMembers={teamMembers}
                    />
                </section>
            )}

        </div>
    );
}
