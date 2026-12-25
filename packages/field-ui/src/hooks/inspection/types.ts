/**
 * Shared types for the inspection-editor state hook.
 *
 * Split out of `../useInspection.ts` (file-size cap). `useInspection.ts`
 * re-exports them, so existing import sites are unchanged.
 */
import type { RatingCustom } from "../../shared/template-schema";
import type { DefaultWhen } from "../../shared/default-inclusion";

export interface RatingLevel {
  id: string;
  label: string;
  name?: string;
  abbreviation?: string;
  color: string;
  severity?: string;
  isDefect?: boolean;
  description?: string;
  pausesAdvance?: boolean;
}

export interface SchemaItem {
  id: string;
  label: string;
  name?: string;
  type: string;
  tabs?: {
    information?: CannedComment[];
    limitations?: CannedComment[];
    defects?: CannedDefect[];
  };
  ratingOptions?: string[];
  /** Rating-model scheme v11.6, §1 — explicit per-item override marker. */
  ratingCustom?: RatingCustom;
  source?: string;
}

interface CannedComment {
  id: string;
  title: string;
  comment: string;
  default: boolean;
  defaultWhen?: DefaultWhen;
}

interface CannedDefect {
  id: string;
  title: string;
  comment: string;
  category: string;
  location: string;
  photos: string[];
  default: boolean;
  defaultWhen?: DefaultWhen;
}

export interface SchemaSection {
  id: string;
  title: string;
  name?: string;
  items: SchemaItem[];
}

export interface Inspection {
  id: string;
  propertyAddress?: string;
  clientName?: string;
  clientEmail?: string;
  date?: string;
  scheduledDate?: string;
  createdAt?: string;
  status?: string;
  propertyType?: string;
  teamMode?: boolean;
  paymentRequired?: boolean;
  agreementRequired?: boolean;
  templateSnapshot?: unknown;
  [key: string]: unknown;
}

export interface InspectionSchema {
  sections: SchemaSection[];
}

export type ResultMap = Record<string, Record<string, unknown>>;

export type SaveStatus = "idle" | "saving" | "saved" | "saved-local" | "error";

export type ActiveView = "items" | "property";

export type ItemFilter = "all" | "unrated" | "issues" | "flagged";

export interface UseInspectionOptions {
  inspection: Record<string, unknown>;
  schema: InspectionSchema;
  results: ResultMap;
  /**
   * BCP-47 display locale, from the session context the SERVER sent. Required
   * rather than optional on purpose (IA-92): an omitted locale is exactly what
   * falls back to a runtime default, so the type is the guard.
   */
  locale: string;
  ratingLevels?: RatingLevel[];
  /**
   * Phase U (Batch C1) — the active per-unit scope. `null`/undefined (default)
   * = the `_default` common scope, so behavior is byte-identical to before this
   * change. When a unit is active, `getResult` resolves the composite key under
   * that unit and never falls back to the collision-prone bare itemId. The
   * editor (inspection-edit.tsx) owns this state; the scope switcher UI lands in
   * Batch C2.
   */
  activeUnitId?: string | null;
}
