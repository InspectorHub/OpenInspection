import { useFetcher } from "react-router";
import { HubUiProvider, RetractReportControl as PackageRetractReportControl } from "@core/hub-ui";
import type { RetractResult } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

/**
 * Web adapter: the retract control lives in @inspectorhub/hub-ui; this side
 * posts `intent=unpublish` to the hub route's action, as the plain button it
 * replaces did.
 */
export function RetractReportControl() {
  const fetcher = useFetcher<RetractResult>();
  return (
    <HubUiProvider messages={hubMessages}>
      <PackageRetractReportControl
        submitting={fetcher.state !== "idle"}
        result={fetcher.state === "idle" ? fetcher.data : undefined}
        onRetract={() => {
          // busy-controls-allow: the package form's submit latch closes the same-frame window before this fires
          fetcher.submit({ intent: "unpublish" }, { method: "post" });
        }}
      />
    </HubUiProvider>
  );
}
