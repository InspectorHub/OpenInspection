import type { ComponentProps } from "react";
import { HubUiProvider, ReportsCard as PackageReportsCard } from "@core/hub-ui";
import type { ReportRow } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";
import { useHubSubmitPort } from "~/components/hub-ui-submit";

export type { ReportRow };

type Props = Omit<ComponentProps<typeof PackageReportsCard>, "submitPort">;

/**
 * Web adapter: the reports card lives in @inspectorhub/hub-ui; this side
 * owns the guarded submit (delete and translation verbs share it, as they
 * did before) and narrows the failure to the delete intent.
 */
export function ReportsCard(props: Props) {
  const { port } = useHubSubmitPort((data) =>
    !data.ok && data.intent === "report-delete" ? data.error : undefined,
  );
  return (
    <HubUiProvider messages={hubMessages}>
      <PackageReportsCard {...props} submitPort={port} />
    </HubUiProvider>
  );
}
