import type { ComponentProps } from "react";
import { HubUiProvider, MonthView as HubMonthView } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter: supplies the message dictionary; the package owns the surface. */
export function MonthView(props: ComponentProps<typeof HubMonthView>) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubMonthView {...props} />
    </HubUiProvider>
  );
}
