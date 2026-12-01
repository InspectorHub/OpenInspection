import { safeCssColor } from "@core/field-ui/lib/readable-text";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, Button, IconButton, Icon } from "@core/shared-ui";
import type { Severity } from "@core/field-ui/lib/severity";
import { SEVERITIES, SEVERITY_LABEL, SEVERITY_DOT } from "@core/field-ui/lib/severity";
import { findOrderDeviation, orderLevelsGoodToBad } from "@core/field-ui/shared/rating-levels";
import { useGuardedSubmit } from "~/hooks/useGuardedSubmit";
import { m } from "~/paraglide/messages";

/* ------------------------------------------------------------------ */
/*  Types + presets (mirrors server CreateRatingSystemSchema)         */
/* ------------------------------------------------------------------ */

export interface EditorLevel {
  id?: string;
  abbreviation: string;
  label: string;
  color: string;
  severity: Severity;
  isDefect: boolean;
  pausesAdvance?: boolean;
  hotkey?: string;
}

export interface EditorSystem {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  isDefault?: boolean;
  levels: EditorLevel[];
  /** Rating-model scheme v11.6, §8 — the order-deviation confirmation lives
   *  on the standard object; the editor seeds from it and clears it on any
   *  reorder, so a changed order warns again. */
  orderDeviationConfirmed?: boolean;
}

/** A template that still resolves through this library row (scheme §6
 *  guardrail): bound by `ratingSystemId`, or via the tenant default. */
export interface RatingDependent {
  id: string;
  name: string;
  via: "bound" | "default";
}

/** One row of the guardrail one-click backfill result (§6/§9). */
export interface BackfillResultRow {
  templateId: string;
  name: string;
  changed: boolean;
  custom: number;
  guessed: number;
  orderDeviating: number;
  pendingConfirm: boolean;
}

/** §8 abbreviation defaults — a new word's abbreviation, derived from its
 *  label until the owner types one: single word → first 3 letters,
 *  multi-word → initials of the first 3 words. The label's own casing is
 *  kept (`Satisfactory` → `Sat`, matching the presets). */
export function defaultAbbreviation(label: string): string {
  const words = label.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  if (words.length === 1) return words[0].slice(0, 3);
  return words.slice(0, 3).map((w) => w[0]).join("");
}

/** §8 (v11.6) conflict fallback — first 3 letters of the label, spaces
 *  removed, label casing kept: `Not Inspected`/`Needs Inspection` (NI/NI)
 *  become Not/Nee. */
export function conflictAbbreviation(label: string): string {
  return label.replace(/\s+/g, "").slice(0, 3);
}

/** First duplicated abbreviation (case-insensitive), if any. */
export function findDuplicateAbbr(levels: readonly { abbreviation: string }[]): string | null {
  const seen = new Map<string, string>();
  for (const l of levels) {
    const abbr = l.abbreviation.trim();
    if (!abbr) continue;
    const key = abbr.toUpperCase();
    if (seen.has(key)) return abbr;
    seen.set(key, abbr);
  }
  return null;
}

const PRESETS: { name: string; levels: EditorLevel[] }[] = [
  { name: "3-level", levels: [
    { abbreviation: "S", label: "Satisfactory", color: "#22c55e", severity: "good", isDefect: false, hotkey: "1" },
    { abbreviation: "M", label: "Monitor", color: "#f59e0b", severity: "marginal", isDefect: false, hotkey: "2" },
    { abbreviation: "D", label: "Defect", color: "#ef4444", severity: "significant", isDefect: true, pausesAdvance: true, hotkey: "3" },
  ] },
  { name: "5-level", levels: [
    { abbreviation: "Sat", label: "Satisfactory", color: "#22c55e", severity: "good", isDefect: false, hotkey: "1" },
    { abbreviation: "Mon", label: "Monitor", color: "#f59e0b", severity: "marginal", isDefect: false, hotkey: "2" },
    { abbreviation: "Def", label: "Defect", color: "#ef4444", severity: "significant", isDefect: true, pausesAdvance: true, hotkey: "3" },
    { abbreviation: "NI", label: "Not Inspected", color: "#9ca3af", severity: "minor", isDefect: false, hotkey: "4" },
    { abbreviation: "NP", label: "Not Present", color: "#6b7280", severity: "minor", isDefect: false, hotkey: "5" },
  ] },
  { name: "TREC", levels: [
    { abbreviation: "I", label: "Inspected", color: "#22c55e", severity: "good", isDefect: false, hotkey: "1" },
    { abbreviation: "D", label: "Deficient", color: "#ef4444", severity: "significant", isDefect: true, pausesAdvance: true, hotkey: "2" },
    { abbreviation: "NI", label: "Not Inspected", color: "#9ca3af", severity: "minor", isDefect: false, hotkey: "3" },
    { abbreviation: "NP", label: "Not Present", color: "#6b7280", severity: "minor", isDefect: false, hotkey: "4" },
  ] },
];

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

const blankLevel = (): EditorLevel => ({ abbreviation: "", label: "", color: "#64748b", severity: "good", isDefect: false });

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export function RatingSystemEditor({
  open,
  onClose,
  system,
  onSaveLevels,
  itemWords,
  dependents,
  backfillResults,
  backfilling,
  onBackfillDependents,
}: {
  open: boolean;
  onClose: () => void;
  system?: EditorSystem | null;
  /** When provided, the editor persists levels via this callback (template schema)
   *  instead of POSTing to /library/rating-systems (the default library-table save).
   *  The second argument carries the order-deviation confirmation (§8): true
   *  when the owner explicitly kept a deviating order, false otherwise. */
  onSaveLevels?: (levels: EditorLevel[], orderDeviationConfirmed: boolean) => void;
  /** Rating-model scheme v11.6, §8 — the template's rich items' current word
   *  lists (template path only). The editor shows a live "N follow · C
   *  custom" line computed against the levels as edited, so renaming a
   *  label moves items between the buckets on the spot. */
  itemWords?: readonly (readonly string[])[];
  /** Rating-model scheme v11.6, §6 — library guardrail (library path only):
   *  the templates that still resolve through this row. */
  dependents?: RatingDependent[];
  /** Rows of the guardrail one-click backfill result, shown after a backfill. */
  backfillResults?: BackfillResultRow[] | null;
  backfilling?: boolean;
  onBackfillDependents?: () => void;
}) {
  // #106 - user mutation: saves a rating system and its levels. The Save
  // button is already `pending={saving}`.
  const { fetcher, submit, busy: saving } = useGuardedSubmit<{ ok?: boolean; error?: string }>();
  const editing = !!system;

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [isDefault, setIsDefault] = useState(false);
  const [levels, setLevels] = useState<EditorLevel[]>([]);
  const [slugTouched, setSlugTouched] = useState(false);
  const [slug, setSlug] = useState("");
  // Rating-model scheme v11.6, §8 — the order-deviation confirmation for the
  // standard as opened (seeded from the system), cleared on any reorder, set
  // by [Save anyway] in the order warning. A confirmed order does not warn
  // again until the order changes.
  const [orderConfirmed, setOrderConfirmed] = useState(false);
  // Blocking panels: the order warning and the guardrail save-confirm. Both
  // gate `save()` — nothing is written while either is open.
  const [orderWarning, setOrderWarning] = useState(false);
  const [saveConfirmOpen, setSaveConfirmOpen] = useState(false);
  // The levels as opened, for the guardrail's "did the levels change" gate:
  // a rename/description/default change does not move any field buttons.
  const openedLevelsKey = useRef("");

  // Seed the form whenever the modal opens (new = 3-level preset, edit = the system).
  useEffect(() => {
    if (!open) return;
    if (system) {
      setName(system.name);
      setDescription(system.description ?? "");
      setIsDefault(!!system.isDefault);
      setLevels(system.levels.map((l) => ({ ...l })));
      setSlug(system.slug);
      setSlugTouched(true);
      setOrderConfirmed(system.orderDeviationConfirmed === true);
      openedLevelsKey.current = JSON.stringify(system.levels.map((l) => ({ ...l })));
    } else {
      setName("");
      setDescription("");
      setIsDefault(false);
      setLevels(PRESETS[0].levels.map((l) => ({ ...l })));
      setSlug("");
      setSlugTouched(false);
      setOrderConfirmed(false);
      openedLevelsKey.current = "";
    }
    setOrderWarning(false);
    setSaveConfirmOpen(false);
  }, [open, system]);

  // Auto-derive the slug from the name until the user edits it directly.
  const effectiveSlug = slugTouched ? slug : slugify(name);

  const submittedRef = useRef(false);
  useEffect(() => {
    if (submittedRef.current && fetcher.state === "idle" && fetcher.data?.ok) {
      submittedRef.current = false;
      onClose();
    }
  }, [fetcher.state, fetcher.data, onClose]);

  const duplicateAbbr = findDuplicateAbbr(levels);

  // §8 order rule — only severity-bearing levels take part; the monotonic
  // check is `findOrderDeviation` (good → marginal → significant).
  const orderDeviates = useMemo(
    () => !findOrderDeviation(levels.map((l, i) => ({ id: l.id ?? String(i), label: l.label, severity: l.severity }))).ok,
    [levels],
  );

  // §8 live follow/custom counts — an item follows when its words equal the
  // levels as edited (ordered, case-insensitive, the same match the §9
  // backfill uses); anything else is custom and keeps its own words. Renaming
  // a label moves items between the buckets on the spot.
  const followCustom = useMemo(() => {
    if (!itemWords) return null;
    const standardLabels = levels.map((l) => l.label.trim().toLowerCase());
    let follow = 0;
    for (const words of itemWords) {
      const w = words.map((x) => x.trim().toLowerCase());
      if (w.length === standardLabels.length && w.every((x, i) => x === standardLabels[i])) follow += 1;
    }
    return { follow, custom: itemWords.length - follow };
  }, [itemWords, levels]);

  // Guardrail save gate (§6): the levels as edited, for comparison with the
  // levels as opened — only a levels change moves field buttons.
  const levelsChanged = useMemo(
    () => openedLevelsKey.current !== "" && JSON.stringify(levels.map((l) => ({ ...l }))) !== openedLevelsKey.current,
    [levels],
  );

  const error =
    !name.trim() ? m.rating_editor_error_name_required()
    : effectiveSlug.length < 2 ? m.rating_editor_error_slug()
    : levels.length < 2 ? m.rating_editor_error_min_levels()
    : levels.some((l) => !l.abbreviation.trim() || !l.label.trim()) ? m.rating_editor_error_level_fields()
    : duplicateAbbr ? m.rating_editor_abbr_duplicate({ abbr: duplicateAbbr })
    : fetcher.data?.error ?? null;

  function patchLevel(idx: number, patch: Partial<EditorLevel>) {
    setLevels((prev) => prev.map((l, i) => {
      if (i !== idx) return l;
      const next = { ...l, ...patch };
      // §8 — a level with no abbreviation yet takes its default from the
      // label as the owner types it (single word → first 3 letters,
      // multi-word → initials); a typed abbreviation is never overwritten.
      if (patch.label !== undefined && !l.abbreviation.trim()) {
        next.abbreviation = defaultAbbreviation(patch.label);
      }
      return next;
    }));
  }
  function moveLevel(idx: number, dir: -1 | 1) {
    setLevels((prev) => {
      const next = [...prev];
      const j = idx + dir;
      if (j < 0 || j >= next.length) return prev;
      [next[idx], next[j]] = [next[j], next[idx]];
      return next;
    });
    // §8 — a reorder clears the order-deviation confirmation: the confirmed
    // order is gone, so the next save warns again if it still deviates.
    setOrderConfirmed(false);
  }

  /** §8 (v11.6) abbreviation rules, on blur: normalize to uppercase, then
   *  a duplicate is replaced by the first 3 letters of the label (spaces
   *  removed); if that still conflicts, the value stays and the save-time
   *  uniqueness check blocks the save for a manual fix. */
  function fixAbbrConflict(idx: number) {
    setLevels((prev) => {
      // `idx` comes from the rendered row, so it is always in range.
      const cur = prev[idx];
      const abbr = cur.abbreviation.trim().toUpperCase();
      if (!abbr) return prev;
      const next = [...prev];
      if (cur.abbreviation !== abbr) next[idx] = { ...cur, abbreviation: abbr };
      const duplicate = prev.some((l, j) => j !== idx && l.abbreviation.trim().toUpperCase() === abbr);
      if (!duplicate) return next;
      const fallback = conflictAbbreviation(cur.label);
      if (!fallback || fallback.toUpperCase() === abbr) return next;
      if (prev.some((l, j) => j !== idx && l.abbreviation.trim().toUpperCase() === fallback.toUpperCase())) return next;
      next[idx] = { ...next[idx], abbreviation: fallback };
      return next;
    });
  }

  /** §8 — [Fix order]: reorder the severity-bearing levels good → bad,
   *  leaving severity-less words where they are. */
  function fixOrder() {
    setLevels((prev) => orderLevelsGoodToBad(prev));
    setOrderWarning(false);
  }

  function save() {
    if (error && error !== fetcher.data?.error) return;
    // §8 — order validation on any standard landing: a deviating order
    // needs an explicit confirmation, stored on the standard object. A
    // confirmed order does not warn again until the order changes.
    if (orderDeviates && !orderConfirmed) {
      setOrderWarning(true);
      return;
    }
    // §6 guardrail — saving a library row while un-backfilled templates
    // still resolve through it needs one explicit confirmation listing the
    // affected templates, not just a warning beside the button.
    if (system && dependents && dependents.length > 0 && levelsChanged) {
      setSaveConfirmOpen(true);
      return;
    }
    doSave(orderConfirmed, false);
  }

  function doSave(confirmed: boolean, confirmDependents: boolean) {
    if (onSaveLevels) {
      onSaveLevels(levels.map((l) => ({ ...l })), confirmed);
      onClose();
      return;
    }
    submittedRef.current = true;
    submit(
      {
        intent: "save",
        ...(system ? { id: system.id } : {}),
        name: name.trim(),
        slug: effectiveSlug,
        description: description.trim(),
        isDefault: String(isDefault),
        ...(confirmed ? { orderDeviationConfirmed: "true" } : {}),
        ...(confirmDependents ? { confirmUnbackfilledDependents: "true" } : {}),
        levels: JSON.stringify(
          levels.map((l, i) => ({
            ...(l.id ? { id: l.id } : {}),
            abbreviation: l.abbreviation.trim(),
            label: l.label.trim(),
            color: l.color,
            severity: l.severity,
            isDefect: l.isDefect,
            ...(l.pausesAdvance ? { pausesAdvance: true } : {}),
            ...(l.hotkey ? { hotkey: l.hotkey } : {}),
            order: i,
          })),
        ),
      },
      { method: "post" },
    );
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? m.rating_editor_title_edit() : m.rating_editor_title_new()}
      size="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{m.common_cancel()}</Button>
          <Button variant="primary" onClick={save} pending={saving} disabled={!!error && error !== fetcher.data?.error}>
            {saving ? m.common_saving() : editing ? m.rating_editor_save_changes() : m.rating_editor_create()}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {/* Identity */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-ih-fg-3 mb-1.5">{m.rating_editor_name_label()}</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={m.rating_editor_name_placeholder()}
              className="w-full h-9 px-3 rounded-md border border-ih-border bg-ih-bg-card text-[16px] text-ih-fg-1 focus:shadow-ih-focus focus:border-ih-primary outline-none"
            />
            {name.trim() && (
              <p className="mt-1 text-[11px] text-ih-fg-3 font-mono">/{effectiveSlug || "…"}</p>
            )}
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-[0.14em] text-ih-fg-3 mb-1.5">{m.rating_editor_description_label()} <span className="font-medium normal-case tracking-normal text-ih-fg-4">{m.rating_editor_optional()}</span></label>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={m.rating_editor_description_placeholder()}
              className="w-full h-9 px-3 rounded-md border border-ih-border bg-ih-bg-card text-[16px] text-ih-fg-1 focus:shadow-ih-focus focus:border-ih-primary outline-none"
            />
          </div>
        </div>

        {/* Library guardrail (scheme §6) — only on the library path, only
            when templates still resolve through this row. Lists them, warns
            that their field buttons will change, and offers a one-click
            backfill that freezes their current wording. After a backfill the
            list refreshes (the page revalidates) and the results stay visible
            until the modal closes. */}
        {system && dependents !== undefined && (dependents.length > 0 || (backfillResults && backfillResults.length > 0)) && (
          <div className="rounded-lg border border-ih-watch bg-ih-watch-bg px-3 py-2 space-y-2" data-testid="rating-guardrail">
            <p className="text-[13px] font-bold text-ih-watch-fg">
              {m.rating_editor_guardrail_title()} · {dependents.length}
            </p>
            {dependents.length > 0 && (
              <>
                <p className="text-[12px] text-ih-watch-fg">{m.rating_editor_guardrail_warning()}</p>
                <ul className="space-y-0.5">
                  {dependents.map((d) => (
                    <li key={d.id} className="text-[12px] text-ih-fg-1">
                      {d.name} <span className="text-ih-fg-3">· {d.via === "bound" ? m.rating_editor_guardrail_via_bound() : m.rating_editor_guardrail_via_default()}</span>
                    </li>
                  ))}
                </ul>
                {onBackfillDependents && (
                  <Button variant="secondary" size="sm" onClick={onBackfillDependents} pending={backfilling}>
                    {backfilling ? m.rating_editor_guardrail_backfilling() : m.rating_editor_guardrail_backfill()}
                  </Button>
                )}
              </>
            )}
            {dependents.length === 0 && backfillResults && backfillResults.length > 0 && (
              <p className="text-[12px] text-ih-watch-fg">{m.rating_editor_guardrail_none_left()}</p>
            )}
            {backfillResults && backfillResults.length > 0 && (
              <ul className="space-y-0.5">
                {backfillResults.map((r) => (
                  <li key={r.templateId} className="text-[12px] text-ih-fg-1">
                    {m.rating_editor_guardrail_backfilled({ name: r.name, custom: r.custom, guessed: r.guessed, orderDeviating: r.orderDeviating })}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Levels */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-ih-fg-3">
              {m.rating_editor_levels_heading()} <span className="text-ih-fg-4 font-mono normal-case tracking-normal">· {levels.length}</span>
              {/* §8 — live follow/custom counts: renaming a label moves items
                  between the buckets on the spot, so the owner sees how many
                  items will follow the edit and how many keep their words. */}
              {followCustom && (
                <span className="text-ih-fg-3 font-mono normal-case tracking-normal"> · {m.rating_editor_follow_custom({ follow: followCustom.follow, custom: followCustom.custom })}</span>
              )}
            </span>
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-ih-fg-3 mr-1">{m.rating_editor_start_from()}</span>
              {PRESETS.map((p) => (
                <Button
                  key={p.name}
                  variant="secondary"
                  size="sm"
                  onClick={() => { setLevels(p.levels.map((l) => ({ ...l }))); setOrderConfirmed(false); }}
                  className="h-6 px-2 text-[11px] text-ih-primary-text hover:bg-ih-primary-tint"
                >
                  {p.name}
                </Button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            {levels.map((lvl, i) => (
              <div
                key={i}
                className="flex items-center gap-2 p-1.5 pr-2 rounded-lg border border-ih-border bg-ih-bg-app/40 hover:bg-ih-bg-muted/50 transition-colors"
              >
                {/* Color swatch — the level's identity */}
                <label
                  className="relative w-9 h-9 rounded-md shrink-0 cursor-pointer ring-1 ring-inset ring-black/10 flex items-center justify-center text-[11px] font-extrabold text-white"
                  style={{ backgroundColor: safeCssColor(lvl.color) ?? undefined }}
                  title={m.rating_editor_pick_color()}
                >
                  {lvl.abbreviation.slice(0, 3) || "·"}
                  <input
                    type="color"
                    value={lvl.color}
                    onChange={(e) => patchLevel(i, { color: e.target.value })}
                    className="absolute inset-0 opacity-0 cursor-pointer"
                    aria-label={m.rating_editor_level_color_aria()}
                  />
                </label>

                <input
                  value={lvl.abbreviation}
                  onChange={(e) => patchLevel(i, { abbreviation: e.target.value })}
                  onBlur={() => fixAbbrConflict(i)}
                  placeholder={m.rating_editor_abbr_placeholder()}
                  maxLength={8} autoCapitalize="characters" autoCorrect="off" spellCheck={false}
                  className="w-16 h-8 px-2 rounded-md border border-ih-border bg-ih-bg-card text-[16px] font-bold uppercase text-ih-fg-1 focus:shadow-ih-focus focus:border-ih-primary outline-none"
                />
                <input
                  value={lvl.label}
                  onChange={(e) => patchLevel(i, { label: e.target.value })}
                  placeholder={m.rating_editor_label_placeholder()}
                  maxLength={40}
                  className="flex-1 min-w-0 h-8 px-2 rounded-md border border-ih-border bg-ih-bg-card text-[16px] text-ih-fg-1 focus:shadow-ih-focus focus:border-ih-primary outline-none"
                />

                {/* Severity — the single rating-axis classification (spec §4.F) */}
                <div className="relative shrink-0">
                  <span
                    className={`absolute left-2 top-1/2 -translate-y-1/2 w-2 h-2 rounded-full pointer-events-none ${SEVERITY_DOT[lvl.severity]}`}
                  />
                  <select
                    value={lvl.severity}
                    onChange={(e) => patchLevel(i, { severity: e.target.value as Severity })}
                    className="h-8 pl-6 pr-6 rounded-md border border-ih-border bg-ih-bg-card text-[16px] font-semibold text-ih-fg-2 focus:shadow-ih-focus focus:border-ih-primary outline-none appearance-none"
                    title={m.rating_editor_severity_title()}
                  >
                    {SEVERITIES.map((s) => (
                      <option key={s} value={s}>{SEVERITY_LABEL[s]}</option>
                    ))}
                  </select>
                </div>
                <label className="flex items-center gap-1 text-[10px] text-ih-fg-3 shrink-0" title={m.rating_editor_defect_title()}>
                  <input type="checkbox" checked={lvl.isDefect} onChange={(e) => patchLevel(i, { isDefect: e.target.checked })} className="accent-ih-bad-fg" />
                  {m.rating_editor_defect()}
                </label>
                <label className="flex items-center gap-1 text-[10px] text-ih-fg-3 shrink-0" title={m.rating_editor_pause_title()}>
                  <input type="checkbox" checked={!!lvl.pausesAdvance} onChange={(e) => patchLevel(i, { pausesAdvance: e.target.checked })} className="accent-ih-primary" />
                  {m.rating_editor_pause()}
                </label>

                {/* Reorder + remove */}
                <div className="flex items-center shrink-0">
                  <IconButton
                    aria-label={m.rating_editor_move_up()}
                    variant="ghost"
                    size="sm"
                    onClick={() => moveLevel(i, -1)}
                    disabled={i === 0}
                    title={m.rating_editor_move_up()}
                    className="w-6 text-ih-fg-4 hover:text-ih-fg-1"
                  >
                    <Icon name="chevU" size={14} />
                  </IconButton>
                  <IconButton
                    aria-label={m.rating_editor_move_down()}
                    variant="ghost"
                    size="sm"
                    onClick={() => moveLevel(i, 1)}
                    disabled={i === levels.length - 1}
                    title={m.rating_editor_move_down()}
                    className="w-6 text-ih-fg-4 hover:text-ih-fg-1"
                  >
                    <Icon name="chevD" size={14} />
                  </IconButton>
                  <IconButton
                    aria-label={m.rating_editor_remove_level()}
                    variant="ghost"
                    size="sm"
                    onClick={() => { setLevels((prev) => prev.filter((_, j) => j !== i)); setOrderConfirmed(false); }}
                    disabled={levels.length <= 2}
                    title={m.rating_editor_remove_level()}
                    className="w-6 text-ih-fg-4 hover:text-ih-bad-fg"
                  >
                    <Icon name="x" size={14} />
                  </IconButton>
                </div>
              </div>
            ))}
          </div>

          {levels.length < 10 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => { setLevels((prev) => [...prev, blankLevel()]); setOrderConfirmed(false); }}
              className="mt-2 w-full h-8 rounded-lg border-dashed text-[12px] text-ih-fg-3 hover:text-ih-primary-text hover:border-ih-primary"
            >
              {m.rating_editor_add_level()}
            </Button>
          )}
        </div>

        {/* Default toggle — meaningless when persisting to a template's own schema */}
        {!onSaveLevels && (
          <label className="flex items-center gap-2 text-[13px] text-ih-fg-2 select-none cursor-pointer">
            <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} className="h-4 w-4 rounded border-ih-border text-ih-primary focus:ring-ih-primary/30" />
            {m.rating_editor_default_toggle()}
          </label>
        )}

        {/* §8 order warning — blocking: the order runs opposite to good →
            bad, and inspectors tap by position. [Save anyway] stores the
            confirmation on the standard object; [Fix order] reorders the
            severity-bearing levels good → bad and leaves the save for the
            owner to retry. */}
        {orderWarning && (
          <div className="px-3 py-2 rounded-lg bg-ih-watch-bg border border-ih-watch text-[12px] text-ih-watch-fg space-y-2" role="alert">
            <p>{m.rating_editor_order_warning()}</p>
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={fixOrder}>{m.rating_editor_order_fix()}</Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setOrderWarning(false);
                  setOrderConfirmed(true);
                  // The confirmation is for this order as it stands; save
                  // with it rather than re-entering the gate.
                  if (system && dependents && dependents.length > 0 && levelsChanged) {
                    setSaveConfirmOpen(true);
                  } else {
                    doSave(true, false);
                  }
                }}
              >
                {m.rating_editor_order_save_anyway()}
              </Button>
            </div>
          </div>
        )}

        {/* §6 guardrail save-confirm — blocking: un-backfilled templates
            still resolve through this row, and the levels changed. [Save
            anyway] passes the server's confirm flag; [Backfill first] runs
            the one-click backfill and leaves the save for the owner. */}
        {saveConfirmOpen && dependents && (
          <div className="px-3 py-2 rounded-lg bg-ih-watch-bg border border-ih-watch text-[12px] text-ih-watch-fg space-y-2" role="alert">
            <p className="font-bold">{m.rating_editor_save_confirm_title()}</p>
            <p>{m.rating_editor_save_confirm_body({ count: dependents.length })}</p>
            <ul className="space-y-0.5">
              {dependents.map((d) => (
                <li key={d.id}>{d.name}</li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" size="sm" onClick={() => { setSaveConfirmOpen(false); doSave(orderConfirmed, true); }}>
                {m.rating_editor_save_confirm_anyway()}
              </Button>
              {onBackfillDependents && (
                <Button variant="secondary" size="sm" onClick={() => { setSaveConfirmOpen(false); onBackfillDependents(); }}>
                  {m.rating_editor_save_confirm_backfill()}
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={() => setSaveConfirmOpen(false)}>{m.common_cancel()}</Button>
            </div>
          </div>
        )}

        {error && (
          <div className="px-3 py-2 rounded-lg bg-ih-bad-bg border border-ih-bad text-[12px] text-ih-bad-fg">
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
}
