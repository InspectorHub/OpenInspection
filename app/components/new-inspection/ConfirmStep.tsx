import type { ComponentProps } from "react";
import { Link } from "react-router";
import { HubUiProvider, ConfirmStep as HubConfirmStep } from "@core/hub-ui";
import { FindATimeLauncher } from "./FindATimeLauncher";
import { useDisplayLocale } from "~/hooks/useSessionContext";
import { hubMessages } from "~/components/hub-ui-messages";

/**
 * Web adapter for the hub-ui confirm step: this app supplies the display
 * locale, the find-a-time control and the conflict link; the package owns
 * the step.
 */
export function ConfirmStep({
  conflictFetcher,
  holidayFetcher,
  ...props
}: Omit<
  ComponentProps<typeof HubConfirmStep>,
  "conflicts" | "holiday" | "locale" | "renderConflictLink" | "onOpenConflict" | "findATime"
> & {
  conflictFetcher: { data?: { conflicts: ComponentProps<typeof HubConfirmStep>["conflicts"] } };
  holidayFetcher: { data?: ComponentProps<typeof HubConfirmStep>["holiday"] };
}) {
  const locale = useDisplayLocale();
  return (
    <HubUiProvider messages={hubMessages}>
      <HubConfirmStep
        {...props}
        conflicts={conflictFetcher.data?.conflicts}
        holiday={holidayFetcher.data}
        locale={locale}
        renderConflictLink={(conflict, className) => (
          <Link to={`/inspections/${conflict.inspectionId}`} className={className}>
            {conflict.propertyAddress}
          </Link>
        )}
        findATime={(onPick) => (
          <FindATimeLauncher date={props.date} teamMembers={props.teamMembers} onPick={onPick} />
        )}
      />
    </HubUiProvider>
  );
}
