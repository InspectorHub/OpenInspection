import type { ComponentProps } from "react";
import { HubUiProvider, WizardLayout as HubWizardLayout } from "@core/hub-ui";
import { Breadcrumb } from "../Breadcrumb";
import { ADDRESS_DROPDOWN_OBSTACLE_ATTR } from "../address/AddressAutocomplete";
import { hubMessages } from "~/components/hub-ui-messages";
import { m } from "~/paraglide/messages";

/**
 * Web adapter for the hub-ui wizard layout: this app supplies the breadcrumb
 * and the address typeahead's footer-obstacle marker; the package owns the
 * layout.
 */
export function WizardLayout(
  props: Omit<ComponentProps<typeof HubWizardLayout>, "breadcrumb" | "footerObstacleAttr">,
) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubWizardLayout
        {...props}
        breadcrumb={
          <Breadcrumb
            items={[
              { label: m.nav_item_inspections(), href: "/inspections" },
              { label: m.new_inspection_title() },
            ]}
          />
        }
        footerObstacleAttr={ADDRESS_DROPDOWN_OBSTACLE_ATTR}
      />
    </HubUiProvider>
  );
}
