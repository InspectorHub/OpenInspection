// Dirty tracking for the template editor (#480).
//
// The editor's "saved" baseline is the POST-backfill state: the loader's raw
// schema is backfilled in memory on first load (rating-model scheme v11.6,
// §9), and the structure hook opens on those backfilled sections. Comparing
// against the loader snapshot instead would show dirty the moment the page
// loads, before the owner touched anything.
//
// Comparison is a stable stringify (sorted object keys), not `===` on
// references and not a key-order-sensitive `JSON.stringify`: the rating
// system is rebuilt by the rating modal with the same values under a
// different key order, and that rebuild is not an edit.
import type { PropertyType, RatingSystem, TemplateSection } from "~/components/template/types";

/** The editor state that counts as saved content. */
export interface TemplateEditorSnapshot {
  name: string;
  defaultProfileId: string;
  propertyType: PropertyType | undefined;
  commercialSubtype: string | undefined;
  ratingSystem: RatingSystem;
  sections: TemplateSection[];
  /** #479 — NC summary-page opt-in (G.S. 143-151.58(a1)). */
  ncSummary: boolean;
  /** #556 — generic summary-page opt-in. */
  summaryPage: boolean;
}

/**
 * Builds the snapshot from live editor state. No copy: the caller clones
 * when it needs to keep one (the baseline), the per-render comparison only
 * reads.
 */
export function snapshotTemplateEditor(input: {
  name: string;
  defaultProfileId: string | null | undefined;
  propertyType: PropertyType | undefined;
  commercialSubtype: string | undefined;
  ratingSystem: RatingSystem;
  sections: TemplateSection[];
  ncSummary?: boolean;
  summaryPage?: boolean;
}): TemplateEditorSnapshot {
  return {
    name: input.name,
    defaultProfileId: input.defaultProfileId ?? "",
    propertyType: input.propertyType,
    commercialSubtype: input.commercialSubtype,
    ratingSystem: input.ratingSystem,
    sections: input.sections,
    ncSummary: input.ncSummary ?? false,
    summaryPage: input.summaryPage ?? false,
  };
}

/** JSON with object keys sorted at every depth, so key order never counts as a change. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(stable(value));
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((v) => (v === undefined ? null : stable(v)));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = stable(v);
    }
    return out;
  }
  return value;
}

/** True when the current editor state differs from the last saved snapshot. */
export function isTemplateDirty(current: TemplateEditorSnapshot, baseline: TemplateEditorSnapshot): boolean {
  return stableStringify(current) !== stableStringify(baseline);
}
