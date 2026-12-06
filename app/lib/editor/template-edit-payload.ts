// Template save payload for the template editor. Split out of ./template-edit.tsx
// at the 400-line ceiling: the v2 payload builder (and the rich-item default it
// seeds new items with) live here as a pure function of the editor state.
// Behavior-preserving move: no logic changed, only the module boundary.
import { serializeTemplateMeta, serializeSectionMeta } from "~/lib/editor/template-meta";
import { serializeItemForSave } from "~/lib/editor/serialize-template";
import type { PropertyType, RatingLevel, RatingSystem, TemplateSection } from "~/components/template/types";

const NEW_RICH_ITEM = {
  ratingOptions: ["Inspected", "Not Inspected", "Not Present", "Repair", "Safety Hazard"],
  options: { choices: [] as string[] },
};

/**
 * Rating-model scheme v11.6, §9 — a new rich item takes its words from the
 * template's current standard, not the hardcoded five-word list. With no
 * standard (empty levels) the old five-word seed stands, so a brand-new
 * template still starts with something to rate against.
 */
export function newRichItemSeed(standardLabels: readonly string[]) {
  return {
    ratingOptions: standardLabels.length ? [...standardLabels] : [...NEW_RICH_ITEM.ratingOptions],
    options: { choices: [] as string[] },
  };
}

export function buildTemplatePayload(input: {
  propertyType: PropertyType | undefined;
  commercialSubtype: string | undefined;
  sections: TemplateSection[];
  ratingSystem: RatingSystem;
  /** #479 — NC summary-page opt-in (G.S. 143-151.58(a1)). Only written when
   *  true: absent is the ordinary case and keeps older templates clean. */
  ncSummary?: boolean;
  /** #556 — generic summary-page opt-in. Only written when true, like
   *  `ncSummary`: absent is the ordinary case and keeps older templates
   *  clean. */
  summaryPage?: boolean;
  /** Rating-model scheme v11.6, §9 — the template-level "needs review"
   *  flag, derived at save time (see `computePendingConfirm`); included
   *  when provided so a resolved flag clears on disk. */
  ratingBackfillPendingConfirm?: boolean;
}): Record<string, unknown> {
  const { propertyType, commercialSubtype, sections, ratingSystem } = input;
  const standardLabels = ratingSystem.levels.map((l) => l.label);
  return {
    schemaVersion: 2,
    ...serializeTemplateMeta(propertyType, commercialSubtype),
    ...(input.ncSummary ? { ncSummary: true } : {}),
    ...(input.summaryPage ? { summaryPage: true } : {}),
    ...(typeof input.ratingBackfillPendingConfirm === "boolean"
      ? { ratingBackfillPendingConfirm: input.ratingBackfillPendingConfirm }
      : {}),
    sections: sections.map((s) => ({
      id: s.id,
      title: s.title,
      ...(s.icon ? { icon: s.icon } : {}),
      ...(s.identifier ? { identifier: s.identifier } : {}),
      ...(s.disclaimerText ? { disclaimerText: s.disclaimerText } : {}),
      ...(s.alwaysPageBreak ? { alwaysPageBreak: true } : {}),
      ...(s.source?.platform ? { source: s.source } : {}),
      ...serializeSectionMeta(s),
      items: s.items.map((it) => serializeItemForSave(it, standardLabels)),
    })),
    ratingSystem: ratingSystem.levels.length ? {
      ...(ratingSystem.name ? { name: ratingSystem.name } : {}),
      ...(ratingSystem.defaultLevelId ? { defaultLevelId: ratingSystem.defaultLevelId } : {}),
      // Rating-model scheme v11.6, §8/§11.6 — the order-deviation
      // confirmation lives on the standard object itself (library rows and
      // embedded standards alike); it travels with a copied preset and
      // clears on reorder (the editor clears it, not the serializer).
      ...(ratingSystem.orderDeviationConfirmed ? { orderDeviationConfirmed: true } : {}),
      levels: ratingSystem.levels.map((l) => {
        const lv: Record<string, unknown> = { id: l.id, label: l.label };
        if (l.abbreviation) lv.abbreviation = l.abbreviation;
        if (l.color) lv.color = l.color;
        if (l.severity) lv.severity = l.severity;
        if (typeof l.isDefect === "boolean") lv.isDefect = l.isDefect;
        if (typeof l.pausesAdvance === "boolean") lv.pausesAdvance = l.pausesAdvance;
        if (typeof l.default === "boolean") lv.default = l.default;
        if (l.description) lv.description = l.description;
        return lv as unknown as RatingLevel;
      }),
    } : undefined,
  };
}
