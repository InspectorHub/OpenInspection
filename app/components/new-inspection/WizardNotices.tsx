import type { ComponentProps } from "react";
import { HubUiProvider, WizardNotices as HubWizardNotices } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter: supplies the message dictionary; the package owns the surface. */
export function WizardNotices(props: ComponentProps<typeof HubWizardNotices>) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubWizardNotices {...props} />
    </HubUiProvider>
  );
}
