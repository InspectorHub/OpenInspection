import type { ComponentProps } from "react";
import { HubUiProvider, ScheduleCard as PackageScheduleCard } from "@core/hub-ui";
import type { TeamMember } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";
import { saveOrderError, useHubSubmitPort } from "~/components/hub-ui-submit";
import { useInspectionDateTimeFormat } from "~/hooks/useSessionContext";

export type { TeamMember };

type Props = Omit<ComponentProps<typeof PackageScheduleCard>, "dateTimeFormat" | "savePort">;

/**
 * Web adapter: the schedule card lives in @inspectorhub/hub-ui; this side
 * owns the guarded save-order submit and the session's date/time shape.
 */
export function ScheduleCard(props: Props) {
  const dateTimeFormat = useInspectionDateTimeFormat();
  const { port } = useHubSubmitPort(saveOrderError);
  return (
    <HubUiProvider messages={hubMessages}>
      <PackageScheduleCard {...props} dateTimeFormat={dateTimeFormat} savePort={port} />
    </HubUiProvider>
  );
}
