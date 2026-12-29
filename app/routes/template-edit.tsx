import { useState, useEffect, useMemo, useRef } from "react";
import type { ComponentProps } from "react";
import { useLoaderData, useRouteError, useSearchParams } from "react-router";
import type { loader } from "./template-edit.server";
export { loader, action } from "./template-edit.server";
import { Banner, Button } from "@core/shared-ui";
import { computePendingConfirm, computeTemplateBackfill } from "@core/field-ui/shared/rating-backfill";
import { findOrderDeviation, resolveItemLevels } from "@core/field-ui/shared/rating-levels";
import { RATING_PRESETS } from "~/components/template/types";
import type { RatingSystem } from "~/components/template/types";
import { toEditorLevel, fromEditorLevel } from "~/lib/editor/rating-level-adapter";
import { TemplatePreviewPane } from "~/components/template/TemplateFullPreview";
import type { PropertyType, TemplateItem, TemplateSection } from "~/components/template/types";
import { useCannedComments } from "@core/field-ui/hooks/useCannedComments";
import { buildCannedFromText, TAB_SEVERITY, type CannedTab } from "~/lib/editor/canned-from-library";
import { useGuardedSubmit } from "~/hooks/useGuardedSubmit";
import { useTemplateAutosave } from "~/hooks/useTemplateAutosave";
import { isTemplateDirty, snapshotTemplateEditor, stableStringify, type TemplateEditorSnapshot } from "~/lib/editor/template-dirty";
import { m } from "~/paraglide/messages";
import { RouteErrorNotice } from "~/components/RouteErrorNotice";
import { TemplateFieldHost } from "~/components/field/WebFieldHost";
import { WebUnsavedGuard } from "~/components/field/WebUnsavedGuard";
import { buildTemplatePayload } from "~/lib/editor/template-edit-payload";
import { useTemplateEditStructure } from "./template-edit-structure";
import { deleteConfirmCopy, useTemplateDeletes } from "./template-edit-delete";
import { ConfirmDialog } from "@core/field-ui/components/ConfirmDialog";
import { AddItemTypeModal } from "@core/field-ui/components/editor/AddItemTypeModal";
import { TemplateApplyDialogs, useTemplateApplyFlow } from "~/components/template/TemplateApplyFlow";
import { TemplateEditHeader } from "~/components/template/TemplateEditHeader";
import { TemplateEditOverlays } from "~/components/template/TemplateEditOverlays";
import { FakeCustomCleanupDialog, type CleanupCandidate } from "~/components/template/FakeCustomCleanupDialog";
import { useEditorLayout } from "@core/field-ui/hooks/useBreakpoint";
import { rememberEditorLayout } from "~/lib/field/editor-layout-cookie";
import { TemplateEditLayout, type TemplateEditDrawer } from "~/components/template/TemplateEditLayout";
import { TemplateSectionRail, TemplateItemList, TemplateEditorSurface, type TemplateItemListVariant } from "~/components/template/TemplateEditSurfaces";

export function meta() {
  return [{ title: m.templates_edit_meta_title() }];
}

/* ------------------------------------------------------------------ */

export default function TemplateEditPage() { return <TemplateFieldHost><TemplateEditPageBody /></TemplateFieldHost>; }
function TemplateEditPageBody() {
  const { id, name: initialName, version: initialVersion, schema: initial, defectCategories, defaultProfileId: initialDefaultProfileId, statutoryFormId, initialLayout } = useLoaderData<typeof loader>();
  // #522 — responsive bands, shared with the inspection editor: desktop
  // three columns, tablet item pane + sections drawer, phone editor + bottom
  // trigger bar. The loader hands over the remembered band so the server
  // render matches; matchMedia has the last word after mount.
  const layout = useEditorLayout(initialLayout, rememberEditorLayout);
  const [drawer, setDrawer] = useState<TemplateEditDrawer>(null);
  // #106 - Save writes the whole template schema and bumps its version.
  const { fetcher, submit, busy: saving } = useGuardedSubmit();

  // Authoring unification Plan-4 module K — one tenant-wide category → color
  // lookup, built once from the loader's single fetch, keyed by BOTH name and
  // id (mirroring the report's + inspection editor's resolution).
  const catColor = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of defectCategories ?? []) {
      map.set(c.name, c.color);
      map.set(c.id, c.color);
    }
    return map;
  }, [defectCategories]);

  // #524 — the version badge must follow the last successful save, not the
  // value baked into the loader response when the page opened.
  const [version, setVersion] = useState(initialVersion);
  // #524 — a different template id is a different document, not a save.
  useEffect(() => { setVersion(initialVersion); }, [id]);
  const [templateName, setTemplateName] = useState(initialName);
  const [defaultProfileId, setDefaultProfileId] = useState<string>(initialDefaultProfileId ?? "");
  const [propertyType, setPropertyType] = useState<PropertyType | undefined>(initial.propertyType);
  const [commercialSubtype, setCommercialSubtype] = useState<string | undefined>(initial.commercialSubtype);
  // #479 — NC summary-page opt-in (G.S. 143-151.58(a1)): reports from this
  // template carry the summary page first.
  const [ncSummary, setNcSummary] = useState(initial.ncSummary === true);
  // #556 — generic summary-page opt-in: the same first-page defect list
  // without the NC citation and statement. When both flags are on, the NC
  // variant wins.
  const [summaryPage, setSummaryPage] = useState(initial.summaryPage === true);
  const [ratingSystem, setRatingSystem] = useState<RatingSystem>(
    initial.ratingSystem || { name: "Standard 5-Level", defaultLevelId: "S", levels: RATING_PRESETS[1].levels },
  );
  const [previewMode, setPreviewMode] = useState(false);
  // #518 — adding an item asks for label and type in one gesture, using the
  // same modal the inspection editor already ships.
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [ratingModalOpen, setRatingModalOpen] = useState(false);
  // Per-item rating editor (rating-model scheme v11.6, §8) — the modal
  // state lives here so both entries (item card ⋯ menu, "Custom items"
  // list) can open it.
  const [customizingItemId, setCustomizingItemId] = useState<string | null>(null);
  const [choicesText, setChoicesText] = useState("");
  // #480 — the state this submit carries, so the success effect below can
  // re-baseline dirty tracking on exactly what was saved (not on the state
  // as it stands when the response lands — an edit made mid-flight is still
  // unsaved, and must still read dirty).
  const submittedSnapshotRef = useRef<TemplateEditorSnapshot | null>(null);

  // Rating-model scheme v11.6, §9 — one-time backfill, computed in memory on
  // first load (it lands on disk only at the next save): items whose words
  // differ from the standard get their custom marker restored, defect
  // classes prefilled (certain by label match, guessed by keyword), and
  // order deviations flagged. Idempotent — a marked item is never
  // re-inferred, so re-running it on every load is safe until the markers
  // are saved. The loader already resolved the standard (§6) before this.
  const [backfill] = useState(() =>
    computeTemplateBackfill(initial.sections, ratingSystem.levels),
  );
  // The standard as it stood when the editor opened — the fake-custom
  // cleanup gate below only fires when the owner changed the standard's
  // words during this session.
  const oldStandardLabelsRef = useRef(ratingSystem.levels.map((l) => l.label));
  const [backfillPromptDismissed, setBackfillPromptDismissed] = useState(false);
  const [cleanupCandidates, setCleanupCandidates] = useState<CleanupCandidate[] | null>(null);

  // Rating-model scheme v11.6, §9 — the template list's "needs review"
  // badge links here with `?tab=custom`; the editor opens on the
  // custom-items list. Any other value opens on properties, as before.
  const [searchParams] = useSearchParams();
  const initialRightRail = searchParams.get("tab") === "custom" ? "custom" : "properties";

  const {
    sections, activeSection, setActiveSection, editingItem, setEditingItem, rightRail, setRightRail,
    section, activeSectionId, findSectionIdx, selectSectionById, updateSections,
    addSection, duplicateSection, renameSection, removeSection, moveSection, reorderSection,
    addItem, addSubItem, removeItem, moveItem, reorderItem, updateItem, duplicateItem,
    addCannedToItem, removeCannedFromItem,
  } = useTemplateEditStructure(backfill.sections, ratingSystem.levels.map((l) => l.label), initialRightRail);

  // #483 — delete confirmation + undo: every destructive delete on this
  // route asks first (naming the section/item and its count) and offers the
  // delete back on a toast. The hook owns the pending confirm; the dialog
  // below renders it.
  const {
    pendingDelete, requestSectionDelete, requestItemDelete,
    requestCannedDelete, confirmPendingDelete, cancelPendingDelete,
  } = useTemplateDeletes({
    sections, activeSection, activeSectionId, editingItem, setEditingItem,
    setActiveSection, updateSections, removeSection, removeItem, removeCannedFromItem,
  });

  // #480 — dirty tracking against the POST-backfill snapshot: the editor
  // opens on the backfilled sections and the resolved standard, so those —
  // not the loader's raw schema — are the "saved" baseline. Anything else
  // shows dirty the moment the page loads. The baseline is cloned once so
  // later edits (which replace state, never mutate it in place) cannot alias
  // it; the per-render snapshot is built fresh and only read.
  const [baseline, setBaseline] = useState(() =>
    structuredClone(snapshotTemplateEditor({
      name: initialName,
      defaultProfileId: initialDefaultProfileId ?? "",
      propertyType: initial.propertyType,
      commercialSubtype: initial.commercialSubtype,
      ratingSystem,
      sections: backfill.sections,
      ncSummary: initial.ncSummary === true,
      summaryPage: initial.summaryPage === true,
    })),
  );
  const currentSnapshot = useMemo(() => snapshotTemplateEditor({
    name: templateName,
    defaultProfileId,
    propertyType,
    commercialSubtype,
    ratingSystem,
    sections,
    ncSummary,
    summaryPage,
  }), [templateName, defaultProfileId, propertyType, commercialSubtype, ratingSystem, sections, ncSummary, summaryPage]);
  const dirty = isTemplateDirty(currentSnapshot, baseline);
  const currentKey = useMemo(() => stableStringify(currentSnapshot), [currentSnapshot]);

  // Live guessed-word / order-deviation counts for the flag-only prompt
  // (the template was backfilled on an earlier save and still needs review).
  // Declared after the structure hook: it reads `sections`.
  const pendingCounts = useMemo(() => {
    let guessed = 0;
    let orderDeviating = 0;
    for (const s of sections) {
      for (const it of s.items) {
        if (it.type !== "rich" || !it.ratingCustom) continue;
        guessed += it.ratingCustom.pendingDefectReview?.length ?? 0;
        if (
          it.ratingCustom.orderDeviationConfirmed !== true &&
          !findOrderDeviation(resolveItemLevels(ratingSystem.levels, it)).ok
        ) {
          orderDeviating += 1;
        }
      }
    }
    return { guessed, orderDeviating };
  }, [sections, ratingSystem.levels]);

  // The §9 prompt shows while there is a fresh backfill to confirm, or
  // while the template-level flag says earlier guesses are still unreviewed.
  // Dismissing it without handling anything does NOT clear the flag — the
  // prompt returns on the next load until the list is actually resolved.
  const backfillPromptShown = !backfillPromptDismissed
    && (backfill.counts.custom > 0 || initial.ratingBackfillPendingConfirm === true);
  const backfillPromptCopy = backfill.counts.custom > 0
    ? m.templates_edit_backfill_prompt({
        custom: backfill.counts.custom,
        guessed: backfill.counts.guessed,
        orderDeviating: backfill.counts.orderDeviating,
      })
    : m.templates_edit_backfill_prompt_pending({
        guessed: pendingCounts.guessed,
        orderDeviating: pendingCounts.orderDeviating,
      });

  const fetcherData = fetcher.data as { ok?: boolean; error?: string; version?: number } | undefined;

  useEffect(() => {
    if (fetcherData?.ok && typeof fetcherData.version === "number") {
      setVersion(fetcherData.version);
    }
    if (fetcherData?.ok && submittedSnapshotRef.current) {
      setBaseline(submittedSnapshotRef.current);
      submittedSnapshotRef.current = null;
    }
  }, [fetcherData]);

  /* ---- Save ---- */
  function submitWith(currentSections: TemplateSection[]) {
    submittedSnapshotRef.current = structuredClone(snapshotTemplateEditor({
      name: templateName,
      defaultProfileId,
      propertyType,
      commercialSubtype,
      ratingSystem,
      sections: currentSections,
      // Both summary flags ride the submitted payload below, so they belong
      // in the submitted baseline too: omitting them re-baselined them to
      // false while the editor still held true, leaving the editor dirty
      // forever after a successful save (and stalling apply-after-save).
      ncSummary,
      summaryPage,
    }));
    submit(
      {
        name: templateName,
        schema: JSON.stringify(buildTemplatePayload({
          propertyType,
          commercialSubtype,
          sections: currentSections,
          ratingSystem,
          ncSummary,
          summaryPage,
          // Rating-model scheme v11.6, §9 — the flag is derived at save time
          // from the sections as saved, never kept in editor state.
          ratingBackfillPendingConfirm: computePendingConfirm(currentSections, ratingSystem.levels),
        })),
        defaultProfileId: defaultProfileId ?? "",
      },
      { method: "post" },
    );
    // The standard as saved is the new baseline for the cleanup gate.
    oldStandardLabelsRef.current = ratingSystem.levels.map((l) => l.label);
  }

  function handleSave() {
    // Rating-model scheme v11.6, §9 — fake-custom cleanup: only when the
    // standard's words changed this session, list custom items whose words
    // now match the NEW standard and ask whether to restore follow. The
    // dialog's answer feeds the save; a cancelled dialog saves nothing.
    const oldLabels = oldStandardLabelsRef.current;
    const newLabels = ratingSystem.levels.map((l) => l.label);
    const standardChanged = oldLabels.length !== newLabels.length
      || oldLabels.some((w, i) => w !== newLabels[i]);
    if (standardChanged) {
      const candidates: CleanupCandidate[] = [];
      for (const section of sections) {
        for (const item of section.items) {
          if (item.type !== "rich" || !item.ratingCustom) continue;
          const words = item.ratingOptions ?? [];
          if (words.length === newLabels.length && words.every((w, i) => w === newLabels[i])) {
            candidates.push({ itemId: item.id, label: item.label, sectionTitle: section.title });
          }
        }
      }
      if (candidates.length) {
        setCleanupCandidates(candidates);
        return;
      }
    }
    submitWith(sections);
  }

  function submitAfterCleanup(restoredItemIds: ReadonlySet<string>) {
    const standardLabels = ratingSystem.levels.map((l) => l.label);
    let nextSections = sections;
    if (restoredItemIds.size > 0) {
      nextSections = sections.map((s) => ({
        ...s,
        items: s.items.map((it) => {
          if (!restoredItemIds.has(it.id)) return it;
          const next = { ...it, ratingOptions: [...standardLabels] };
          delete next.ratingCustom;
          return next;
        }),
      }));
      updateSections(() => nextSections);
    }
    setCleanupCandidates(null);
    submitWith(nextSections);
  }

  // #480 — debounced autosave through the plain submit path (never the
  // cleanup dialog: that gate belongs to the manual Save only) plus Ctrl+S
  // as a manual-save shortcut. Paused while the cleanup dialog owns the save
  // decision, so no autosave fires under it.
  useTemplateAutosave({
    dirty,
    saving,
    paused: cleanupCandidates !== null,
    stateKey: currentKey,
    onAutosave: () => submitWith(sections),
    onManualSave: handleSave,
  });

  const applyFlow = useTemplateApplyFlow({ dirty, saving, saveResult: fetcherData, onSave: handleSave });

  // Rating-model scheme v11.6, §9 — the custom-items list's jump: open the
  // item in its section and show its properties.
  function jumpToCustomItem(sectionId: string, itemId: string) {
    selectSectionById(sectionId);
    setEditingItem(itemId);
    setRightRail("properties");
  }

  // Per-item rating editor (§8) — the modal only patches editor state; the
  // route's save (or autosave) persists the marker + words with it.
  const customizingItem = useMemo(() => {
    if (!customizingItemId) return null;
    for (const s of sections) {
      const it = s.items.find((i) => i.id === customizingItemId);
      if (it) return it;
    }
    return null;
  }, [sections, customizingItemId]);
  function saveCustomRating(itemId: string, ratingOptions: string[], ratingCustom: NonNullable<TemplateItem["ratingCustom"]>) {
    updateSections((s) => {
      for (const sec of s) {
        const it = sec.items.find((i) => i.id === itemId);
        if (it) { it.ratingOptions = ratingOptions; it.ratingCustom = ratingCustom; break; }
      }
      return s;
    });
    setCustomizingItemId(null);
  }

  /* ---- Currently selected item ---- */
  const selectedItem = section?.items.find((i) => i.id === editingItem) || null;

  // Sync choices text when item changes
  useEffect(() => {
    if (selectedItem?.options?.choices) {
      setChoicesText(selectedItem.options.choices.join("\n"));
    } else {
      setChoicesText("");
    }
  }, [editingItem]);

  // Module C — shared comment-library drawer, hard-filtered by item + rating.
  const [libraryTab, setLibraryTab] = useState<CannedTab | null>(null);
  const [commentLibrarySearch, setCommentLibrarySearch] = useState("");
  const [commentLibrarySelectedIdx, setCommentLibrarySelectedIdx] = useState(0);
  const [serverComments, setServerComments] = useState<Array<{ id: string; text: string; useCount?: number; lastUsedAt?: string | null }>>([]);

  // Reuse the inspection editor's hook verbatim. `inspectionId` is only a load
  // key for the tenant library route; the template id is a stable, unique key.
  // `severityForRatingId` is unused on this surface (we pass the severity
  // explicitly via TAB_SEVERITY), so a constant identity is sufficient.
  const comments = useCannedComments({
    inspectionId: id,
    severityForRatingId: () => "all",
  });

  useEffect(() => {
    if (!libraryTab || !selectedItem) { setServerComments([]); return; }
    const ctx: { itemLabel?: string; section?: string; severity?: string; search?: string } = {
      itemLabel: selectedItem.label,
      severity: TAB_SEVERITY[libraryTab], // hard severity filter = the tab
    };
    if (section?.title) ctx.section = section.title; // hard item-context filter
    const q = commentLibrarySearch.trim();
    if (q.length >= 2) ctx.search = q;
    let cancelled = false;
    const t = setTimeout(() => {
      comments.fetchFiltered(ctx).then((rows) => {
        if (cancelled) return;
        setServerComments(rows as Array<{ id: string; text: string; useCount?: number; lastUsedAt?: string | null }>);
      });
    }, q ? 250 : 0);
    return () => { cancelled = true; clearTimeout(t); };
    // `selectedItem`/`section` are recomputed each render from state; depend on the
    // stable ids so the effect re-runs on item/section change, not every render.
  }, [libraryTab, selectedItem?.id, section?.id, commentLibrarySearch, comments.sort, comments.fetchFiltered]);

  /* ---- Append a picked library comment to a tab (module C) ---- */
  function addCannedFromLibrary(tab: CannedTab, text: string) {
    if (!editingItem || !section) return;
    updateSections((s) => {
      const item = s[activeSection].items.find((i) => i.id === editingItem);
      if (!item || item.type !== "rich") return s;
      if (!item.tabs) item.tabs = { information: [], limitations: [], defects: [] };
      item.tabs[tab].push(buildCannedFromText(tab, text));
      return s;
    });
  }

  function openCommentLibrary(tab: CannedTab) {
    // #521 — keep the owner's auto/all choice; the drawer's control is live.
    setCommentLibrarySearch("");
    setCommentLibrarySelectedIdx(0);
    setLibraryTab(tab);
  }

  // Stable reference so the shared editor's seed effect (keyed on the `system`
  // prop identity) does not re-seed and discard in-progress edits on unrelated
  // re-renders while the modal is open.
  const editorSystem = useMemo(
    () => ({
      id,
      name: ratingSystem.name || m.templates_edit_rating_system(),
      slug: "template",
      levels: ratingSystem.levels.map(toEditorLevel),
      // §8 — the order-deviation confirmation travels with the standard.
      ...(ratingSystem.orderDeviationConfirmed !== undefined
        ? { orderDeviationConfirmed: ratingSystem.orderDeviationConfirmed }
        : {}),
    }),
    [id, ratingSystem],
  );

  // §8 live follow/custom counts — the template's rich items' word lists,
  // recomputed as the owner edits items, so the editor's counts track the
  // template as it stands.
  const itemWords = useMemo(
    () => sections.flatMap((s) => s.items).filter((i) => i.type === "rich").map((i) => i.ratingOptions ?? []),
    [sections],
  );

  // Rating-system save-back: writes onto the template's own schema instead of
  // POSTing to the library table (see TemplateEditOverlays).
  const handleSaveRatingLevels: ComponentProps<typeof TemplateEditOverlays>["onSaveRatingLevels"] = (levels, orderDeviationConfirmed) => {
        setRatingSystem((prev) => {
          const nextLevels = levels.map((l, i) => {
            const next = fromEditorLevel(l, i);
            // Preserve per-level fields the shared editor does not author
            // (description feeds inspection helpers.backfillLevelDescriptions;
            // `default` is a legacy per-level flag) by re-attaching from the
            // prior level with the same id.
            const old = prev.levels.find((o) => o.id === next.id);
            if (old) {
              if (old.description !== undefined) next.description = old.description;
              if (old.default !== undefined) next.default = old.default;
            }
            return next;
          });
          const defaultLevelId = nextLevels.some((l) => l.id === prev.defaultLevelId)
            ? prev.defaultLevelId
            : nextLevels[0]?.id;
          // §8 — the order-deviation confirmation lives on the standard
          // object: the editor passes its final value (seeded from the
          // standard, cleared on any reorder, set by [Save anyway]).
          return { ...prev, levels: nextLevels, defaultLevelId, orderDeviationConfirmed };
        });
  };

  // #522 — the three authoring surfaces (TemplateEditSurfaces), arranged by
  // TemplateEditLayout per band. Selecting from a drawer closes it, so the
  // editor the selection points at is what the owner sees next; the desktop
  // columns keep their selection behavior exactly as before.
  const sectionRailEl = (fullWidth: boolean) => (
    <TemplateSectionRail fullWidth={fullWidth} sections={sections} activeSectionId={activeSectionId}
      onSelect={(sectionId) => { selectSectionById(sectionId); if (fullWidth) setDrawer(null); }}
      onAddSection={() => { addSection(); if (fullWidth) setDrawer(null); }}
      onDuplicateSection={duplicateSection} onDeleteSection={requestSectionDelete} onReorderSection={reorderSection}
      onRenameSection={(sectionId, title) => { const idx = findSectionIdx(sectionId); if (idx >= 0) renameSection(idx, title); }}
      onMoveSection={(sectionId, dir) => { const idx = findSectionIdx(sectionId); if (idx >= 0) moveSection(idx, dir); }} />
  );
  const itemListEl = (variant: TemplateItemListVariant) => (
    <TemplateItemList variant={variant} section={section} activeSection={activeSection}
      editingItem={editingItem} renameSection={renameSection} updateSections={updateSections}
      onSelectItem={(itemId) => { setEditingItem(itemId); setRightRail("properties"); if (variant !== "column") { setPreviewMode(false); setDrawer(null); } }}
      onAddItem={() => setAddModalOpen(true)} onAddSubItem={addSubItem} onDuplicateItem={duplicateItem}
      onRenameItem={(itemId, label) => updateItem(itemId, { label })} onDeleteItem={requestItemDelete}
      onCustomizeRating={(itemId) => { setCustomizingItemId(itemId); setDrawer(null); }}
      onMoveItem={moveItem} onReorderItem={reorderItem} />
  );
  const editorEl = (
    <TemplateEditorSurface layout={layout} sections={sections} selectedItem={selectedItem} previewMode={previewMode}
      rightRail={rightRail} onRightRailChange={setRightRail} sectionItems={section?.items ?? []} activeSection={activeSection}
      editingItem={editingItem} updateItem={updateItem} choicesText={choicesText} setChoicesText={setChoicesText}
      updateSections={updateSections} addCannedToItem={addCannedToItem} removeCannedFromItem={requestCannedDelete}
      onOpenLibrary={openCommentLibrary} categoryColor={catColor} allSections={sections} standardLevels={ratingSystem.levels}
      onJumpToCustomItem={(sectionId, itemId) => { jumpToCustomItem(sectionId, itemId); setDrawer(null); }}
      onCustomizeItem={(itemId) => setCustomizingItemId(itemId)} />
  );

  return (
    <div className="flex flex-col h-dvh bg-ih-bg-app">
      <TemplateEditHeader
        statutoryFormId={statutoryFormId}
        templateName={templateName}
        onTemplateNameChange={setTemplateName}
        version={version}
        previewMode={previewMode}
        onTogglePreview={() => setPreviewMode(!previewMode)}
        onOpenRatingSystem={() => setRatingModalOpen(true)}
        onSave={handleSave}
        onApplyToInspection={applyFlow.requestApply}
        saving={saving}
        dirty={dirty}
        propertyType={propertyType}
        commercialSubtype={commercialSubtype}
        onPropertyTypeChange={(patch) => { setPropertyType(patch.propertyType); setCommercialSubtype(patch.commercialSubtype); }}
        ncSummary={ncSummary}
        onNcSummaryChange={setNcSummary}
        summaryPage={summaryPage}
        onSummaryPageChange={setSummaryPage}
        defaultProfileId={defaultProfileId}
        onDefaultProfileIdChange={setDefaultProfileId}
        saveError={fetcherData?.error} sections={sections} onSectionsChange={(next) => updateSections(() => next)}
      />
      {/* #480 — the leave guard: browser close prompt + router blocker +
          stay/leave dialog while the editor holds unsaved changes. */}
      <WebUnsavedGuard atRisk={dirty} />
      {/* Rating-model scheme v11.6, §9 — the one-time backfill prompt. [Go to
          list] opens the custom-items list; dismissing it here does not
          clear the template flag, so it returns on the next load. */}
      {backfillPromptShown && (
        <Banner
          tone="warn"
          dismissible
          onDismiss={() => setBackfillPromptDismissed(true)}
          actions={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => { setRightRail("custom"); setBackfillPromptDismissed(true); }}
            >
              {m.templates_edit_backfill_go_list()}
            </Button>
          }
        >
          {backfillPromptCopy}
        </Banner>
      )}
      {previewMode ? (
        <div className="flex flex-1 overflow-hidden">
          <TemplatePreviewPane sections={sections} ratingSystem={ratingSystem} />
        </div>
      ) : (
      <TemplateEditLayout
        layout={layout}
        drawer={drawer}
        onDrawerChange={setDrawer}
        sectionTitle={section?.title}
        sectionRail={sectionRailEl(false)}
        sectionDrawer={sectionRailEl(true)}
        itemColumn={<div className="w-[280px] shrink-0 flex flex-col overflow-hidden">{itemListEl("column")}</div>}
        itemPane={itemListEl("pane")}
        itemDrawer={<div className="flex flex-col">{itemListEl("drawer")}</div>}
        editor={editorEl}
      />
      )}

      {/* #518 — add with label and type in one gesture, reusing the modal the
          inspection editor already ships. */}
      <AddItemTypeModal
        open={addModalOpen}
        onCancel={() => setAddModalOpen(false)}
        onConfirm={(label, type) => {
          addItem(label, type);
          setAddModalOpen(false);
          setDrawer(null);
          setPreviewMode(false);
        }}
      />
      <TemplateApplyDialogs flow={applyFlow} templateId={id} templateName={templateName} />

      {/* #483 — one confirm dialog for every delete on this route: section,
          item (leaf or subtree) and canned comment alike. */}
      {pendingDelete && (
        <ConfirmDialog
          open
          title={deleteConfirmCopy(pendingDelete).title}
          message={deleteConfirmCopy(pendingDelete).message}
          onConfirm={confirmPendingDelete}
          onCancel={cancelPendingDelete}
        />
      )}

      {/* Rating-model scheme v11.6, §9 — fake-custom cleanup, opened by the
          save gate above when the standard's words changed. */}
      {cleanupCandidates && (
        <FakeCustomCleanupDialog
          open
          candidates={cleanupCandidates}
          onSave={submitAfterCleanup}
          onCancel={() => { setCleanupCandidates(null); applyFlow.cancelPendingApply(); }}
        />
      )}

      <TemplateEditOverlays
        libraryTab={libraryTab}
        selectedItem={selectedItem}
        section={section}
        comments={comments}
        serverComments={serverComments}
        commentLibrarySearch={commentLibrarySearch}
        setCommentLibrarySearch={setCommentLibrarySearch}
        commentLibrarySelectedIdx={commentLibrarySelectedIdx}
        setCommentLibrarySelectedIdx={setCommentLibrarySelectedIdx}
        onCloseLibrary={() => setLibraryTab(null)}
        onInsertFromLibrary={addCannedFromLibrary}
        ratingModalOpen={ratingModalOpen}
        onCloseRatingModal={() => setRatingModalOpen(false)}
        editorSystem={editorSystem}
        onSaveRatingLevels={handleSaveRatingLevels}
        itemWords={itemWords}
        customizingItem={customizingItem}
        standardLevels={ratingSystem.levels}
        onSaveCustomRating={saveCustomRating}
        onCloseCustomRating={() => setCustomizingItemId(null)}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Error boundary                                                     */
/* ------------------------------------------------------------------ */

/**
 * Local boundary so a failed template fetch (404/403) or an unexpected render
 * error surfaces an actionable message + a way back to the list, instead of a
 * blank full-screen editor that looks like "the editor never opened".
 */
export function ErrorBoundary() {
  return (
    <RouteErrorNotice
      error={useRouteError()}
      messages={{ notFound: m.templates_edit_error_not_found(), forbidden: m.templates_edit_error_forbidden(), generic: m.templates_edit_error_generic() }}
      back={{ to: "/library/templates", label: m.templates_edit_error_back() }}
      fullScreen
    />
  );
}
