import type {
  EquipmentRecallInput,
  EquipmentRecallNotice,
  EquipmentRecallResult,
} from "../../data-source-types";

/**
 * The pure decisions behind `EquipmentCheckPanel`: which defect category a
 * recall comment lands in, what the comment says, and the per-session result
 * cache. Kept out of the component so each rule is testable without rendering
 * (and without the recognition/decode contracts the panel imports).
 */

/** The serial-decode contract's answer, as the panel consumes it. */
export interface SerialDecodeResult {
  status: "decoded" | "multiple" | "undecodable" | "unsupported_brand";
  candidates: Array<{ year: number; month?: number; week?: number }>;
  confidence?: string;
  ruleId?: string;
  explanation?: string;
}

export interface EquipmentCategoryLike {
  id: string;
  name: string;
  drivesSummary?: boolean;
}

export interface ChosenEquipmentCategory {
  /** The value written on the custom defect: a tenant category id, never a hardcoded one. */
  id: string;
  name: string;
  drivesSummary: boolean;
}

function drivesSummary(category: EquipmentCategoryLike): boolean {
  // A configured row without the flag drives, mirroring the report side
  // (`categoryDrivesSummary` in shared/summary-check.ts).
  return category.drivesSummary ?? true;
}

/**
 * The category a recall comment is filed under.
 *
 * A confirmed (or possible) recall is a safety finding, so it takes the
 * tenant's safety-like category — but only when that category actually
 * drives the report summary. A tenant who renamed Safety, or switched its
 * summary flag off, has said where such findings belong; filing under a
 * hardcoded `safety` id would override that. Without a driving safety-like
 * category the comment falls back to the tenant's default defect category:
 * its Recommendation row when it has one, else its first non-driving row,
 * else its first row. A "no recalls found" comment never takes the safety
 * category: it is not a finding and must not drive the summary. When every
 * tenant category drives the summary there is nowhere honest to file it,
 * so this answers null and the panel offers no such comment at all —
 * filing it under a driving category would put a clean bill in the summary.
 *
 * With no tenant categories at all, the built-in Recommendation name is the
 * custom-defect default everywhere else in the editor (`makeCustomDefect`),
 * so it is the default here too.
 */
export function chooseEquipmentCategory(
  categories: readonly EquipmentCategoryLike[] | undefined,
  tier: "recall" | "possible" | "none",
): ChosenEquipmentCategory | null {
  const rows = categories ?? [];
  if (tier !== "none") {
    const safety = rows.find(
      (c) => /safety/i.test(c.name) && drivesSummary(c),
    );
    if (safety) return { id: safety.id, name: safety.name, drivesSummary: true };
  }
  const recommendation = rows.find(
    (c) => c.name.trim().toLowerCase() === "recommendation",
  );
  if (recommendation && (tier !== "none" || !drivesSummary(recommendation))) {
    return {
      id: recommendation.id,
      name: recommendation.name,
      drivesSummary: drivesSummary(recommendation),
    };
  }
  const nonDriving = rows.find((c) => !drivesSummary(c));
  if (nonDriving) {
    return { id: nonDriving.id, name: nonDriving.name, drivesSummary: false };
  }
  if (rows.length === 0) {
    return { id: "recommendation", name: "Recommendation", drivesSummary: false };
  }
  // A recall or possible recall still files under the tenant's first
  // category; a no-recalls comment does not file at all.
  if (tier === "none") return null;
  const fallback = rows[0];
  return { id: fallback.id, name: fallback.name, drivesSummary: drivesSummary(fallback) };
}

/** The date part of an ISO date/datetime, or the value as it came. */
export function equipmentDataDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^\d{4}-\d{2}-\d{2}/.exec(value);
  return match ? match[0] : value;
}

function noticeLine(notice: EquipmentRecallNotice): string {
  // Number, date and url are nullable in the host contract: quote what
  // the notice carries and omit the rest, never the word "null".
  const reference = [
    notice.number ? `Recall ${notice.number}` : null,
    equipmentDataDate(notice.date),
  ].filter((part): part is string => part !== null);
  const parts = [
    reference.length > 0 ? `${notice.title} (${reference.join(", ")})` : notice.title,
  ];
  if (notice.hazard) parts.push(`Hazard: ${notice.hazard}`);
  if (notice.remedy) parts.push(`Remedy: ${notice.remedy}`);
  if (notice.url) parts.push(notice.url);
  // Published hazard/remedy sentences usually end with a full stop of
  // their own; the join adds one, so strip the part's before joining.
  return parts.map((part) => part.replace(/\.+$/, "")).join(". ") + (notice.url ? "" : ".");
}

export interface EquipmentComment {
  title: string;
  comment: string;
}

/**
 * The report comment a tier proposes. English, dated, and scoped to what was
 * actually checked: a `none` result says no matching recall was found as of
 * the data date, never that the equipment is safe. The rating is not part of
 * this — adding the comment never touches it.
 */
export function buildEquipmentComment(input: {
  tier: "recall" | "possible" | "none";
  brand: string;
  model: string;
  serial?: string;
  notices: readonly EquipmentRecallNotice[];
  dataAsOf: string | null;
  checkedDate: string;
  /** Inspector confirmed on site the unit was made in or before this year. */
  confirmedMadeByYear?: number;
  /** Sources that actually held data; absent = unknown, never claimed. */
  sources?: { cpsc: boolean; healthCanada: boolean };
}): EquipmentComment {
  const equipment = `${input.brand} ${input.model}`;
  const serial = input.serial ? ` (serial ${input.serial})` : "";
  const dataDate = equipmentDataDate(input.dataAsOf) ?? input.checkedDate;
  // Provenance names only the sources that were actually searched: a
  // library that never synced Health Canada must not claim it did.
  const sourceNames = [
    ...(input.sources?.cpsc ? ["CPSC"] : []),
    ...(input.sources?.healthCanada ? ["Health Canada"] : []),
  ];
  const sourceText = sourceNames.length > 0 ? sourceNames.join(" and ") : "recall";
  const provenance = `Checked ${input.checkedDate}; ${sourceText} recall data as of ${dataDate}.`;
  // OGL–Canada attribution travels with any comment quoting a Health
  // Canada notice.
  const attribution = input.notices.some((n) => n.source === "health_canada")
    ? " Contains information licensed under the Open Government Licence – Canada."
    : "";
  if (input.tier === "none") {
    return {
      title: `No matching recall found: ${equipment}`,
      comment:
        `No matching recall was found as of ${dataDate} in the ${sourceText} notices held for the ${equipment}${serial}. ` +
        `${provenance}${input.sources?.cpsc
          ? " https://www.saferproducts.gov/"
          : input.sources?.healthCanada
            ? " https://recalls-rappels.canada.ca/en"
            : ""}`,
    };
  }
  const notices = input.notices.map(noticeLine).join(" ");
  if (input.tier === "recall") {
    return {
      title: `Recall: ${equipment}`,
      comment:
        `The ${equipment}${serial} is subject to a recall. ${notices} ${provenance}${attribution}`.trim(),
    };
  }
  const confirmed = input.confirmedMadeByYear !== undefined
    ? ` Confirmed on site: made in ${input.confirmedMadeByYear} or earlier.`
    : "";
  return {
    title: `Possible recall: ${equipment}`,
    comment:
      `A recall may apply to the ${equipment}${serial}. ` +
      `Verify applicability with the manufacturer before relying on this notice.${confirmed} ${notices} ${provenance}${attribution}`.trim(),
  };
}

/** Whether a tier's comment starts checked. Only a confirmed recall does. */
export function equipmentCommentPrechecked(tier: "recall" | "possible" | "none"): boolean {
  return tier === "recall";
}

/**
 * A stable key for one check's identity: brand, model and serial. Editing
 * any of those invalidates the conclusion; filling in the manufacture year
 * (the panel's own Use-year tap) or the inferred equipment type must not, or
 * the result would vanish under the inspector who just acted on it.
 */
export function equipmentInputHash(input: EquipmentRecallInput): string {
  return [input.brand, input.model, input.serial ?? "", input.fuel ?? ""]
    .map((part) => part.trim().toLowerCase())
    .join("|");
}

export interface EquipmentCheckSessionEntry {
  result: Extract<EquipmentRecallResult, { ok: true }>;
  /** The day the check ran (YYYY-MM-DD), quoted in the proposed comment. */
  checkedDate: string;
  /** The custom defect this session added for the proposal, once it is visible in the result. */
  commentId?: string;
  /** The proposal was added (pre-checked or by hand) in this session. */
  commentAdded?: boolean;
  /** The inspector unchecked the proposal; never re-add it behind their back. */
  commentDismissed?: boolean;
  /**
   * Proposal state remembered per tier, so a recheck that leaves a tier
   * and later returns to it restores that tier's added/dismissed state
   * instead of auto-adding a duplicate of a dismissed comment.
   */
  proposalByTier?: Partial<Record<
    string,
    { commentId?: string; commentAdded?: boolean; commentDismissed?: boolean }
  >>;
}

/**
 * Results for this session only, keyed by inspection + report + unit + section +
 * item + input hash — the same scope findings themselves are keyed by, so
 * two units (or sections) sharing an item id never share a conclusion.
 * Switching items and back does not re-query; editing the nameplate changes
 * the hash, so the old conclusion stops showing. Nothing here is persisted:
 * a recall conclusion is not stored, only the comment the inspector kept.
 */
const sessionCache = new Map<string, EquipmentCheckSessionEntry>();

export function equipmentSessionKey(
  inspectionId: string | undefined,
  unitId: string | null | undefined,
  sectionId: string | undefined,
  itemId: string,
  input: EquipmentRecallInput,
  reportId?: string,
): string {
  // JSON array: ids containing separators cannot collide across scopes.
  return JSON.stringify([
    inspectionId ?? "", reportId ?? "", unitId || "_default",
    sectionId ?? "", itemId, equipmentInputHash(input),
  ]);
}

/**
 * The session entry a recheck leaves behind. A same-tier recheck keeps
 * the proposal state: an added comment stays added, a dismissed one stays
 * dismissed. A tier change is a new conclusion with its own proposal, so
 * the old comment id and added/dismissed flags do not carry into it —
 * the comment already on the item stays there, but the new proposal
 * starts unchecked (or pre-checked, for a confirmed recall) on its own.
 * The old tier's state is remembered under its tier, though: if a later
 * recheck returns to it, its added/dismissed state comes back with it,
 * so a dismissed (and possibly edited) comment is never auto-added again
 * as a duplicate.
 */
export function recheckedEquipmentSessionEntry(
  previous: EquipmentCheckSessionEntry | undefined,
  result: Extract<EquipmentRecallResult, { ok: true }>,
  checkedDate: string,
): EquipmentCheckSessionEntry {
  if (!previous) return { result, checkedDate };
  if (previous.result.tier === result.tier) {
    return { ...previous, result, checkedDate };
  }
  const proposalByTier = {
    ...previous.proposalByTier,
    [previous.result.tier]: {
      ...(previous.commentId !== undefined ? { commentId: previous.commentId } : {}),
      ...(previous.commentAdded !== undefined ? { commentAdded: previous.commentAdded } : {}),
      ...(previous.commentDismissed !== undefined
        ? { commentDismissed: previous.commentDismissed }
        : {}),
    },
  };
  return {
    result,
    checkedDate,
    proposalByTier,
    ...proposalByTier[result.tier],
  };
}

export function readEquipmentSession(key: string): EquipmentCheckSessionEntry | undefined {
  return sessionCache.get(key);
}

export function writeEquipmentSession(key: string, entry: EquipmentCheckSessionEntry): void {
  sessionCache.set(key, entry);
}

/** Test seam: the cache is module state, so a spec starts from a clean session. */
export function clearEquipmentSessionCache(): void {
  sessionCache.clear();
}

/**
 * Reading the recognized equipment fields: a field reference is either the
 * attribute itself or its id, and a recorded value may be text, a number,
 * or absent. Structural types keep this module free of the recognition
 * contract the panel imports.
 */
export function equipmentFieldId(
  field: { id: string } | string | undefined,
): string | undefined {
  if (!field) return undefined;
  return typeof field === "string" ? field : field.id;
}

export function equipmentFieldType(
  field: { id: string; type?: string } | string | undefined,
  attributes: readonly { id: string; type?: string }[],
): string | undefined {
  if (!field) return undefined;
  if (typeof field !== "string") return field.type;
  return attributes.find((a) => a.id === field)?.type;
}

export function equipmentTextValue(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

export function equipmentNumberValue(value: string | number | null | undefined): number | undefined {
  const parsed = typeof value === "number" ? value : Number(equipmentTextValue(value));
  return Number.isFinite(parsed) && equipmentTextValue(value) !== "" ? parsed : undefined;
}

export function equipmentToday(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** Whole days between the data date and today (YYYY-MM-DD), or null when unreadable. */
export function equipmentDataAgeDays(
  dataAsOf: string | null | undefined,
  today: string,
): number | null {
  const dataDate = equipmentDataDate(dataAsOf);
  if (!dataDate || !/^\d{4}-\d{2}-\d{2}$/.test(dataDate)) return null;
  const from = Date.parse(`${dataDate}T00:00:00Z`);
  const to = Date.parse(`${today}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to)) return null;
  return Math.max(0, Math.round((to - from) / 86_400_000));
}

const MONTH_ABBREVIATIONS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/**
 * The manufacture-date value a decoded candidate writes: "Mar 2015" for a
 * text field, the first of the month for a date field (the day is not
 * known, and the sheet says the month), the bare year when no month
 * decoded. Report values stay English like every other recorded value.
 */
export function equipmentManufactureDateValue(
  candidate: { year: number; month?: number },
  fieldType: string | undefined,
): string {
  if (!candidate.month || candidate.month < 1 || candidate.month > 12) {
    return fieldType === "date" ? `${candidate.year}-01-01` : String(candidate.year);
  }
  if (fieldType === "date") {
    return `${candidate.year}-${String(candidate.month).padStart(2, "0")}-01`;
  }
  return `${MONTH_ABBREVIATIONS[candidate.month - 1]} ${candidate.year}`;
}

/** The manufacture year a recorded manufacture-date value names, when readable. */
export function equipmentManufactureYearOf(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const match = /(?:19|20)\d{2}/.exec(value);
  return match ? Number(match[0]) : undefined;
}
