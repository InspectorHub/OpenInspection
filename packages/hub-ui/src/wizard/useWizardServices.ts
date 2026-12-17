import { useState } from "react";

/**
 * Services step state (selected services + per-service price overrides),
 * split out of ../NewInspectionWizard.tsx so that file stays under the
 * large-file ceiling. State and handlers are verbatim.
 */
export function useWizardServices() {
  // Stores selected service IDs (matched against the tenant's services table).
  const [services, setServices] = useState<Set<string>>(new Set());
  // P-4: per-service price overrides (serviceId → cents). Only populated when
  // the inspector edits the price input for a selected service.
  const [priceOverrides, setPriceOverrides] = useState<Map<string, number>>(new Map());

  // Drop a service's price override (used when unselecting, clearing the input,
  // or when the entered price matches the catalog price = "no override").
  const removePriceOverride = (serviceId: string) =>
    setPriceOverrides((prev) => {
      const m = new Map(prev);
      m.delete(serviceId);
      return m;
    });

  const toggleService = (id: string) => {
    setServices((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        // Clear any price override when unselecting a service.
        removePriceOverride(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  /** P-4: Update the price override for a selected service.
   *  `cents` is the parsed integer-cents value from the MoneyInput (or null when
   *  the field is cleared). Clearing the input or matching the catalog price
   *  removes the override.
   */

  function handlePriceOverrideChange(serviceId: string, cents: number | null, catalogCents: number | null | undefined) {
    if (cents == null) {
      removePriceOverride(serviceId);
      return;
    }
    if (cents < 0) return;
    // If the value equals the catalog price, treat it as "no override".
    if (catalogCents != null && cents === catalogCents) {
      removePriceOverride(serviceId);
    } else {
      setPriceOverrides((prev) => new Map(prev).set(serviceId, cents));
    }
  }

  /** Reset the services fields, for the wizard’s close/reset effect. */
  function resetServices() {
    setServices(new Set());
    setPriceOverrides(new Map());
  }

  /** #510 — restore a saved draft's services + price overrides. */
  function restoreServices(serviceIds: string[], priceOverrides: Array<[string, number]>) {
    setServices(new Set(serviceIds));
    setPriceOverrides(new Map(priceOverrides));
  }

  return {
    services,
    priceOverrides,
    toggleService,
    handlePriceOverrideChange,
    resetServices,
    restoreServices,
  };
}
