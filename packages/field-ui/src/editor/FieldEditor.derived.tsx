/*
 * Derived read models for the active item: the tag library projections, the
 * defect structured-field projections, the photo/location suggestion sets,
 * the publish-gate missing-field map, the required-fields policy, and the
 * statutory panel state.
 */
import { useState, useMemo } from "react";
import type { EditorData } from "../data-source";
import { useInspectionState } from "../hooks/useInspection";
import { useAddStatutoryInstance } from "../hooks/useAddStatutoryInstance";
import { useFindings } from "../hooks/useFindings";
import { useInspectionPrefs } from "../hooks/useInspectionPrefs";
import {
  useStatutoryGroups,
  useStatutoryFormProgress,
  useStructuralEditingAllowed,
} from "../hooks/useStatutoryGroups";
import { RevisionBanner } from "../components/statutory/RevisionBanner";
import { type TagPin } from "../components/editor/TagChipRow";
import type { DefectFieldsValue } from "../components/editor/DefectFieldsRow";
import type { PublishReadiness } from "../shared/types";

export function useEditorDerived(ctx: {
  state: ReturnType<typeof useInspectionState>;
  findings: ReturnType<typeof useFindings>;
  publishReadiness: PublishReadiness | null;
  data: EditorData;
  inspectionPrefs: ReturnType<typeof useInspectionPrefs>["prefs"];
  readOnly: boolean;
}) {
  const { state, findings, publishReadiness, data, inspectionPrefs, readOnly } = ctx;
  /* ---------------------------------------------------------------- */
  /* Tag library fetch + memos */
  /* ---------------------------------------------------------------- */

  // Track H (C-12): the tag library now arrives via the loader (token-relay)
  // instead of a raw client fetch against /api/tags.
  const tagLibrary = (data.tagLibrary ?? []) as TagPin[];

  // Authoring unification Plan-4 module K — one tenant-wide category → color
  // lookup, built once from the loader's single fetch, keyed by BOTH name and
  // id (a defect's stored `category` may be either a legacy seed name or a
  // defect_categories.id, mirroring how the report resolves drivesSummary).
  const catColor = useMemo(() => {
   const map = new Map<string, string>();
   for (const c of data.defectCategories ?? []) {
    map.set(c.name, c.color);
    map.set(c.id, c.color);
   }
   return map;
  }, [data.defectCategories]);

  const pinnedTags = useMemo(() => {
  return inspectionPrefs.pinnedTagIds
  .map(id => tagLibrary.find(t => t.id === id))
  .filter((t): t is TagPin => Boolean(t));
  }, [inspectionPrefs.pinnedTagIds, tagLibrary]);

  const activeTagIds = useMemo(() => {
  if (!state.activeItemId) return new Set<string>();
  const tags = state.tagsByItem?.[state.activeItemId] || [];
  return new Set(tags.map((t: { id: string }) => t.id));
  }, [state.activeItemId, state.tagsByItem]);

  /* ---------------------------------------------------------------- */
  /* Defect structured fields — local-state projections for ItemEditor */
  /* ---------------------------------------------------------------- */

  const activeResult = state.activeItemId
  ? findings.getResult(state.activeItemId, state.currentSection?.id)
  : null;

  const defectStates = useMemo(() => {
  const map = new Map<string, DefectFieldsValue>();
  const defects = (activeResult as Record<string, unknown> | null)?.tabs as
  | { defects?: Array<Record<string, unknown>> }
  | undefined;
  const rows = Array.isArray(defects?.defects) ? defects!.defects : [];
  for (const d of rows) {
  const cannedId = typeof d.cannedId === "string" ? d.cannedId : "";
  if (!cannedId) continue;
  map.set(cannedId, {
  location:  typeof d.location  === "string" ? d.location  : null,
  trade:     typeof d.trade     === "string" ? (d.trade     as DefectFieldsValue["trade"])     : null,
  deadline:  typeof d.deadline  === "string" ? (d.deadline  as DefectFieldsValue["deadline"])  : null,
  timeframe: typeof d.timeframe === "string" ? (d.timeframe as DefectFieldsValue["timeframe"]) : null,
  // #488 — the per-defect category override, stored on the state row.
  category:  typeof d.category  === "string" ? d.category  : null,
  });
  }
  return map;
  }, [activeResult]);

  // Photos tab badge (P3): the distinct photo keys in the results map. One item can sit under two keys (composite and
  // bare), so lengths are not summed; an entry with no key (a video, a pending upload) is not counted.
  const inspectionPhotoCount = useMemo(() => {
  const keys = new Set<string>();
  for (const value of Object.values(state.results)) {
  const photos = (value as Record<string, unknown> | null)?.photos;
  if (Array.isArray(photos)) for (const p of photos) { const k = typeof p === "string" ? p : (p as { key?: string } | null)?.key; if (k) keys.add(k); }
  }
  return keys.size;
  }, [state.results]);

  const locationSuggestions = useMemo(() => {
  const set = new Set<string>();
  for (const value of Object.values(state.results)) {
  const tabs = (value as Record<string, unknown> | null)?.tabs as
  | { defects?: Array<Record<string, unknown>> }
  | undefined;
  const rows = Array.isArray(tabs?.defects) ? tabs!.defects : [];
  for (const d of rows) {
  if (typeof d.location === "string" && d.location.length > 0) set.add(d.location);
  }
  }
  return Array.from(set);
  }, [state.results]);

  const missingFields = useMemo(() => {
  const map = new Map<string, { location: boolean; trade: boolean }>();
  if (!publishReadiness) return map;
  for (const b of publishReadiness.blockingDefects) {
   map.set(b.cannedId, {
    location: b.missing.includes('location'),
    trade:    b.missing.includes('trade'),
   });
  }
  return map;
  }, [publishReadiness]);

  // IA-7 — effective required-defect-fields policy: per-inspection override
  // (NULL = inherit) falls back to the tenant default from inspection prefs.
  // Drives the proactive red asterisk on every defect row.
  const requiredDefectFields = useMemo(() => {
   const override = (data.inspection as Record<string, unknown>).requireDefectFieldsOverride as
    'none' | 'location' | 'trade' | 'both' | null | undefined;
   const effective = override ?? inspectionPrefs.requireDefectFields;
   return {
    location: effective === 'location' || effective === 'both',
    trade:    effective === 'trade'    || effective === 'both',
   };
  }, [data.inspection, inspectionPrefs.requireDefectFields]);

  /* ---------------------------------------------------------------- */
  /* D8 — structural editing (section add/dup/delete/move)           */
  /* ---------------------------------------------------------------- */

   const statutoryGroups = useStatutoryGroups(data.templateSnapshot);
   // Every structural edit is refused server-side on a statutory inspection, so
   // the controls for them are withheld rather than offered and rejected.
   const canEditStructure = useStructuralEditingAllowed(data.templateSnapshot) && !readOnly;
   // Which group is having an instance added, if any. Null closes the drawer.
   const [addingToGroup, setAddingToGroup] = useState<string | null>(null);
   // Guarded rather than a raw write: recording an instance is a user
   // mutation, and a second click before the first settles would write the same
   // panel twice at the same index.
   const statutoryInstance = useAddStatutoryInstance(String(data.inspection.id));
   // Visible while filling rather than at the end: an inspector who learns the
   // form is short two answers when he presses send is already three houses away.
   const formProgress = useStatutoryFormProgress(data.templateSnapshot, state.results);
   // Which revision governs this inspection, decided on the server and only
   // displayed here — two implementations of a date-window question disagree at
   // some boundary, and nobody checks a date boundary by hand. Null when there
   // is nothing to say, which is every ordinary inspection.
   const revisionBannerEl = data.revisionStatus ? (
     <div className="mb-4"><RevisionBanner status={data.revisionStatus}
       inspectionDate={String(state.inspection.date ?? "").slice(0, 10)} /></div>
   ) : null;
  return {
    tagLibrary, catColor, pinnedTags, activeTagIds, defectStates, inspectionPhotoCount,
    locationSuggestions, missingFields, requiredDefectFields, statutoryGroups, canEditStructure,
    addingToGroup, setAddingToGroup, statutoryInstance, formProgress, revisionBannerEl,
  };
}
