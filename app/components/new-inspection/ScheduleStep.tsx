import type { ComponentProps } from "react";
import { Link } from "react-router";
import { HubUiProvider, ScheduleStep as HubScheduleStep } from "@core/hub-ui";
import { useDisplayLocale } from "~/hooks/useSessionContext";
import { hubMessages } from "~/components/hub-ui-messages";

/**
 * Web adapter for the hub-ui schedule step: this app supplies the display
 * locale and renders a conflicting inspection's address as a real router
 * link; the package owns the step. Accepts the fetcher-shaped props the
 * step used to take, flattened to the data itself.
 */
export function ScheduleStep({
  conflictFetcher,
  holidayFetcher,
  ...props
}: Omit<ComponentProps<typeof HubScheduleStep>, "conflicts" | "holiday" | "locale" | "renderConflictLink" | "onOpenConflict"> & {
  conflictFetcher: { data?: { conflicts: ComponentProps<typeof HubScheduleStep>["conflicts"] } };
  holidayFetcher: { data?: ComponentProps<typeof HubScheduleStep>["holiday"] };
}) {
  const locale = useDisplayLocale();
  return (
    <HubUiProvider messages={hubMessages}>
      <HubScheduleStep
        {...props}
        conflicts={conflictFetcher.data?.conflicts}
        holiday={holidayFetcher.data}
        locale={locale}
        renderConflictLink={(conflict, className) => (
          <Link to={`/inspections/${conflict.inspectionId}`} className={className}>
            {conflict.propertyAddress}
          </Link>
        )}
      />
    </HubUiProvider>
  );
}
