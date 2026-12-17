import type { ComponentProps } from "react";
import { HubUiProvider, ReviewPanel as HubReviewPanel } from "@core/hub-ui";
import { useInspectionDateTimeFormat } from "~/hooks/useSessionContext";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter: supplies the viewer's date/time format and the dictionary. */
export function ReviewPanel(props: Omit<ComponentProps<typeof HubReviewPanel>, "dateTimeFormat">) {
  const dateTimeFormat = useInspectionDateTimeFormat();
  return (
    <HubUiProvider messages={hubMessages}>
      <HubReviewPanel {...props} dateTimeFormat={dateTimeFormat} />
    </HubUiProvider>
  );
}
