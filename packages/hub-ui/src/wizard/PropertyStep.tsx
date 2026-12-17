import type { ReactNode } from "react";
import type { AddressSelection, WizardTemplate } from "./wizard-types";
import { TemplateCombobox } from "./TemplateCombobox";
import { Button } from "@inspectorhub/shared-ui";
import { LoadFailedNotice } from "../LoadFailedNotice";
import { useHubMessages, type HubMessages } from "../messages";
import {
  INSPECTION_PROPERTY_TYPES,
  type InspectionPropertyType,
} from "@inspectorhub/shared-ui";

// Labels resolve at render from the injected dictionary, not once at module
// import.
//
// The VALUES come from the same constant the create API validates against, not
// from literals retyped here. They were retyped here, and the list was the only
// place they existed on the client: the selection reached the request body and
// the API dropped it, because nothing joined this list to a field the server
// would accept. A `Record` keyed on the type makes a value added to the tuple a
// compile error here rather than an untranslated button.
function propertyTypeLabel(messages: HubMessages, value: InspectionPropertyType): string {
  switch (value) {
    case "single_family": return messages.newinsp_property_type_single_family();
    case "multi_unit": return messages.newinsp_property_type_multi_unit();
    case "commercial": return messages.newinsp_property_type_commercial();
  }
}

export function PropertyStep({
  propertyType,
  setPropertyType,
  address,
  setAddress,
  onAddressSelect,
  addressLat,
  addressLng,
  templates,
  templateId,
  setTemplateId,
  templatesFailed = false,
  onRetryLoad,
  retryingLoad = false,
  renderAddressField,
  renderAddressMap,
}: {
  propertyType: string;
  setPropertyType: (v: string) => void;
  address: string;
  setAddress: (v: string) => void;
  /** Fires when a suggestion resolves to a structured, geocoded address. */
  onAddressSelect: (sel: AddressSelection) => void;
  addressLat?: number | null;
  addressLng?: number | null;
  templates: WizardTemplate[];
  templateId: string;
  setTemplateId: (v: string) => void;
  /**
   * #502 — the templates fetch failed: an empty combobox would read as "no
   * templates exist", so the step says the load failed and offers a retry
   * instead of rendering the picker at all.
   */
  templatesFailed?: boolean;
  onRetryLoad?: () => void;
  retryingLoad?: boolean;
  /**
   * The host's address typeahead. Without one the step renders a plain text
   * field — a host with no places service still collects the address.
   */
  renderAddressField?: (props: {
    value: string;
    onValueChange: (v: string) => void;
    onSelect: (sel: AddressSelection) => void;
    placeholder: string;
  }) => ReactNode;
  /** The host's map preview for a geocoded pick. Omitted: no map. */
  renderAddressMap?: (lat: number, lng: number) => ReactNode;
}) {
  const messages = useHubMessages();
  return (
    <div className="space-y-4">
      <div>
        <label className="block text-[12px] font-bold text-ih-fg-3 mb-1.5">{messages.newinsp_property_type_label()}</label>
        <div className="flex gap-2">
          {INSPECTION_PROPERTY_TYPES.map((value) => { const pt = { value, label: () => propertyTypeLabel(messages, value) }; return (
            <button key={pt.value} onClick={() => setPropertyType(pt.value)}
              className={`flex-1 py-2 rounded-md text-[12px] font-bold border transition-colors ${propertyType === pt.value ? "border-ih-primary bg-ih-primary-tint text-ih-primary-text" : "border-ih-border text-ih-fg-3"}`}
            >{pt.label()}</button>
          ); })}
        </div>
      </div>
      <div>
        <label htmlFor="property-address" className="block text-[12px] font-bold text-ih-fg-3 mb-1.5">{messages.newinsp_property_address_label()}</label>
        {renderAddressField ? (
          renderAddressField({
            value: address,
            onValueChange: setAddress,
            onSelect: onAddressSelect,
            placeholder: messages.newinsp_property_address_ph(),
          })
        ) : (
          <input
            id="property-address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder={messages.newinsp_property_address_ph()}
            autoCapitalize="words"
            className="w-full h-9 px-3 rounded-md border border-ih-border bg-ih-bg-card text-[16px] focus:shadow-ih-focus outline-none placeholder:text-ih-fg-4"
          />
        )}
        {renderAddressMap && typeof addressLat === "number" && typeof addressLng === "number" && (
          <div className="mt-2">{renderAddressMap(addressLat, addressLng)}</div>
        )}
      </div>
      <div>
        <label htmlFor="newinsp-template" className="block text-[12px] font-bold text-ih-fg-3 mb-1.5">{messages.newinsp_property_template_label()}</label>
        {/* One combobox, not a filter box + a select + an echo line. */}
        {templatesFailed ? (
          <div className="space-y-2">
            <LoadFailedNotice what={messages.newinsp_templates_load_failed_what()} />
            {onRetryLoad && (
              <Button variant="secondary" size="sm" onClick={onRetryLoad} disabled={retryingLoad}>
                {messages.common_retry()}
              </Button>
            )}
          </div>
        ) : (
          <TemplateCombobox id="newinsp-template" templates={templates} templateId={templateId} setTemplateId={setTemplateId} />
        )}
      </div>
    </div>
  );
}
