/*
 * Core editor state: the inspection state, the collab document, findings,
 * prefs, presence, structural editing and the layout shell state. Everything
 * else in the editor reads from what this hook returns.
 */
import { useState, useMemo, useEffect, useRef } from "react";
import { useFieldSlots } from "../context";
import type { EditorData, FieldDataSource } from "../data-source";
import { useInspectionState, type InspectionSchema } from "../hooks/useInspection";
import { useFindings } from "../hooks/useFindings";
import { useInspectionPrefs } from "../hooks/useInspectionPrefs";
import { usePhotoBatchUpload } from "../hooks/usePhotoBatchUpload";
import { usePresence } from "../hooks/usePresence";
import { useResultsDoc } from "../collab/use-results-doc";
import { useDiscardedCopyNotice } from "../collab/use-discarded-copy-notice";
import { useMediaDrain } from "../hooks/useMediaDrain";
import { useResultsProjection } from "../hooks/useResultsProjection";
import { resolveActivePropertyPreset } from "../shared/property-preset";
import { useStructureEdit } from "../hooks/useStructureEdit";
import { useEditorLayout } from "../hooks/useBreakpoint";
import { useItemStepping } from "../hooks/useItemStepping";
import { useItemEditorUiStore } from "../components/editor/item-editor-ui";
import { useResetBatchOnPhone } from "../hooks/useResetBatchOnPhone";
import { type MobileDrawerId } from "../components/editor/MobileDrawerTriggers";

export function useEditorCore(ctx: {
  data: EditorData;
  dataSource: FieldDataSource;
  displayLocale: string;
  activeUnitId: string | null;
  liveWhenReadOnly: boolean;
  pageReadOnly: boolean;
  readOnly: boolean;
  slots: ReturnType<typeof useFieldSlots>;
}) {
  const {
    data, dataSource, displayLocale, activeUnitId, liveWhenReadOnly, pageReadOnly, readOnly, slots,
  } = ctx;
  // Commercial subtype-preset fields (nra, floorCount, sprinklered, ...) persist
  // in the property_facts JSON envelope, but the editor reads facts as flat
  // inspection[key]. Spread the envelope onto the seeded inspection so those
  // keys resolve uniformly for PropertyInfoForm and the report preview.
  // Dedicated columns win when a key exists in both (envelope first, row last).
  // Design 2026-07-13-oi-property-facts-commercial-persist.
  const seededInspection = useMemo(() => {
  const insp = data.inspection as Record<string, unknown>;
  const envelope = (insp.propertyFacts as Record<string, unknown> | null) ?? {};
  return { ...envelope, ...insp };
  }, [data.inspection]);

  const state = useInspectionState({
  inspection: seededInspection,
   locale: displayLocale,
  schema: data.schema as unknown as InspectionSchema,
  results: data.results,
  ratingLevels: data.ratingLevels,
  activeUnitId,
  });

  // The Property Info field list. For a commercial inspection with a chosen
  // subtype, thread that subtype's preset (nra/floorCount/... for office, etc.)
  // so those report-visible fields become editable and persist through the
  // metadata envelope. Recomputes when the Phase T selector changes
  // commercialSubtype (live, no fetch). resolveActivePropertyPreset returns
  // undefined for residential / no-subtype so PropertyInfoForm keeps its own
  // default field set (no residential regression, non-empty commercial fallback).
  const activePropertyPreset = useMemo(() => {
  const insp = state.inspection as Record<string, unknown>;
  return resolveActivePropertyPreset(
  insp.propertyType as string | null | undefined,
  insp.commercialSubtype as string | null | undefined,
  data.commercialPresets,
  );
  }, [state.inspection, data.commercialPresets]);

  /* ---------------------------------------------------------------- */
  /* #181 — collab Y.Doc (real-time editing; the only editor write path) */
  /* ---------------------------------------------------------------- */

  // Collaboration is unconditional: every editor write routes through the Y.Doc
  // (the legacy CAS / offline-queue write path was retired in Phase 5). The doc
  // connects in a client-only effect, so `collab?.doc` is briefly null on the
  // SSR / first-paint window before the connection initialises.
  //
  // #181 PR-G — the collab onSynced (initial connect + every reconnect) triggers
  // the offline media drain. `drainRef` breaks the cycle: useResultsDoc needs the
  // drain callback, but the drain (useMediaDrain) needs the live doc that
  // useResultsDoc returns. The ref is filled right after useMediaDrain below.
  const drainRef = useRef<() => void>(() => {});
  // A host whose read-only page is a published report opts out of the live socket (`liveWhenReadOnly`): the server accepts it and
  // closes it on every open. The key makes read-only <-> editable a NEW connection, so a lock seen on the old one is not inherited.
  // #477 — "Saved" requires the sync step: a write that reached the local doc
  // reports 'saved-local' ("Saved on this device"), and this onSynced
  // callback is what promotes it to 'saved' once the server has confirmed it.
  const saveStatusRef = useRef(state.saveStatus);
  saveStatusRef.current = state.saveStatus;
  const collab = useResultsDoc(String(data.inspection.id), () => { drainRef.current(); if (saveStatusRef.current === "saved-local") state.setSaveStatus("saved"); }, liveWhenReadOnly || !pageReadOnly, pageReadOnly ? "read-only" : "editable", data.reportId);
  // The collab doc has the server's state, so a scope switch needs no fetch. Also the gate useFindings uses to hold doc writes until the first sync.
  const collabSynced = Boolean(collab?.synced) && collab?.lineageHold !== true; // a held connection (stale copy not backed up) is not syncing
  // #478 — the blocking recovery notice for a discarded local copy (see useDiscardedCopyNotice).
  const discardedCopy = useDiscardedCopyNotice(collab);
  // Read-only: the document is still read, projected and synced, but no write helper is ever handed it. A Yjs map `set`
  // does not pass through `doc.transact`, so withholding the document is the one guard that cannot be bypassed.
  const writeDoc = readOnly ? null : collab?.doc ?? null;

  // #181 PR-G — build the media drain (uploader + doc swap) over the live doc.
  // #490 — the drain's progress is the phone connection line's upload count.
  const { drain: mediaDrain, status: mediaDrainStatus } = useMediaDrain(String(data.inspection.id), writeDoc, undefined, data.reportId);
  drainRef.current = mediaDrain;

  // Online photo upload, on its own channel so an autosave can never cancel an in-flight upload (and vice
  // versa). `busy` is true while a batch is out; `outcomes` are the finished batches the effect below attaches.
  const photoUpload = usePhotoBatchUpload(String(data.inspection.id), writeDoc, data.reportId);

  // Once the doc is live, project it into the editor's `results`. First paint uses
  // data.results; until the doc has synced its projection is merged, not adopted.
  useResultsProjection(collab, state.setResults);

  /* ---------------------------------------------------------------- */
  /* Findings (CRUD) */
  /* ---------------------------------------------------------------- */

  const findings = useFindings(state.results, state.setResults, {
  sectionIdForItem: state.sectionIdForItem,
  setDirty: state.setDirty,
  setSaveStatus: state.setSaveStatus,
  inspectionId: String(state.inspection.id),
     // #181 — every write routes through the Y.Doc. The doc is briefly null on the SSR / first-paint window before the connection initialises.
     // `synced` holds doc writes in useFindings until the first sync lands (early-edit race).
     collab: writeDoc ? { doc: writeDoc, synced: collabSynced } : undefined,
     // Phase U (Batch C1) — scope every read/write to the active unit (null = _default).
     activeUnitId,
  });

  /* ---------------------------------------------------------------- */
  /* Inspection prefs (tenant clone scope, auto-advance delay, pinned tags) */
  /* ---------------------------------------------------------------- */

  // IA-130 — `loaded` is not decoration. Until the tenant's prefs come back this
  // hook reports DEFAULTS, and the editor took them at face value: an inspector
  // who set auto-advance to "Never" got "keyboard only" for the opening moments
  // of every session, and forever if the fetch failed. Auto-advance is the core
  // interaction of a field speed-scan, so behaving differently from the
  // configuration — silently — is the worst shape this could take.
  const { prefs: inspectionPrefs, loaded: prefsLoaded, patch: patchPrefs, saveFailed: prefsSaveFailed, saving: prefsSaving } = useInspectionPrefs();

  /* ---------------------------------------------------------------- */
  /* Presence roster (multi-inspector collaboration) */
  /* ---------------------------------------------------------------- */

  const presence = usePresence({
   inspectionId: String(state.inspection.id),
   userName: "Inspector",
   enabled: true,
  });

  useEffect(() => {
   presence.setFocus(state.activeItemId);
  }, [state.activeItemId]);

  const fieldSession = dataSource.session();

  const structure = useStructureEdit({
   inspectionId: String(state.inspection.id), rawSnapshot: data.templateSnapshot,
   collabEditing: fieldSession.collabEditing,
   results: state.results,
   templateId: (state.inspection.templateId as string | null | undefined) ?? null,
   reportId: data.reportId ?? null,
   // Phase U (Batch C2a) — scope the delete-impact tally to the active unit.
   activeUnitId,
   // Optimistic display refresh: structural edits POST + skip revalidation, so
   // push the new section list straight into editor state (the rail / item list
   // re-render immediately instead of only after a reload).
   onApply: (next) => state.setSections(next.sections as unknown as Parameters<typeof state.setSections>[0]),
  });

  /* Mobile shell state */
  // The layout band decides the tree. `isMobile` is every touch layout (phone and tablet), which share the
  // touch entry points (the add-media chooser, the library button, drawers that close on a pick).
  const layout = useEditorLayout(data.initialLayout, slots.onLayoutObserved);
  const isPhone = layout === "phone";
  const isMobile = layout !== "desktop";
  const [mobileDrawer, setMobileDrawer] = useState<MobileDrawerId | null>(null);
  // #489 — the phone stack's section level (inspection → section → item):
  // null is the inspection level (the section list); set is the section
  // whose items are on screen with no item open yet. The item level is
  // `state.activeItemId`, as before. `usePhonePositionUrl` keeps this and
  // the item in the URL, so back walks up a level and a reload restores it.
  const [phoneSectionId, setPhoneSectionId] = useState<string | null>(null);
  // Owned here, above the layout, so a swap of the tree keeps what is half typed and what is half committed.
  const itemUi = useItemEditorUiStore();
  const notesFlushRef = useRef<(() => void) | null>(null);
  const stepper = useItemStepping(state, notesFlushRef); // opens on an item; Previous / Next on the touch layouts
  useResetBatchOnPhone(isPhone, state.batchMode, state.setBatchMode, state.setBatchSelected);
  return {
    state, activePropertyPreset, collab, collabSynced, discardedCopy, writeDoc, photoUpload,
    findings, inspectionPrefs, prefsLoaded, patchPrefs, prefsSaveFailed, prefsSaving, presence, structure, layout, isPhone, isMobile,
    mobileDrawer, setMobileDrawer, phoneSectionId, setPhoneSectionId, itemUi, notesFlushRef, stepper,
    mediaDrain, mediaDrainStatus,
  };
}
