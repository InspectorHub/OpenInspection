// Template editor "Custom items" list (rating-model scheme v11.6, §9) — the
// template-level list where the owner reviews what the one-time backfill
// inferred: per-word "Needs review" marks on guessed defect classes (confirm
// or uncheck each word), order-deviation flags ([Fix order] / [Keep this
// order]), and per-item [Restore follow]. The list is the backfill prompt's
// [Go to list] target and the template list's "needs review" badge target.
// It reads markers only — never re-infers: a word the owner unchecked is
// recorded in `nonDefectOptions`, so the resolver keeps it neutral instead
// of re-deriving a defect from its label, and it can be marked defect
// again from the same list.
import { useMemo, useState } from "react";
import { Button } from "@core/shared-ui";
import { findOrderDeviation, orderLevelsGoodToBad, resolveItemLevels } from "@core/field-ui/shared/rating-levels";
import { m } from "~/paraglide/messages";
import type { RatingLevel, TemplateItem, TemplateSection } from "~/components/template/types";

type Filter = "all" | "custom" | "review" | "reversed";

interface ListRow {
  item: TemplateItem;
  sectionId: string;
  sectionTitle: string;
  words: string[];
  defectWords: string[];
  nonDefectWords: string[];
  pendingWords: string[];
  orderDeviates: boolean;
  orderConfirmed: boolean;
  isCustom: boolean;
}

export function CustomItemsList({
  sections,
  standardLevels,
  updateSections,
  onJumpToItem,
  onCustomizeItem,
}: {
  sections: TemplateSection[];
  standardLevels: RatingLevel[];
  updateSections: (fn: (s: TemplateSection[]) => TemplateSection[]) => void;
  onJumpToItem: (sectionId: string, itemId: string) => void;
  /** Per-item rating editor (§8) — a button beside the list opens the
   *  editor for that row's item. */
  onCustomizeItem?: (itemId: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const standardLabels = useMemo(() => standardLevels.map((l) => l.label), [standardLevels]);

  const rows = useMemo<ListRow[]>(() => {
    const out: ListRow[] = [];
    for (const section of sections) {
      for (const item of section.items) {
        if (item.type !== "rich") continue;
        const custom = item.ratingCustom ?? null;
        const resolved = resolveItemLevels(standardLevels, item);
        const deviates = custom ? !findOrderDeviation(resolved).ok : false;
        out.push({
          item,
          sectionId: section.id,
          sectionTitle: section.title,
          words: item.ratingOptions ?? [],
          defectWords: custom?.defectOptions ?? [],
          nonDefectWords: custom?.nonDefectOptions ?? [],
          pendingWords: custom?.pendingDefectReview ?? [],
          orderDeviates: deviates,
          orderConfirmed: custom?.orderDeviationConfirmed === true,
          isCustom: custom !== null,
        });
      }
    }
    return out;
  }, [sections, standardLevels]);

  const counts = useMemo(() => {
    let custom = 0;
    let review = 0;
    let reversed = 0;
    for (const row of rows) {
      if (row.isCustom) custom += 1;
      review += row.pendingWords.length;
      if (row.orderDeviates && !row.orderConfirmed) reversed += 1;
    }
    return { custom, review, reversed };
  }, [rows]);

  const q = search.trim().toLowerCase();
  const visible = rows.filter((row) => {
    if (q && !row.item.label.toLowerCase().includes(q)) return false;
    if (filter === "custom") return row.isCustom;
    if (filter === "review") return row.pendingWords.length > 0;
    if (filter === "reversed") return row.orderDeviates && !row.orderConfirmed;
    return true;
  });

  // All mutations go through `updateSections` (cross-section: the list spans
  // every section, while `updateItem` only sees the active one). Each patch
  // replaces the marker wholesale — a marker is one decision, not a merge.
  const patchItem = (itemId: string, patch: (item: TemplateItem) => void) => {
    updateSections((s) => {
      for (const sec of s) {
        const it = sec.items.find((i) => i.id === itemId);
        if (it) { patch(it); break; }
      }
      return s;
    });
  };
  const confirmWord = (row: ListRow, word: string) => {
    patchItem(row.item.id, (it) => {
      const next = (it.ratingCustom?.pendingDefectReview ?? []).filter((w) => w !== word);
      const custom = { ...it.ratingCustom };
      if (next.length) custom.pendingDefectReview = next;
      else delete custom.pendingDefectReview;
      it.ratingCustom = custom;
    });
  };
  // Unchecking is a decision, not a deletion: the word moves to
  // `nonDefectOptions`, or the resolver would derive defect from its label
  // again (same-label level or keyword) and the summary would keep
  // counting it. Marking it defect again moves it back.
  const uncheckWord = (row: ListRow, word: string) => {
    patchItem(row.item.id, (it) => {
      const custom = { ...it.ratingCustom };
      const defect = (custom.defectOptions ?? []).filter((w) => w !== word);
      if (defect.length) custom.defectOptions = defect;
      else delete custom.defectOptions;
      const pending = (custom.pendingDefectReview ?? []).filter((w) => w !== word);
      if (pending.length) custom.pendingDefectReview = pending;
      else delete custom.pendingDefectReview;
      const nonDefect = (custom.nonDefectOptions ?? []).filter((w) => w !== word);
      custom.nonDefectOptions = [...nonDefect, word];
      it.ratingCustom = custom;
    });
  };
  const markDefectWord = (row: ListRow, word: string) => {
    patchItem(row.item.id, (it) => {
      const custom = { ...it.ratingCustom };
      const nonDefect = (custom.nonDefectOptions ?? []).filter((w) => w !== word);
      if (nonDefect.length) custom.nonDefectOptions = nonDefect;
      else delete custom.nonDefectOptions;
      const defect = (custom.defectOptions ?? []).filter((w) => w !== word);
      custom.defectOptions = [...defect, word];
      it.ratingCustom = custom;
    });
  };
  const fixOrder = (row: ListRow) => {
    // Reorder only the severity-bearing words among their own slots (see
    // `orderLevelsGoodToBad`); exempt words keep their positions.
    const resolved = resolveItemLevels(standardLevels, row.item);
    const words = orderLevelsGoodToBad(resolved).map((l) => l.label ?? l.id);
    patchItem(row.item.id, (it) => { it.ratingOptions = words; });
  };
  const keepOrder = (row: ListRow) => {
    patchItem(row.item.id, (it) => {
      it.ratingCustom = { ...it.ratingCustom, orderDeviationConfirmed: true };
    });
  };
  const restoreFollow = (row: ListRow) => {
    patchItem(row.item.id, (it) => {
      delete it.ratingCustom;
      it.ratingOptions = [...standardLabels];
    });
  };

  const filters: { id: Filter; label: string }[] = [
    { id: "all", label: m.templates_edit_custom_filter_all() },
    { id: "custom", label: m.templates_edit_custom_filter_custom() },
    { id: "review", label: m.templates_edit_custom_filter_review() },
    { id: "reversed", label: m.templates_edit_custom_filter_reversed() },
  ];

  return (
    <div className="space-y-3" data-testid="custom-items-list">
      <p className="text-[12px] text-ih-fg-3">{m.templates_edit_custom_items_intro()}</p>
      <p className="text-[12px] font-bold text-ih-fg-1">
        {m.templates_edit_custom_counts({ custom: counts.custom, review: counts.review, reversed: counts.reversed })}
      </p>
      <input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder={m.templates_edit_custom_search_placeholder()}
        aria-label={m.templates_edit_custom_search_placeholder()}
        className="w-full rounded-md border border-ih-border bg-ih-bg-app px-3 py-2 text-[13px] text-ih-fg-1"
      />
      <div className="flex flex-wrap gap-2" role="group" aria-label={m.templates_edit_custom_items()}>
        {filters.map((f) => (
          <Button
            key={f.id}
            variant={filter === f.id ? "primary" : "secondary"}
            size="sm"
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </Button>
        ))}
      </div>
      {visible.length === 0 && (
        <p className="text-[13px] text-ih-fg-3">{m.templates_edit_custom_items_empty()}</p>
      )}
      <ul className="space-y-3">
        {visible.map((row) => (
          <li key={row.item.id} className="rounded-md border border-ih-border bg-ih-bg-app p-3 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <button
                type="button"
                onClick={() => onJumpToItem(row.sectionId, row.item.id)}
                className="min-w-0 text-left hover:underline"
                title={m.templates_edit_custom_open_item()}
              >
                <span className="block truncate text-[13px] font-bold text-ih-fg-1">{row.item.label}</span>
                <span className="block truncate text-[11px] text-ih-fg-3">{row.sectionTitle}</span>
              </button>
              <div className="flex shrink-0 gap-2">
                {onCustomizeItem && (
                  <Button variant="secondary" size="sm" onClick={() => onCustomizeItem(row.item.id)}>
                    {m.templates_edit_custom_customize()}
                  </Button>
                )}
                {row.isCustom && (
                  <Button variant="ghost" size="sm" onClick={() => restoreFollow(row)}>
                    {m.templates_edit_custom_restore_follow()}
                  </Button>
                )}
              </div>
            </div>
            {!row.isCustom && (
              <p className="text-[12px] text-ih-fg-3">{m.templates_edit_custom_follow_hint()}</p>
            )}
            {row.isCustom && (
              <>
                <ul className="flex flex-wrap gap-1.5">
                  {row.words.map((word) => {
                    const isDefect = row.defectWords.includes(word);
                    const isNonDefect = row.nonDefectWords.includes(word);
                    const needsReview = row.pendingWords.includes(word);
                    return (
                      <li
                        key={word}
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] ${
                          isDefect
                            ? "border-ih-bad bg-ih-bad-bg text-ih-bad-fg font-bold"
                            : "border-ih-border bg-ih-bg-card text-ih-fg-1"
                        }`}
                      >
                        <span>{word}</span>
                        {isDefect && <span>· {m.templates_edit_custom_word_defect()}</span>}
                        {isNonDefect && (
                          <span className="inline-flex items-center gap-1">
                            <span>· {m.templates_edit_custom_word_not_defect()}</span>
                            <button
                              type="button"
                              onClick={() => markDefectWord(row, word)}
                              className="underline hover:text-ih-fg-1"
                            >
                              {m.templates_edit_custom_word_mark_defect()}
                            </button>
                          </span>
                        )}
                        {needsReview && (
                          <span className="inline-flex items-center gap-1">
                            <span className="text-ih-watch-fg">· {m.templates_edit_custom_word_review()}</span>
                            <button
                              type="button"
                              onClick={() => confirmWord(row, word)}
                              className="underline hover:text-ih-fg-1"
                            >
                              {m.templates_edit_custom_word_confirm()}
                            </button>
                            <button
                              type="button"
                              onClick={() => uncheckWord(row, word)}
                              className="underline hover:text-ih-fg-1"
                            >
                              {m.templates_edit_custom_word_uncheck()}
                            </button>
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {row.orderDeviates && !row.orderConfirmed && (
                  <div className="rounded-md border border-ih-watch bg-ih-watch-bg px-3 py-2 text-[12px] text-ih-watch-fg space-y-2">
                    <p>{m.templates_edit_custom_order_reversed()}</p>
                    <div className="flex gap-2">
                      <Button variant="secondary" size="sm" onClick={() => fixOrder(row)}>
                        {m.templates_edit_custom_order_fix()}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => keepOrder(row)}>
                        {m.templates_edit_custom_order_keep()}
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
