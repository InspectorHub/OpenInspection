// Template save payload for the template editor. Split out of ./template-edit.tsx
// at the 400-line ceiling: the v2 payload builder (and the rich-item default it
// seeds new items with) live here as a pure function of the editor state.
// Behavior-preserving move: no logic changed, only the module boundary.
import { serializeTemplateMeta, serializeSectionMeta } from "~/lib/editor/template-meta";
import { serializeItemForSave } from "~/lib/editor/serialize-template";
import type { PropertyType, RatingLevel, RatingSystem, TemplateSection } from "~/components/template/types";

export const NEW_RICH_ITEM = {
  ratingOptions: ["Inspected", "Not Inspected", "Not Present", "Repair", "Safety Hazard"],
  options: { choices: [] as string[] },
};

export function buildTemplatePayload(input: {
  propertyType: PropertyType | undefined;
  commercialSubtype: string | undefined;
  sections: TemplateSection[];
  ratingSystem: RatingSystem;
}): Record<string, unknown> {
  const { propertyType, commercialSubtype, sections, ratingSystem } = input;
  return {
    schemaVersion: 2,
    ...serializeTemplateMeta(propertyType, commercialSubtype),
    sections: sections.map((s) => ({
      id: s.id,
      title: s.title,
      ...(s.icon ? { icon: s.icon } : {}),
      ...(s.identifier ? { identifier: s.identifier } : {}),
      ...(s.disclaimerText ? { disclaimerText: s.disclaimerText } : {}),
      ...(s.alwaysPageBreak ? { alwaysPageBreak: true } : {}),
      ...(s.source?.platform ? { source: s.source } : {}),
      ...serializeSectionMeta(s),
      items: s.items.map(serializeItemForSave),
    })),
    ratingSystem: ratingSystem.levels.length ? {
      ...(ratingSystem.name ? { name: ratingSystem.name } : {}),
      ...(ratingSystem.defaultLevelId ? { defaultLevelId: ratingSystem.defaultLevelId } : {}),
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
