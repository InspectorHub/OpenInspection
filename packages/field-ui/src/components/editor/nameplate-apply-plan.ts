/**
 * The writes a nameplate confirmation performs, and the provenance they
 * leave. Split from `nameplate-sheet-logic.ts` (which builds the sheet
 * rows) for the size ratchet; that module re-exports these.
 */
import { plateLabel, type PlateReading } from "../../shared/nameplate";
import type {
  AlsoRow, AttributeProvenance, FillRow,
} from "./nameplate-sheet-logic";

export interface NameplateApplyPlan {
  attributeWrites: Array<{
    attributeId: string;
    /** A number attribute is written as a number, never a numeric string
     *  the attribute grid would render blank; a multi_select attribute
     *  is written as the array its grid stores, never a bare scalar. */
    value: string | number | string[];
    sourcePlateId: string;
  }>;
  newAttributes: Array<{ name: string; value: string }>;
  /** Add the new attributes to the template too (blank). Default off. */
  addToTemplate: boolean;
}

/**
 * The writes a confirmation performs — checked rows only. A multi-year
 * row contributes only once a year is chosen for it.
 */
export function buildApplyPlan(input: {
  plate: PlateReading;
  fillRows: readonly FillRow[];
  alsoRows: readonly AlsoRow[];
  checkedFillIds: ReadonlySet<string>;
  checkedAlsoIds: ReadonlySet<string>;
  chosenYears?: Record<string, number>;
  addToTemplate?: boolean;
}): NameplateApplyPlan {
  const attributeWrites: NameplateApplyPlan["attributeWrites"] = [];
  for (const row of input.fillRows) {
    if (!input.checkedFillIds.has(row.id)) continue;
    const chosen = input.chosenYears?.[row.id];
    // A chosen year the current candidates no longer offer (an
    // uncertain-character answer changed them) writes nothing.
    const raw = row.yearChoices
      ? (chosen && row.yearChoices.includes(chosen)
          ? row.yearChoiceValues?.[chosen] ?? String(chosen) : "")
      : row.newValue;
    if (!raw) continue;
    const value = row.attributeType === "multi_select"
      ? [raw]
      : row.attributeType === "number" && Number.isFinite(Number(raw))
        ? Number(raw)
        : raw;
    attributeWrites.push({ attributeId: row.attributeId, value, sourcePlateId: input.plate.plateId });
  }
  const newAttributes = input.alsoRows
    .filter((row) => input.checkedAlsoIds.has(row.id))
    .map((row) => ({ name: row.label, value: row.value }));
  return {
    attributeWrites,
    newAttributes,
    addToTemplate: Boolean(input.addToTemplate) && newAttributes.length > 0,
  };
}

/** Provenance to remember for the attributes this plan writes, so a
 *  later plate replacing one is recognised as cross-plate. */
export function provenanceFromPlan(
  plan: NameplateApplyPlan,
  plate: PlateReading,
  existing: Record<string, AttributeProvenance> = {},
): Record<string, AttributeProvenance> {
  const next = { ...existing };
  for (const write of plan.attributeWrites) {
    next[write.attributeId] = {
      plateId: plate.plateId,
      plateLabel: plateLabel(plate),
      value: Array.isArray(write.value) ? write.value.join(", ") : String(write.value),
    };
  }
  // New attributes have no id yet when the plate writes them; key their
  // provenance by normalized name so a later plate replacing the value
  // is still recognised as cross-plate once the attribute exists.
  for (const added of plan.newAttributes) {
    next[`name:${added.name.toLowerCase().replace(/[^a-z0-9]/g, "")}`] = {
      plateId: plate.plateId,
      plateLabel: plateLabel(plate),
      value: added.value,
    };
  }
  return next;
}
