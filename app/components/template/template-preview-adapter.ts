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
  defaultComments: Array<{ tab: "information" | "limitations"; title: string }>;
}

export interface TemplatePreviewData {
  sections: ReportSection[];
  annotations: ReadonlyMap<string, PreviewAnnotation>;
}

function annotationFor(item: TemplateItem, ratingOptions: string[], defaultRatingLabel: string | null): PreviewAnnotation {
  const choices = [...(item.options?.choices ?? [])];
  if (item.options?.unit) choices.push(item.options.unit);
  const defaultComments: PreviewAnnotation["defaultComments"] = [];
  for (const tab of ["information", "limitations"] as const) {
    for (const comment of item.tabs?.[tab] ?? []) {
      if (comment.default) defaultComments.push({ tab, title: comment.title });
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
      const defaultLevel = levels.find((l) => l.id === ratingSystem.defaultLevelId) ?? levels[0];
      annotations.set(
        item.id,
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
        recommendation: item.defaultRecommendation ?? null,
        unit: item.options?.unit ?? null,
        resolvedTabs: {
          defects: (item.tabs?.defects ?? []).map((defect) => ({
            id: defect.id,
            title: defect.title,
            included: defect.default === true,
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
