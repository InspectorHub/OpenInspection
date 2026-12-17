import type { ComponentProps } from "react";
import { HubUiProvider, ContactSuggestions as HubContactSuggestions } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter: supplies the message dictionary; the package owns the surface. */
export function ContactSuggestions(props: ComponentProps<typeof HubContactSuggestions>) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubContactSuggestions {...props} />
    </HubUiProvider>
  );
}
