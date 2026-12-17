import type { ComponentProps } from "react";
import { HubUiProvider, ServicesStep as HubServicesStep } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter: supplies the message dictionary; the package owns the surface. */
export function ServicesStep(props: ComponentProps<typeof HubServicesStep>) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubServicesStep {...props} />
    </HubUiProvider>
  );
}
