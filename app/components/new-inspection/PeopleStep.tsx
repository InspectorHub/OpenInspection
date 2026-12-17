import type { ComponentProps } from "react";
import { HubUiProvider, PeopleStep as HubPeopleStep } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter: supplies the message dictionary; the package owns the surface. */
export function PeopleStep(props: ComponentProps<typeof HubPeopleStep>) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubPeopleStep {...props} />
    </HubUiProvider>
  );
}
