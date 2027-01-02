/**
 * Shared pieces of the nameplate entries: the panel props, the
 * session-scoped read/provenance caches, the uncertain-character recall
 * probe, and confirmation-plan execution. Split from
 * `NameplateIdentifyPanel.tsx` for the size ratchet; the batch panel
 * and the single-photo button both build on these.
 */
import { useEffect, useState } from "react";
import { useFieldDataSource } from "../../context";
import type { ItemAttribute } from "../../shared/types";
import type {
  NameplatePhotoCandidate, NameplateQueueEntry, NameplateReadCache, PlateReading,
} from "../../shared/nameplate";
import type {
  AttributeProvenance, NameplateApplyPlan,
} from "./nameplate-sheet-logic";
import type {
  NameplateIdentifyInput, NameplateIdentifyResult,
} from "../../data-source-types";
import type { FieldResources } from "../../field-resources";

export interface NameplateIdentifyPanelProps {
  inspectionId: string;
  /** Report the item belongs to; separates sibling reports' state. */
  reportId?: string;
  /** Findings unit scope; two units can share one item id. */
  unitId?: string;
  itemId: string;
  itemLabel: string;
  attributes: ItemAttribute[];
  values: Record<string, unknown>;
  photos: NameplatePhotoCandidate[];
  /** Host has on-device text detection (native); web passes false. */
  prescreenAvailable?: boolean;
  inspectionDate?: string;
  templateEligibility?: {
    role?: string;
    online: boolean;
    editable: boolean;
    isReinspection: boolean;
    itemFromTemplate: boolean;
  };
  onItemAttribute?: (itemId: string, attributeId: string, value: string | number | string[]) => void;
  /**
   * Add checked Also-on-the-plate rows as new attributes on the item
   * (and, when the toggle is on, blank on the template). Resolves false
   * when the write failed: the sheet then stays open with the failure
   * stated, instead of the checked rows silently going nowhere.
   */
  onAddAttributes?: (
    itemId: string,
    attributes: Array<{ name: string; value: string }>,
    addToTemplate: boolean,
  ) => Promise<boolean> | boolean;
}


// Session-scoped, like the equipment check cache: conclusions are not
// persisted, and the transcription cache lives only as long as the
// editing session until a host persists it with the item.
export const cacheByItem = new Map<string, NameplateReadCache>();
export const provenanceByItem = new Map<string, Record<string, AttributeProvenance>>();
/** Offline queue per item identity, session-scoped like the caches:
 *  navigating away unmounts the panel, and a queued read must survive
 *  that instead of vanishing with component state. */
export const queueByItem = new Map<string, NameplateQueueEntry[]>();

/**
 * Reads actually in flight, session-scoped like the caches. Unmounting
 * a panel does not cancel the host request; a remount that requeues
 * its 'reading' entry must join that same request instead of starting
 * a second one whose stale completion can overwrite the cache.
 */
const inFlightReads = new Map<string, Promise<NameplateIdentifyResult>>();

export function runNameplateRead(
  resource: NonNullable<FieldResources["nameplateIdentify"]>,
  identityKey: string,
  input: NameplateIdentifyInput,
): Promise<NameplateIdentifyResult> {
  const key = JSON.stringify([
    identityKey, input.mode ?? "batch", [...input.photoIds].sort(),
  ]);
  const existing = inFlightReads.get(key);
  if (existing) return existing;
  const promise = resource.run(input).finally(() => {
    if (inFlightReads.get(key) === promise) inFlightReads.delete(key);
  });
  inFlightReads.set(key, promise);
  return promise;
}

/** Session-state identity: inspection + report + unit + item. */
export function nameplateIdentityKey(props: {
  inspectionId: string; reportId?: string; unitId?: string; itemId: string;
}): string {
  return JSON.stringify([
    props.inspectionId, props.reportId ?? "", props.unitId ?? "_default", props.itemId,
  ]);
}

/** Test seam. */
export function clearNameplateSessionCache(): void {
  cacheByItem.clear();
  provenanceByItem.clear();
  queueByItem.clear();
  inFlightReads.clear();
}

/**
 * Recall tiers for uncertain-character variants, probed through the
 * equipment-check resource without check-metadata context (a variant is
 * not a check of this item and must not mark it checked). The sheet asks
 * about a character only when its alternatives change the tier; a failed
 * or absent probe leaves the character marked in its row instead.
 */
export function useRecallTierProbe(
  plates: readonly PlateReading[] | undefined,
  fallbackBrand: string,
) {
  const dataSource = useFieldDataSource();
  const resource = dataSource.resources.equipmentCheck;
  const [tiers, setTiers] = useState<Record<string, string>>({});
  const keyOf = (brand: string, model: string, serial: string, equipmentType?: string) =>
    JSON.stringify([brand, model, serial, equipmentType ?? ""]).toLowerCase();
  const variantsKey = JSON.stringify((plates ?? []).map((plate) => [
    plate.plateId, plate.fields.brand?.value ?? "", plate.fields.model?.value ?? "",
    plate.fields.serial?.value ?? "", plate.fields.equipmentType?.value ?? "",
  ]));
  useEffect(() => {
    if (!resource || !plates || plates.length === 0) return;
    const wanted = new Map<string, { brand: string; model: string; serial: string; equipmentType?: string }>();
    for (const plate of plates) {
      const brand = plate.fields.brand?.value.trim() || fallbackBrand;
      const model = plate.fields.model?.value ?? "";
      const serial = plate.fields.serial?.value ?? "";
      if (!brand || !model) continue;
      const equipmentType = plate.fields.equipmentType?.value;
      const add = (variant: {
        brand: string; model: string; serial: string; equipmentType?: string;
      }) => {
        wanted.set(
          keyOf(variant.brand, variant.model, variant.serial, variant.equipmentType),
          variant,
        );
      };
      const baseVariant = {
        brand, model, serial,
        ...(equipmentType ? { equipmentType } : {}),
      };
      let hasUncertain = false;
      // Base first: under the probe cap the unmodified reading's tier
      // is the one every question compares against, so it must not be
      // the variant the cap drops.
      const pendingVariants: Array<{
        brand: string; model: string; serial: string; equipmentType?: string;
      }> = [];
      for (const field of ["brand", "model", "serial", "equipmentType"] as const) {
        const reading = plate.fields[field];
        for (const uncertain of reading?.uncertain ?? []) {
          hasUncertain = true;
          for (const alt of uncertain.alternatives) {
            const variant = reading!.value.slice(0, uncertain.index) + alt
              + reading!.value.slice(uncertain.index + 1);
            pendingVariants.push({ ...baseVariant, [field]: variant });
          }
        }
      }
      if (hasUncertain) {
        add(baseVariant);
        for (const variant of pendingVariants) add(variant);
      }
    }
    if (wanted.size === 0) return;
    let cancelled = false;
    void Promise.all([...wanted.values()].slice(0, 24).map(async (variant) => {
      try {
        const answer = await resource.run({
          brand: variant.brand,
          model: variant.model,
          ...(variant.serial ? { serial: variant.serial } : {}),
          ...(variant.equipmentType ? { equipmentType: variant.equipmentType } : {}),
        });
        return answer.ok
          ? [keyOf(variant.brand, variant.model, variant.serial, variant.equipmentType), answer.tier] as const
          : null;
      } catch {
        return null;
      }
    })).then((rows) => {
      if (cancelled) return;
      const next: Record<string, string> = {};
      for (const row of rows) if (row) next[row[0]] = row[1];
      if (Object.keys(next).length > 0) setTiers((prev) => ({ ...prev, ...next }));
    });
    return () => { cancelled = true; };
    // variantsKey captures the readings the probe answers for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resource, variantsKey, fallbackBrand]);
  return (variant: {
    brand: string; model: string; serial: string; equipmentType?: string;
  }) => tiers[keyOf(variant.brand, variant.model, variant.serial, variant.equipmentType)];
}

/**
 * Execute a confirmation plan. Attribute writes land first; checked
 * Also rows go through the host's add-attributes write and a failure is
 * reported back so the sheet can stay open — checked rows must never
 * vanish silently.
 */
export async function executePlan(
  props: NameplateIdentifyPanelProps,
  plan: NameplateApplyPlan,
): Promise<{ ok: boolean; appliedPlan: NameplateApplyPlan }> {
  const appliedPlan: NameplateApplyPlan = {
    attributeWrites: [], newAttributes: [], addToTemplate: false,
  };
  // Checked fill rows with nowhere to land are a failure, not a silent
  // success: refuse before any write so the sheet stays open whole.
  if (plan.attributeWrites.length > 0 && !props.onItemAttribute) {
    return { ok: false, appliedPlan };
  }
  try {
    for (const write of plan.attributeWrites) {
      props.onItemAttribute?.(props.itemId, write.attributeId, write.value);
      appliedPlan.attributeWrites.push(write);
    }
  } catch {
    // Writes before the throw landed; provenance must still record
    // them even though the plan as a whole failed.
    return { ok: false, appliedPlan };
  }
  // No new rows but the template toggle is on: still call the host,
  // whose retained failed template additions flush on this retry.
  if (plan.newAttributes.length === 0 && !plan.addToTemplate) {
    return { ok: true, appliedPlan };
  }
  if (!props.onAddAttributes) {
    return { ok: plan.newAttributes.length === 0, appliedPlan };
  }
  try {
    const landed = await props.onAddAttributes(
      props.itemId, plan.newAttributes, plan.addToTemplate,
    );
    if (landed) {
      appliedPlan.newAttributes = plan.newAttributes;
      appliedPlan.addToTemplate = plan.addToTemplate;
    }
    return { ok: landed, appliedPlan };
  } catch {
    return { ok: false, appliedPlan };
  }
}

