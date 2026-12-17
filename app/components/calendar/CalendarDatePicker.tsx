import type { ComponentProps } from "react";
import { HubUiProvider, CalendarDatePicker as HubCalendarDatePicker } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter: supplies the message dictionary; the package owns the surface. */
export function CalendarDatePicker(props: ComponentProps<typeof HubCalendarDatePicker>) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubCalendarDatePicker {...props} />
    </HubUiProvider>
  );
}
