// Per-item rating options editor (rating-model scheme v11.6, §8 — the
// "Customize rating options" entry). The word list opens pre-filled with
// the template standard's labels; the owner edits, never types from an
// empty table. Add / remove / rename words (max 9), each with an
// abbreviation and a defect-class checkbox. The button preview and the
// abbreviation inputs' initial values both come from `resolveItemLevels`
// (via the draft helpers) — the single source of truth, never a local
// re-implementation. Saving is blocked while the order runs opposite to
// good → bad, until the owner fixes the order or explicitly keeps it.
import { useEffect, useState } from "react";
import { Button, Icon, IconButton, Modal } from "@core/shared-ui";
import { findOrderDeviation } from "@core/field-ui/shared/rating-levels";
import { m } from "~/paraglide/messages";
import type { RatingLevel, TemplateItem } from "~/components/template/types";
import {
  MAX_CUSTOM_WORDS,
  applyFixOrder,
  buildDraft,
  computeSavePayload,
  effectiveAbbreviation,
  fixAbbreviationConflict,
  resolveDraftLevels,
  suggestDefect,
  validateDraft,
  type DraftError,
  type PerItemRatingDraft,
} from "~/components/template/per-item-rating-draft";

export function PerItemRatingEditor({
  open,
  item,
  standardLevels,
  onClose,
  onSave,
}: {
  open: boolean;
  item: TemplateItem | null;
  standardLevels: RatingLevel[];
  onClose: () => void;
  /** The editor only patches state; the route's save persists it. */
  onSave: (itemId: string, ratingOptions: string[], ratingCustom: NonNullable<TemplateItem["ratingCustom"]>) => void;
}) {
  const [draft, setDraft] = useState<PerItemRatingDraft | null>(null);
  const [orderWarning, setOrderWarning] = useState(false);
  const [error, setError] = useState<DraftError | null>(null);
  const [nextKey, setNextKey] = useState(0);

  // Seed the draft whenever the modal opens for an item.
  useEffect(() => {
    if (!open || !item) return;
    const seeded = buildDraft(item, standardLevels);
    setDraft(seeded);
    setNextKey(seeded.words.length);
    setOrderWarning(false);
    setError(null);
    // The standard is fixed while the modal is open; re-seed only on a new
    // item or a reopen, like RatingSystemEditor's seed effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item?.id]);

  if (!open || !item || !draft) return null;

  // Any change that can move the resolved order clears the confirmation, so
  // a changed order warns again (§8: warn once per item, re-warn on change).
  const patchDraft = (
    fn: (d: PerItemRatingDraft) => PerItemRatingDraft,
    clearConfirmation = true,
  ) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = fn(prev);
      return clearConfirmation ? { ...next, orderConfirmed: false } : next;
    });
    setError(null);
  };

  const setRowLabel = (key: number, label: string) => {
    patchDraft((d) => ({
      ...d,
      words: d.words.map((w) => {
        if (w.key !== key) return w;
        // A rename re-runs the defect pre-check and re-derives the
        // abbreviation, unless the owner already decided that row by hand.
        const next = { ...w, label };
        if (!w.defectTouched) next.defect = suggestDefect(label, standardLevels);
        return next;
      }),
    }));
  };

  const preview = resolveDraftLevels(standardLevels, draft);
  const deviates = !findOrderDeviation(preview).ok;

  const errorText = (e: DraftError): string => {
    switch (e.code) {
      case "empty-word": return m.templates_edit_custom_editor_error_empty_word();
      case "duplicate-word": return m.templates_edit_custom_editor_error_duplicate_word({ word: e.word });
      case "missing-abbr": return m.templates_edit_custom_editor_error_missing_abbr();
      case "duplicate-abbr": return m.rating_editor_abbr_duplicate({ abbr: e.abbr });
      case "max-words": return m.templates_edit_custom_editor_error_max_words();
    }
  };

  const doSave = (keepOrder: boolean) => {
    const err = validateDraft(draft, standardLevels);
    if (err) { setError(err); return; }
    if (deviates && !draft.orderConfirmed && !keepOrder) {
      setOrderWarning(true);
      return;
    }
    const payload = computeSavePayload(item, { ...draft, orderConfirmed: draft.orderConfirmed || keepOrder }, standardLevels);
    onSave(item.id, payload.ratingOptions, payload.ratingCustom);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={m.templates_edit_custom_editor_title({ label: item.label })}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{m.common_cancel()}</Button>
          <Button variant="primary" onClick={() => doSave(false)}>{m.common_save()}</Button>
        </>
      }
    >
      <div className="space-y-4" data-testid="per-item-rating-editor">
        <p className="text-[12px] text-ih-fg-3">{m.templates_edit_custom_editor_intro()}</p>

        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-ih-fg-3">
            <span className="flex-1 min-w-0">{m.templates_edit_custom_editor_word()}</span>
            <span className="w-16 shrink-0">{m.templates_edit_custom_editor_abbr_short()}</span>
            <span className="w-14 shrink-0 text-center">{m.templates_edit_custom_editor_defect()}</span>
            <span className="w-[76px] shrink-0" />
          </div>
          {draft.words.map((row, i) => (
            <div key={row.key} className="flex items-center gap-2">
              <input
                value={row.label}
                onChange={(e) => setRowLabel(row.key, e.target.value)}
                placeholder={m.templates_edit_custom_editor_word()}
                maxLength={40}
                aria-label={m.templates_edit_custom_editor_word()}
                data-testid="custom-rating-word-label"
                className="flex-1 min-w-0 h-9 px-2 rounded-md border border-ih-border bg-ih-bg-card text-[16px] text-ih-fg-1 focus:shadow-ih-focus focus:border-ih-primary outline-none"
              />
              <input
                value={effectiveAbbreviation(row, standardLevels)}
                onChange={(e) =>
                  patchDraft((d) => ({
                    ...d,
                    words: d.words.map((w) => (w.key === row.key ? { ...w, abbr: e.target.value, abbrEdited: true } : w)),
                  }), false)
                }
                onBlur={() => {
                  if (row.abbrEdited) setDraft((prev) => (prev ? fixAbbreviationConflict(prev, row.key, standardLevels) : prev));
                }}
                placeholder={m.templates_edit_custom_editor_abbr()}
                maxLength={8}
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                aria-label={m.templates_edit_custom_editor_abbr()}
                data-testid="custom-rating-word-abbr"
                className="w-16 shrink-0 h-9 px-2 rounded-md border border-ih-border bg-ih-bg-card text-[16px] font-bold uppercase text-ih-fg-1 focus:shadow-ih-focus focus:border-ih-primary outline-none"
              />
              <label className="w-14 shrink-0 flex justify-center" title={m.templates_edit_custom_editor_defect()}>
                <input
                  type="checkbox"
                  checked={row.defect}
                  onChange={(e) =>
                    patchDraft((d) => ({
                      ...d,
                      words: d.words.map((w) => (w.key === row.key ? { ...w, defect: e.target.checked, defectTouched: true } : w)),
                    }))
                  }
                  aria-label={m.templates_edit_custom_editor_defect()}
                  data-testid="custom-rating-word-defect"
                  className="h-4 w-4 accent-ih-bad-fg"
                />
              </label>
              <div className="w-[76px] shrink-0 flex items-center">
                <IconButton
                  aria-label={m.templates_edit_custom_editor_move_up()}
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    patchDraft((d) => {
                      const words = [...d.words];
                      const j = words.findIndex((w) => w.key === row.key);
                      if (j <= 0) return d;
                      [words[j - 1], words[j]] = [words[j], words[j - 1]];
                      return { ...d, words };
                    })
                  }
                  disabled={i === 0}
                  title={m.templates_edit_custom_editor_move_up()}
                  className="w-6 text-ih-fg-4 hover:text-ih-fg-1"
                >
                  <Icon name="chevU" size={14} />
                </IconButton>
                <IconButton
                  aria-label={m.templates_edit_custom_editor_move_down()}
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    patchDraft((d) => {
                      const words = [...d.words];
                      const j = words.findIndex((w) => w.key === row.key);
                      if (j < 0 || j >= words.length - 1) return d;
                      [words[j], words[j + 1]] = [words[j + 1], words[j]];
                      return { ...d, words };
                    })
                  }
                  disabled={i === draft.words.length - 1}
                  title={m.templates_edit_custom_editor_move_down()}
                  className="w-6 text-ih-fg-4 hover:text-ih-fg-1"
                >
                  <Icon name="chevD" size={14} />
                </IconButton>
                <IconButton
                  aria-label={m.templates_edit_custom_editor_remove()}
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    patchDraft((d) => ({ ...d, words: d.words.filter((w) => w.key !== row.key) }))
                  }
                  disabled={draft.words.length <= 1}
                  title={m.templates_edit_custom_editor_remove()}
                  className="w-6 text-ih-fg-4 hover:text-ih-bad-fg"
                >
                  <Icon name="x" size={14} />
                </IconButton>
              </div>
            </div>
          ))}
        </div>

        {draft.words.length < MAX_CUSTOM_WORDS && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              const key = nextKey;
              setNextKey(key + 1);
              patchDraft((d) => ({
                ...d,
                words: [...d.words, { key, label: "", abbr: "", abbrEdited: false, defect: false, defectTouched: false }],
              }));
            }}
            className="w-full h-8 rounded-lg border-dashed text-[12px] text-ih-fg-3 hover:text-ih-primary-text hover:border-ih-primary"
          >
            {m.templates_edit_custom_editor_add()}
          </Button>
        )}

        {/* Button preview — the resolved levels, with their colors. A
            defect-marked word renders in the bad tone; an unclassified new
            word renders neutral. */}
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-ih-fg-3 mb-2">
            {m.templates_edit_custom_editor_preview()}
          </p>
          <div className="flex flex-wrap gap-2" data-testid="custom-rating-preview">
            {preview.map((level, i) => (
              <span
                // Keyed by the draft row's stable key (labels can duplicate
                // while the owner edits; the index alone is not stable).
                key={draft.words[i]?.key ?? level.id}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] font-bold ${
                  level.color ? "text-white" : "border border-ih-border bg-ih-bg-app text-ih-fg-1"
                }`}
                style={level.color ? { backgroundColor: level.color } : undefined}
              >
                <span className="font-mono text-[11px] opacity-80">{level.abbreviation}</span>
                {level.label}
              </span>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-ih-fg-3">{m.templates_edit_custom_editor_preview_hint()}</p>
        </div>

        {/* §8 order warning — blocking: the order runs opposite to good →
            bad. [Fix order] reorders the severity-bearing words good → bad
            and leaves the save for the owner to retry; [Keep this order]
            stores the confirmation on the item's marker and saves. */}
        {orderWarning && (
          <div className="px-3 py-2 rounded-lg bg-ih-watch-bg border border-ih-watch text-[12px] text-ih-watch-fg space-y-2" role="alert">
            <p>{m.templates_edit_custom_editor_order_warning()}</p>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setDraft((prev) => (prev ? applyFixOrder(prev, standardLevels) : prev));
                  setOrderWarning(false);
                }}
              >
                {m.templates_edit_custom_order_fix()}
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setOrderWarning(false);
                  doSave(true);
                }}
              >
                {m.templates_edit_custom_order_keep()}
              </Button>
            </div>
          </div>
        )}

        {error && (
          <div className="px-3 py-2 rounded-lg bg-ih-bad-bg border border-ih-bad text-[12px] text-ih-bad-fg">
            {errorText(error)}
          </div>
        )}
      </div>
    </Modal>
  );
}
