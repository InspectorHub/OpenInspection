import type { ComponentProps } from "react";
import { AddVisitModal as PackageAddVisitModal, HubUiProvider } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

export function AddVisitModal(props: ComponentProps<typeof PackageAddVisitModal>) {
  return (
    <HubUiProvider messages={hubMessages}>
      <PackageAddVisitModal {...props} />
    </HubUiProvider>
  );
}
