import type { ComponentProps } from "react";
import { HubUiProvider, PropertyStep as HubPropertyStep } from "@core/hub-ui";
import { AddressAutocomplete } from "../address/AddressAutocomplete";
import { GoogleMap } from "../address/GoogleMap";
import { hubMessages } from "~/components/hub-ui-messages";

/**
 * Web adapter for the hub-ui property step: this app supplies the Places
 * typeahead and the map preview; the package owns the step.
 */
export function PropertyStep(
  props: Omit<ComponentProps<typeof HubPropertyStep>, "renderAddressField" | "renderAddressMap">,
) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubPropertyStep
        {...props}
        renderAddressField={({ value, onValueChange, onSelect, placeholder }) => (
          <AddressAutocomplete
            value={value}
            onValueChange={onValueChange}
            onSelect={onSelect}
            placeholder={placeholder}
          />
        )}
        renderAddressMap={(lat, lng) => (
          <GoogleMap lat={lat} lng={lng} className="w-full h-40 rounded-md border border-ih-border bg-ih-bg-muted overflow-hidden" />
        )}
      />
    </HubUiProvider>
  );
}
