// Repair Request Builder — shared types, pure helpers and the gated-state
// copy. Extracted verbatim from ../RepairBuilderSection (this file sits on
// the size ratchet). Behavior-preserving: bodies are byte-identical moves;
// `RepairBuilderSection` re-exports the public names so existing import
// sites keep working.

import { m } from "~/paraglide/messages";
import type { RepairActionTag } from "~/lib/repair-action-tag";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface Defect {
  findingKey: string;
  sectionId: string;
  sectionTitle: string;
  itemId: string;
  itemLabel: string;
  // IA-55 — the defect's own title + location, so the list is distinguishable
  // and locatable (both snapshotted onto the item when added).
  defectTitle: string;
  location: string | null;
  comment: string;
  category: "safety" | "recommendation" | "maintenance";
  // IA-42 — the rating-axis severity of the parent item (getRatingBucket
  // domain). Distinct from `category`; drives the real "Severity" sort.
  severityBucket: "satisfactory" | "monitor" | "defect" | "other";
  // IA-57 — the recommended trade as a resolved label ("licensed roofer"),
  // snapshotted onto the item so the shared list names the trade to send.
  trade: string | null;
  // No estimate fields, deliberately. The builder's only money field is the
  // client's own credit request; a supplied cost figure rendered beside it
  // reads as the inspection company's price for the repair.
}

export interface RepairRequestItem {
  id: string;
  findingKey: string;
  sectionTitle: string;
  itemLabel: string;
  commentSnapshot: string | null;
  requestedCreditCents: number | null;
  note: string | null;
  sortOrder: number | null;
  /** #275 — repair / replace / fund / other; null when the buyer never tagged it. */
  repairActionTag: RepairActionTag | null;
}

export interface RepairRequest {
  id: string;
  inspectionId: string;
  tenantId?: string;
  customIntro: string | null;
  shareToken: string | null;
  items?: RepairRequestItem[];
}

export type LoaderResult =
  // #275 — `quickPhrases` is the tenant's stored list, VERBATIM: null means
  // "never configured" (show the seeded defaults) and [] means "the tenant
  // turned the buttons off". Both client entry points must carry it or the
  // buttons appear on /repair-builder/… and vanish inside the Hub.
  | { kind: "ok"; defects: Defect[]; mine: RepairRequest[]; tenant: string; id: string; token: string | null; quickPhrases: string[] | null }
  | { kind: "no_access" }
  | { kind: "not_published" }
  | { kind: "forbidden" }
  | { kind: "error" };

// ---------------------------------------------------------------------------
// Pure helpers — exported for unit tests
// ---------------------------------------------------------------------------

export function builderCreditTotal(
  items: { requestedCreditCents?: number | null }[],
): number {
  return items.reduce((sum, it) => sum + (it.requestedCreditCents ?? 0), 0);
}

// IA-42 — the CATEGORY axis (safety/recommendation/maintenance). Renamed from
// the misleading SEVERITY_RANK: it never ranked severity, it ranked category.
const CATEGORY_RANK: Record<string, number> = {
  safety: 0,
  recommendation: 1,
  maintenance: 2,
};

// IA-42 — the real SEVERITY axis (getRatingBucket domain), worst first.
// 'other' is the not-applicable bucket (NI/NP), so it sorts last.
const SEVERITY_RANK: Record<string, number> = {
  defect: 0,
  monitor: 1,
  satisfactory: 2,
  other: 3,
};

export type SortKey = "section" | "category" | "severity";

export function sortDefects(defects: Defect[], key: SortKey): Defect[] {
  const copy = [...defects];
  if (key === "section") {
    copy.sort((a, b) => a.sectionTitle.localeCompare(b.sectionTitle));
  } else if (key === "category") {
    copy.sort((a, b) => (CATEGORY_RANK[a.category] ?? 9) - (CATEGORY_RANK[b.category] ?? 9));
  } else {
    copy.sort((a, b) => (SEVERITY_RANK[a.severityBucket] ?? 9) - (SEVERITY_RANK[b.severityBucket] ?? 9));
  }
  return copy;
}

export function toggleSelected(set: Set<string>, key: string): Set<string> {
  const next = new Set(set);
  if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }
  return next;
}

/**
 * Pure adapter: maps the loader's ok-payload into the props the builder needs.
 * Kept trivial/pure for unit testing.
 */
export function repairBuilderSectionProps(data: {
  defects: Defect[];
  mine: RepairRequest[];
}): { defects: Defect[]; mine: RepairRequest[] } {
  return { defects: data.defects, mine: data.mine };
}

// ---------------------------------------------------------------------------
// Component helpers
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Section entry — gated states OR the builder UI
// ---------------------------------------------------------------------------

// Gated states (everything except `ok`) render the same centered mini-card,
// differing only in title + body copy. Built inside a function (not a module
// const) so the localized message thunks resolve per-request, not at import.
export function gatedStates(): Record<
  Exclude<LoaderResult["kind"], "ok">,
  { title: string; message: string }
> {
  return {
    no_access: {
      title: m.portal_repair_gate_no_access_title(),
      message: m.portal_repair_gate_no_access_body(),
    },
    not_published: {
      title: m.portal_repair_gate_not_published_title(),
      message: m.portal_repair_gate_not_published_body(),
    },
    forbidden: {
      title: m.portal_repair_gate_forbidden_title(),
      message: m.portal_repair_gate_forbidden_body(),
    },
    error: {
      title: m.portal_repair_gate_error_title(),
      message: m.portal_repair_gate_error_body(),
    },
  };
}
