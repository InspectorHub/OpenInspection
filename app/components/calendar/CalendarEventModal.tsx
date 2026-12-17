import type { ComponentProps } from "react";
import { Link } from "react-router";
import { HubUiProvider, CalendarEventModal as HubCalendarEventModal } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

/**
 * Web adapter for the hub-ui calendar event dialog: this app renders the
 * open-inspection action as a real router link (long-press / open-in-new-tab
 * in a driveway); the package owns the dialog.
 */
export function CalendarEventModal(
  props: Omit<ComponentProps<typeof HubCalendarEventModal>, "onOpenInspection" | "renderInspectionLink">,
) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubCalendarEventModal
        {...props}
        renderInspectionLink={(href, className, onClick, label) => (
          <Link to={href} onClick={onClick} className={className}>
            {label}
          </Link>
        )}
      />
    </HubUiProvider>
  );
}
