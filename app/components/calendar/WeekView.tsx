import type { ComponentProps } from "react";
import { HubUiProvider, WeekView as HubWeekView } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter: supplies the message dictionary; the package owns the surface. */
export function WeekView(props: ComponentProps<typeof HubWeekView>) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubWeekView {...props} />
    </HubUiProvider>
  );
}
