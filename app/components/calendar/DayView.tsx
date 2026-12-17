import type { ComponentProps } from "react";
import { HubUiProvider, DayView as HubDayView } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter: supplies the message dictionary; the package owns the surface. */
export function DayView(props: ComponentProps<typeof HubDayView>) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubDayView {...props} />
    </HubUiProvider>
  );
}
