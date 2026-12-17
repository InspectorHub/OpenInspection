import type { ComponentProps } from "react";
import { HubUiProvider, TemplateCombobox as HubTemplateCombobox } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

/** Web adapter: supplies the message dictionary; the package owns the surface. */
export function TemplateCombobox(props: ComponentProps<typeof HubTemplateCombobox>) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubTemplateCombobox {...props} />
    </HubUiProvider>
  );
}
