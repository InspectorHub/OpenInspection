import type { ComponentProps } from "react";
import { HubUiProvider, TeamStep as HubTeamStep } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter: supplies the message dictionary; the package owns the surface. */
export function TeamStep(props: ComponentProps<typeof HubTeamStep>) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubTeamStep {...props} />
    </HubUiProvider>
  );
}
