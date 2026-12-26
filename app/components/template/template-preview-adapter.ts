/**
 * #519 — draft template → report-shaped preview.
 *
 * The template editor's full preview renders through the client report's own
 * section renderer (`ReportSectionBlock`) instead of a second, authoring-only
 * list that drifts from what a client reads. This adapter is the one place
 * that translation happens: template sections/items in, `ReportSection[]`
 * with empty findings out.
 *
 * What "empty findings" means here, field by field:
 *  - a rich item carries the rating system's DEFAULT level, so the card shows
 *    the colour and word an inspector starts from instead of the report's
 *    "Unrated" explanation repeated on every item;
 *  - canned defects the template marks `default` are included, exactly as
 *    `buildReportSections` resolves them for a report nobody has touched;
 *  - everything else a finding would carry (notes, photos, value) is empty.
 *
 * Authoring facts the report has no field for — required, safety, the rating
 * vocabulary, choices, attributes, default information/limitations comments,
 * the item description — are NOT dropped and NOT faked into finding fields.
 * They travel beside the sections as per-item annotations, which the preview
 * renders as chips under each card. (The report card renders only included
 * DEFECTS from `resolvedTabs`; a default information comment put there would
 * be invisible, which is why it is an annotation and not a resolved tab.)
 */
import { resolveItemLevels } from "@core/field-ui/shared/rating-levels";
import { ratingIsGood, resolveCannedIncluded } from "@core/field-ui/shared/default-inclusion";
import type { DefaultWhen } from "@core/field-ui/shared/default-inclusion";
import type { ReportItem, ReportSection } from "~/components/portal/sections/report/types";
import type { RatingSystem, TemplateItem, TemplateSection } from "./types";

export interface PreviewAnnotation {
  /** The item's authoring description. The report never prints it. */
  description?: string;
  required: boolean;
  safety: boolean;
  /** Non-rich item type (`text`, `select`, …); null for rich items. */
  type: string | null;
  /** The words this item can be rated with, in order. Rich items only. */
  ratingOptions: string[];
  /** The item carries its own rating words instead of following the standard. */
  customRating: boolean;
  /** The default rating word shown on the card, when there is one. */
  defaultRatingLabel: string | null;
  /** Select/multi-select choices, plus a number item's unit when set. */
  choices: string[];
  /** Attribute names, with their choices in parentheses when they have any. */
  attributes: string[];
  /** Default-included information/limitations comments, by tab and title. */
  defaultComments: Array<{ tab: "information" | "limitations"; title: string; scope: DefaultWhen }>;
  /**
   * The template's default recommendation. An annotation, not the report
   * item's `recommendation`: report assembly only surfaces a stored
   * recommendation or one inferred from included defects, so putting this
   * in the finding field would preview a badge an untouched report lacks.
   */
  defaultRecommendation: string | null;
}

/**
 * Item ids are section-local, so annotations key on section + item.
 * JSON-encoded pair, not a separator join: ids are only `min(1)` strings,
 * so any separator character can occur inside an id and two different
 * (section, item) pairs would collide on one annotation.
 */
export function previewAnnotationKey(sectionId: string, itemId: string): string {
  return JSON.stringify([sectionId, itemId]);
}

export interface TemplatePreviewData {
  sections: ReportSection[];
  annotations: ReadonlyMap<string, PreviewAnnotation>;
}

function annotationFor(item: TemplateItem, ratingOptions: string[], defaultRatingLabel: string | null): PreviewAnnotation {
  const choices = [...(item.options?.choices ?? [])];
  if (item.options?.unit) choices.push(item.options.unit);
  const defaultComments: PreviewAnnotation["defaultComments"] = [];
  // Tabs are rich-item data. A non-rich item may still carry them in memory
  // (a type switch parks them in `richStash` only at save), and the saved
  // report renders none of them — so the preview must not either.
  for (const tab of ["information", "limitations"] as const) {
    for (const comment of item.type === "rich" ? item.tabs?.[tab] ?? [] : []) {
      if (comment.default) defaultComments.push({ tab, title: comment.title, scope: comment.defaultWhen ?? "always" });
    }
  }
  return {
    ...(item.description ? { description: item.description } : {}),
    required: item.required === true,
    safety: item.isSafety === true,
    type: item.type === "rich" ? null : item.type,
    ratingOptions,
    customRating: item.ratingCustom !== undefined,
    defaultRatingLabel,
    choices,
    attributes: (item.attributes ?? []).map((attr) => {
      const words = (attr.choices ?? []).map((c) => (typeof c === "string" ? c : c.label));
      return words.length > 0 ? `${attr.name} (${words.join(", ")})` : attr.name;
    }),
    defaultComments,
    defaultRecommendation: item.defaultRecommendation ?? null,
  };
}

export function templateDraftToReportSections(
  sections: TemplateSection[],
  ratingSystem: RatingSystem,
): TemplatePreviewData {
  const annotations = new Map<string, PreviewAnnotation>();
  const reportSections = sections.map((section): ReportSection => ({
    id: section.id,
    title: section.title,
    // No findings exist yet, so no section has defects — even where a
    // default canned defect is shown included on the card below.
    defectCount: 0,
    disclaimerText: section.disclaimerText ?? null,
    alwaysPageBreak: section.alwaysPageBreak === true,
    items: section.items.map((item): ReportItem => {
      const levels = item.type === "rich" ? resolveItemLevels(ratingSystem.levels, item) : [];
      // Custom levels use their option words as ids, so the standard default
      // (id "S", label "Satisfactory") only matches a custom item by LABEL.
      const standardDefault = ratingSystem.levels.find((l) => l.id === ratingSystem.defaultLevelId);
      const defaultLevel = levels.find((l) => l.id === ratingSystem.defaultLevelId)
        ?? (standardDefault?.label
          ? levels.find((l) => l.label?.trim().toLowerCase() === standardDefault.label?.trim().toLowerCase())
          : undefined)
        ?? levels[0];
      annotations.set(
        previewAnnotationKey(section.id, item.id),
        annotationFor(item, levels.flatMap((l) => (l.label ? [l.label] : [])), defaultLevel?.label ?? null),
      );
      return {
        id: item.id,
        label: item.label,
        parentId: item.parentId ?? null,
        type: item.type,
        rating: defaultLevel?.id ?? null,
        ratingColor: defaultLevel?.color ?? "#9ca3af",
        ratingLabel: defaultLevel?.label ?? null,
        severityBucket: defaultLevel?.severity ?? "other",
        notes: null,
        photos: [],
        recommendation: null,
        unit: item.options?.unit ?? null,
        resolvedTabs: {
          defects: (item.type === "rich" ? item.tabs?.defects ?? [] : []).map((defect) => ({
            id: defect.id,
            title: defect.title,
            included: resolveCannedIncluded(defect, undefined, ratingIsGood(levels, defaultLevel?.id ?? null)),
            effectiveComment: defect.comment,
            effectiveCategory: defect.category,
            effectiveLocation: defect.location ?? null,
            // The preview is not a repair list: no "add to repair request"
            // checkbox under a card nobody has rated yet.
            drivesSummary: false,
          })),
        },
      };
    }),
  }));
  return { sections: reportSections, annotations };
}
