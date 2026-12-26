export interface Template {
  id: string;
  name: string;
  version: number;
  description?: string;
  source?: string;
  marketplaceTemplateId?: string;
  upstreamUpdateAvailable?: boolean;
  usageCount?: number;
  itemCount?: number;
  /** Rating-model scheme v11.6, §9 — the list badge's data, computed by the
   *  list endpoint off the stored schema: whether the template still has
   *  unreviewed backfill work, and how many guessed defect words await
   *  per-word review. Absent on rows from an older server. */
  ratingReview?: { pending: boolean; guessedWords: number };
  createdAt?: string;
  updatedAt?: string;
  /** State or country the template is written to, null for general-purpose.
   *  The Recommended badge is general-purpose only (`template-order.ts`). */
  jurisdiction?: string | null;
  /** Epoch ms the template stopped being offered, or null while it is. */
  retiredAt?: number | null;
  schema?: {
    schemaVersion?: number;
    sections?: { id: string; title?: string; name?: string; items?: unknown[] }[];
  };
}

export type SortKey = "name" | "date" | "usage";

export function countItems(t: Template): number {
  if (t.itemCount != null) return t.itemCount;
  const sections = t.schema?.sections;
  if (!Array.isArray(sections)) return 0;
  return sections.reduce((acc, s) => acc + (Array.isArray(s.items) ? s.items.length : 0), 0);
}
