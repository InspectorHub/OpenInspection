import { MoneyInput } from "@inspectorhub/shared-ui";
import { formatPriceCents } from "./wizard-steps";
import type { WizardService } from "./wizard-types";
import { useHubMessages } from "../messages";

export function ServicesStep({
  serviceCatalog,
  services,
  priceOverrides,
  toggleService,
  handlePriceOverrideChange,
}: {
  serviceCatalog: WizardService[];
  services: Set<string>;
  priceOverrides: Map<string, number>;
  toggleService: (id: string) => void;
  handlePriceOverrideChange: (serviceId: string, cents: number | null, catalogCents: number | null | undefined) => void;
}) {
  const messages = useHubMessages();
  return (
    <div className="space-y-2">
      <label className="block text-[12px] font-bold text-ih-fg-3 mb-1.5">{messages.newinsp_services_label()}</label>
      {/* F4 — this list and the Report template list two steps back are nearly
          the same names, so "these must correspond" is the reasonable reading,
          and it is wrong. The template is snapshotted onto the inspection and
          becomes the primary report's template (createInspection →
          createPrimaryReport); the services become inspection_services price
          snapshots, tier 2 of the money-authority chain.
          Neither constrains the other and nothing validates the pair — which is
          the answer, not the absence of one. Same shape as the Schedule step's
          timezone line: one sentence where the decision is made, no help panel. */}
      <p className="mb-2 text-[11px] text-ih-fg-3">{messages.newinsp_services_template_hint()}</p>
      <div className="space-y-1.5">
        {serviceCatalog.map((s) => {
          const selected = services.has(s.id);
          const catalogCents = typeof s.price === "number" && s.price > 0 ? s.price : null;
          const overrideCents = priceOverrides.get(s.id);
          // Price shown in the input: the override, else the catalog price, else empty.
          const priceCents = overrideCents !== undefined ? overrideCents : catalogCents;
          return (
            <div
              key={s.id}
              className={`flex items-center gap-2 px-3 py-2 rounded-md border transition-colors ${selected ? "border-ih-primary bg-ih-primary-tint" : "border-ih-border"}`}
            >
              {/* Checkbox + service name — clicking the left area toggles selection */}
              <button
                type="button"
                onClick={() => toggleService(s.id)}
                className={`flex-1 text-left text-[12px] font-medium flex items-center gap-1.5 ${selected ? "text-ih-primary-text" : "text-ih-fg-3"}`}
              >
                <span className={`w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 text-[10px] font-bold ${selected ? "border-ih-primary bg-ih-primary text-ih-fg-inverse" : "border-ih-border"}`}>
                  {selected ? "✓" : ""}
                </span>
                {s.name}
              </button>
              {/* Price: editable input when selected, static text otherwise */}
              {selected && typeof s.price === "number" ? (
                <MoneyInput
                  cents={priceCents}
                  onChange={(c) => handlePriceOverrideChange(s.id, c, catalogCents)}
                  className="w-24 h-7 px-1.5 rounded border border-ih-border bg-ih-bg-card text-[16px] text-right focus:shadow-ih-focus outline-none"
                  ariaLabel={messages.newinsp_services_price_aria({ name: s.name })}
                />
              ) : catalogCents !== null ? (
                // FE-7: price is stored in cents — "$400.00", not "$40000"
                <span className="text-[12px] text-ih-fg-3 flex-shrink-0">{formatPriceCents(catalogCents)}</span>
              ) : null}
            </div>
          );
        })}
      </div>
      {/* P-4: Live total across selected services. At wizard time there is no
          invoice yet, so only tier 2 of the authority chain applies. */}
      {/* No catalogue prices at all means the viewer may not see money: no total, and
          no price field above (an override would be refused by the server). */}
      {/* Always shown when prices are visible, $0.00 included: an empty
          selection is allowed, and its price is part of confirming it. */}
      {serviceCatalog.some((s) => typeof s.price === "number") && (
        <div className="flex justify-end pt-1 border-t border-ih-border mt-2">
          <span className="text-[12px] font-bold text-ih-fg-2">
            {messages.newinsp_services_total()}{" "}
            {formatPriceCents(
              // Tier 2 of the money-authority chain, stated directly: at
              // wizard time there is no invoice and no cache row, so the
              // total is the sum of (override ?? catalog price) per line.
              [...services].reduce((sum, id) => {
                const svc = serviceCatalog.find((s) => s.id === id);
                return sum + (priceOverrides.get(id) ?? (typeof svc?.price === "number" ? svc.price : 0));
              }, 0),
            )}
          </span>
        </div>
      )}
    </div>
  );
}
