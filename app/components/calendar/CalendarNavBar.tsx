import type { ComponentProps } from "react";
import { HubUiProvider, CalendarNavBar as HubCalendarNavBar } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter: supplies the message dictionary; the package owns the surface. */
export function CalendarNavBar(props: ComponentProps<typeof HubCalendarNavBar>) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubCalendarNavBar {...props} />
    </HubUiProvider>
  );
}
