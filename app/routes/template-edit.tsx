import { useState, useEffect, useMemo } from "react";
import type { ComponentProps } from "react";
import { useLoaderData, useRouteError } from "react-router";
import type { loader } from "./template-edit.server";
export { loader, action } from "./template-edit.server";
import { RATING_PRESETS } from "~/components/template/types";
import type { RatingSystem } from "~/components/template/types";
import { toEditorLevel, fromEditorLevel } from "~/lib/editor/rating-level-adapter";
import { SectionAuthorHeader } from "~/components/template/SectionAuthorHeader";
import { SectionPreview } from "~/components/template/SectionPreview";
import { SectionRail } from "@core/field-ui/components/editor-shared/SectionRail";
import { ItemList } from "@core/field-ui/components/editor-shared/ItemList";
import type { PropertyType } from "~/components/template/types";
import { useCannedComments } from "@core/field-ui/hooks/useCannedComments";
import { buildCannedFromText, TAB_SEVERITY, type CannedTab } from "~/lib/editor/canned-from-library";
import { useGuardedSubmit } from "~/hooks/useGuardedSubmit";
import { m } from "~/paraglide/messages";
import { RouteErrorNotice } from "~/components/RouteErrorNotice";
import { TemplateFieldHost } from "~/components/field/WebFieldHost";
import { buildTemplatePayload } from "~/lib/editor/template-edit-payload";
import { useTemplateEditStructure } from "./template-edit-structure";
import { TemplateEditHeader } from "~/components/template/TemplateEditHeader";
import { TemplateEditRightRail } from "~/components/template/TemplateEditRightRail";
import { TemplateEditOverlays } from "~/components/template/TemplateEditOverlays";

export function meta() {
  return [{ title: m.templates_edit_meta_title() }];
}

/* ------------------------------------------------------------------ */

export default function TemplateEditPage() { return <TemplateFieldHost><TemplateEditPageBody /></TemplateFieldHost>; }
function TemplateEditPageBody() {
  const { id, name: initialName, version: initialVersion, schema: initial, defectCategories, defaultProfileId: initialDefaultProfileId, statutoryFormId } = useLoaderData<typeof loader>();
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

  const [templateName, setTemplateName] = useState(initialName);
  const [defaultProfileId, setDefaultProfileId] = useState<string>(initialDefaultProfileId ?? "");
  const [propertyType, setPropertyType] = useState<PropertyType | undefined>(initial.propertyType);
  const [commercialSubtype, setCommercialSubtype] = useState<string | undefined>(initial.commercialSubtype);
  const [ratingSystem, setRatingSystem] = useState<RatingSystem>(
    initial.ratingSystem || { name: "Standard 5-Level", defaultLevelId: "S", levels: RATING_PRESETS[1].levels },
  );
  const [previewMode, setPreviewMode] = useState(false);
  const [ratingModalOpen, setRatingModalOpen] = useState(false);
  const [choicesText, setChoicesText] = useState("");
  const [saveSuccess, setSaveSuccess] = useState(false);

  const {
    sections, activeSection, editingItem, setEditingItem, rightRail, setRightRail,
    section, activeSectionId, findSectionIdx, selectSectionById, updateSections,
    addSection, renameSection, removeSection, moveSection, reorderSection,
    addItem, addSubItem, removeItem, moveItem, reorderItem, updateItem, duplicateItem,
    addCannedToItem, removeCannedFromItem,
  } = useTemplateEditStructure(initial.sections || []);

  const fetcherData = fetcher.data as { ok?: boolean; error?: string; version?: number } | undefined;

  useEffect(() => {
    if (fetcherData?.ok) {
      setSaveSuccess(true);
      const timer = setTimeout(() => setSaveSuccess(false), 2000);
      return () => clearTimeout(timer);
    }
  }, [fetcherData]);

  /* ---- Save ---- */
  function handleSave() {
    submit(
      { name: templateName, schema: JSON.stringify(buildTemplatePayload({ propertyType, commercialSubtype, sections, ratingSystem })), defaultProfileId: defaultProfileId ?? "" },
      { method: "post" },
    );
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
    comments.setFilterMode("auto"); // ensure item context rides fetchFiltered
    setCommentLibrarySearch("");
    setCommentLibrarySelectedIdx(0);
    setLibraryTab(tab);
  }

  // Stable reference so the shared editor's seed effect (keyed on the `system`
  // prop identity) does not re-seed and discard in-progress edits on unrelated
  // re-renders while the modal is open.
  const editorSystem = useMemo(
    () => ({ id, name: ratingSystem.name || m.templates_edit_rating_system(), slug: "template", levels: ratingSystem.levels.map(toEditorLevel) }),
    [id, ratingSystem],
  );

  // Rating-system save-back: writes onto the template's own schema instead of
  // POSTing to the library table (see TemplateEditOverlays).
  const handleSaveRatingLevels: ComponentProps<typeof TemplateEditOverlays>["onSaveRatingLevels"] = (levels) => {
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
          return { ...prev, levels: nextLevels, defaultLevelId };
        });
  };
  return (
    <div className="flex flex-col h-screen bg-ih-bg-app">
      <TemplateEditHeader
        statutoryFormId={statutoryFormId}
        templateName={templateName}
        onTemplateNameChange={setTemplateName}
        initialVersion={initialVersion}
        previewMode={previewMode}
        onTogglePreview={() => setPreviewMode(!previewMode)}
        onOpenRatingSystem={() => setRatingModalOpen(true)}
        onSave={handleSave}
        saving={saving}
        saveSuccess={saveSuccess}
        propertyType={propertyType}
        commercialSubtype={commercialSubtype}
        onPropertyTypeChange={(patch) => { setPropertyType(patch.propertyType); setCommercialSubtype(patch.commercialSubtype); }}
        defaultProfileId={defaultProfileId}
        onDefaultProfileIdChange={setDefaultProfileId}
        saveError={fetcherData?.error}
      />
      <div className="flex flex-1 overflow-hidden">
        {/* Section rail */}
        <SectionRail
          mode="author"
          sections={sections}
          activeSection={activeSectionId}
          onSelect={selectSectionById}
          onAddSection={addSection}
          onMoveSection={(id, dir) => {
            const idx = findSectionIdx(id);
            if (idx >= 0) moveSection(idx, dir);
          }}
          onDeleteSection={(id) => {
            const idx = findSectionIdx(id);
            if (idx >= 0) removeSection(idx);
          }}
          onReorderSection={reorderSection}
        />

        {/* Item nav (center column) */}
        <div className="w-[280px] shrink-0 flex flex-col overflow-hidden">
          {section && <SectionAuthorHeader section={section} activeSection={activeSection} renameSection={renameSection} updateSections={updateSections} />}
          {section ? (
            previewMode ? (
              <div className="flex-1 overflow-y-auto p-3"><SectionPreview section={section} /></div>
            ) : (
              <ItemList
                mode="author"
                items={section.items}
                sectionId={section.id}
                activeItemId={editingItem}
                onSelect={(id) => { setEditingItem(id); setRightRail("properties"); }}
                onAddItem={addItem}
                onAddSubItem={addSubItem}
                confirmSubtreeDelete
                onDuplicateItem={duplicateItem}
                onDeleteItem={removeItem}
                onMoveItem={moveItem}
                onReorderItem={reorderItem}
              />
            )
          ) : (
            <div className="flex-1 flex items-center justify-center text-[13px] text-ih-fg-3">{m.templates_edit_empty_add_section()}</div>
          )}
        </div>

        <TemplateEditRightRail
          selectedItem={selectedItem}
          previewMode={previewMode}
          rightRail={rightRail}
          onRightRailChange={setRightRail}
          sectionItems={section?.items ?? []}
          activeSection={activeSection}
          editingItem={editingItem}
          updateItem={updateItem}
          choicesText={choicesText}
          setChoicesText={setChoicesText}
          updateSections={updateSections}
          addCannedToItem={addCannedToItem}
          removeCannedFromItem={removeCannedFromItem}
          onOpenLibrary={openCommentLibrary}
          categoryColor={catColor}
        />
      </div>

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
