// Shared props and constants for ItemEditor (packages/field-ui). Split out of
// ./ItemEditor.tsx at the 400-line ceiling. Behavior-preserving move: no
// logic changed, only the module boundary.
import type { ItemOptions } from "../form/FormField";
import type { ItemAttribute } from "../../shared/types";
import type { ItemAttributeValue } from "./ItemAttributesPanel";
import type { DefectFieldsValue } from "./DefectFieldsRow";
import type { CannedInfoComment, CannedDefect, CannedTabId, LibraryMatch } from "./CannedCommentTabs";
import type { StripVideoRef } from "../media-studio/ItemPhotoStrip";
import type { AttachedRepairItem } from "../../hooks/useFindings";
import type { DefectTrade } from "../../shared/defect-fields";
import type { CustomDefectCategory } from "../../shared/custom-defects";
import type { EditorRatingLevel } from "../../shared/rating-levels";
import type { ItemEditorUiControl } from "./item-editor-ui";
import type { RatingCustom } from "../../shared/template-schema";
import { m } from "../../i18n";

/* C-14a — rating buttons render from the inspection's rating-system levels
 * (full words + always-on semantic colour). The hardcoded SAT/MON/DEF row
 * wrote ids the rest of the editor (severityForRatingId, getRatingColor,
 * pausesAdvance lookup) could never match. This fallback only covers the
 * no-levels edge and mirrors the server's fallback ids. */
export const FALLBACK_LEVELS: EditorRatingLevel[] = [
 { id: "Satisfactory", label: "Satisfactory", abbreviation: "Sat", severity: "good" },
 { id: "Monitor", label: "Monitor", abbreviation: "Mon", severity: "marginal", pausesAdvance: true },
 { id: "Defect", label: "Defect", abbreviation: "Def", severity: "significant", isDefect: true, pausesAdvance: true },
 { id: "Not Inspected", label: "Not Inspected", abbreviation: "N/I", severity: "minor" },
 { id: "Not Present", label: "Not Present", abbreviation: "N/P", severity: "minor" },
];

/* ------------------------------------------------------------------ */
/* Canned comment types */
/* ------------------------------------------------------------------ */

export interface ItemTabs {
 information?: CannedInfoComment[];
 limitations?: CannedInfoComment[];
 defects?: CannedDefect[];
}

export const CANNED_TAB_IDS: CannedTabId[] = ["information", "limitations", "defects"];

export function cannedTabLabel(id: CannedTabId): string {
 return id === "information"
  ? m.editor_item_tab_information()
  : id === "limitations"
  ? m.editor_item_tab_limitations()
  : m.editor_item_tab_defects();
}

/* ------------------------------------------------------------------ */
/* Props */
/* ------------------------------------------------------------------ */

export interface ItemEditorProps {
 item: { id: string; label: string; type: string; description?: string; options?: ItemOptions; tabs?: unknown; attributes?: ItemAttribute[]; ratingOptions?: string[]; ratingCustom?: RatingCustom } | undefined;
 sectionTitle: string | undefined;
 result: Record<string, unknown>;
 /** Rating-system levels for this inspection; falls back to the standard five. */
 ratingLevels?: EditorRatingLevel[];
 onRating: (rating: string) => void;
 onNotes: (notes: string) => void;
 onNotesBlur: (notes: string, itemId?: string) => void;
 /** Module B — capture a non-rich typed value onto result.value (collab doc). */
 onValue?: (value: string | boolean | number) => void;
 onToggleCanned?: (tabName: string, cannedId: string, included: boolean) => void;
 /** FE-2 — opens the photo picker (the button was previously unwired). */
 onAddPhoto?: () => void;
 /** #494 — the add tile's secondary action: open the source chooser instead of the remembered source. */
 onAddPhotoChooser?: () => void;
 photoUploading?: boolean;
 /** B-20 — add a field-authored defect into result.customComments.defects. */
 onAddCustomDefect?: (input: { title: string; comment: string; category: CustomDefectCategory; trade?: DefectTrade | null; location?: string; sourceCannedId?: string; sourceCustomId?: string }) => void;
 /** #514 — edit a saved custom defect in place (same id, new field values).
  *  The write is an upsert by id: photos and the included flag survive. */
 onUpdateCustomDefect?: (input: { id: string; title: string; comment: string; category: CustomDefectCategory; trade?: DefectTrade | null; included: boolean }) => void;
 /** Track H (B-20 back-flow) — save the custom defect into the tenant library
  *  (best-effort; failure must not block the defect itself). */
 onSaveDefectToLibrary?: (input: { title: string; comment: string; category: CustomDefectCategory }) => void;
 onToggleCustomDefect?: (customId: string, included: boolean) => void;
 /** NI reason path (shared/limitations) — a tapped or typed custom limitation. */
 onAddCustomLimitation?: (entry: { id: string; title: string; comment: string; included: boolean }) => void;
 onToggleCustomLimitation?: (customId: string, included: boolean) => void;
 /** FE-3 — open the photo picker targeting a specific defect row. */
 onAddDefectPhoto?: (target: { kind: "canned" | "custom"; id: string }) => void;
 /** Camera straight to this defect, skipping the source chooser/remembered source. */
 onAddDefectPhotoCamera?: (target: { kind: "canned" | "custom"; id: string }) => void;
 onReuseDefectPhoto?: (target: { kind: "canned" | "custom"; id: string }) => void;
 defectStates?: Map<string, DefectFieldsValue>;
 locationSuggestions?: string[];
 onDefectFields?: (cannedId: string, patch: Partial<DefectFieldsValue>) => void;
 missingFields?: Map<string, { location: boolean; trade: boolean }>;
 /** Track H (IA-7) — the EFFECTIVE tenant/inspection policy: which defect
  *  fields are required at publish. Drives the proactive red asterisk on
  *  every defect row (missingFields still unions in post-gate flags). */
 requiredDefectFields?: { location: boolean; trade: boolean };
 /** Authoring unification Plan-4 module K — tenant defect_categories color
  *  lookup (keyed by name AND id), forwarded to CannedCommentTabs so every
  *  canned/custom defect chip renders the tenant's configured color. */
 categoryColor?: Map<string, string>;
 /** IA-59 — tenant defect categories offered in the custom-defect dropdown. */
 defectCategories?: Array<{ id: string; name: string; drivesSummary?: boolean }>;
 /** Rating-model scheme v11.6, §3/§4 — the section this item belongs to
  *  (the summary-check rows are keyed by item + section). */
 sectionId?: string;
 /** The unit scope findings are keyed by (null/undefined: common scope);
  * the equipment check's session cache is scoped the same way. */
 unitId?: string | null;
 /** Rating-model scheme v11.6, §3 — how the current rating was entered.
  *  Only a keyboard rating opens the defect form (and focuses it); a
  *  pointer tap only expands the defects tab, never moves focus. */
 lastRatingSource?: 'pointer' | 'keyboard' | null;
 /** Rating-model scheme v11.6, §3 — the Defect prompt's [Ignore]: persist
  *  `defectPromptDismissed` on this item (per-item, per-inspection). */
 onDismissDefectPrompt?: () => void;
 /** Rating-model scheme v11.6, §3 — re-open an ignored Defect prompt
  *  from the card's "ignored" marker (clears `defectPromptDismissed`). */
 onClearDefectIgnore?: () => void;
 /** Rating-model scheme v11.6, §3 — "Don't pause on this item": persist
  *  `monitorPauseDismissed` for a Monitor rating. */
 onDismissMonitorPause?: () => void;
 /** Rating-model scheme v11.6, §3 — cancel a Monitor ignore from the
  *  card's "won't pause" marker (clears `monitorPauseDismissed`). */
 onClearMonitorIgnore?: () => void;
 /** Rating-model scheme v11.6, §3 — the leave-defect prompt is showing
  *  for this item (rated defect, now rated something else, with an
  *  included defect comment). */
 leaveDefectPrompt?: boolean;
 /** Rating-model scheme v11.6, §3 — leave-defect prompt [Keep note]:
  *  dismiss, keeping the comment (also the default when leaving the item). */
 onKeepDefectComment?: () => void;
 /** Rating-model scheme v11.6, §3 — leave-defect prompt [Exclude from summary]:
  *  switch every included defect comment on this item off. */
 onExcludeDefectComment?: () => void; onItemAttribute?: (itemId: string, attributeId: string, value: ItemAttributeValue) => void;
 /** Nameplate Also-on-the-plate rows: add them as new attributes on the
  *  item (blank on the template too when the toggle is on). Resolves
  *  false on failure so the sheet can state it and stay open. */
 onAddAttributes?: (itemId: string, attributes: Array<{ name: string; value: string }>, addToTemplate: boolean) => Promise<boolean> | boolean;
 /** Whether the sheet may offer "Also add to my template". */
 nameplateTemplateEligibility?: {
  role?: string; online: boolean; editable: boolean;
  isReinspection: boolean; itemFromTemplate: boolean;
 };
 onCloneLast?: (scope: 'rating' | 'rating_notes') => void;
 cloneDefaultScope?: 'rating' | 'rating_notes';
 tagChipRow?: React.ReactNode;
 /** B-19b — called when "/" is typed at a line/word start in the notes field. */
 onOpenSnippets?: () => void;
 onOpenLibrary?: () => void; // phone: a button in the notes toolbar opens the library sheet
 /** Track H (IA-5 / migration step 3) — searches the whole tenant comment library
  *  (incl. imported libraries); powers the "From your library" group under
  *  the Defects-tab search. */
 onSearchLibrary?: (query: string) => Promise<LibraryMatch[]>;
 /**
  * Task 4 — local blob previews for photos queued while offline.
  * Rendered in the photo strip after confirmed server photos.
  */
 queuedPreviews?: Array<{ name: string; objectUrl: string }>;
 /** Task 6 — repair items already snapshotted onto this finding. */
 attachedRepairItems?: AttachedRepairItem[];
 /** Task 6 — attach a repair item to this item (snapshots estimate + contractor). */
 onAttachRepairItem?: (itemId: string, snap: AttachedRepairItem) => void;
 /** Task 6 — detach a repair item from this item by recommendationId. */
 onDetachRepairItem?: (itemId: string, recommendationId: string) => void;
 /** Task 8 — the inspection id; used to build per-photo thumbnail URLs. */
 inspectionId?: string;
 /** The report being edited; separates sibling reports' equipment state. */
 reportId?: string;
 /** Task 8 — the inspection's report-cover key, so the strip rings the cover thumb. */
 coverKey?: string | null;
 /** Task 8 — open the unified MediaViewer for this item at photo index `i`. */
 onOpenPhoto?: (itemId: string, index: number) => void;
 /** Task 8 — persist a new photo order. CONTRACT: `order` is the ORIGINAL key order. */
 onReorderPhotos?: (itemId: string, order: string[]) => void;
 /** Task 9 — bulk-detach the given photoIndex set (strip emits indices high→low). */
 onBulkDetachPhotos?: (itemId: string, indices: number[]) => void;
 /** Task 9b — the OTHER items this item's photos can be moved to. */
 moveTargets?: Array<{ itemId: string; label: string; sectionId?: string }>;
 /** Task 9b — bulk-move the given photoIndex set (high→low) to a target item. */
 onBulkMovePhotos?: (itemId: string, indices: number[], to: { itemId: string; sectionId?: string }) => void;
 /** Plan 7 — resolve a Stream poster URL for a video strip thumbnail (fail-closed → null). */
 videoPosterUrl?: (video: StripVideoRef) => string | null;
 /** #181 PR-G — resolve the local blob URL for a pending (offline) photo entry. */
 pendingPhotoUrl?: (pendingId: string) => string | undefined;
 /** #61 — `inspection_results.id`, the artifact an AI content-review row cites.
  *  Absent/null ⇒ the AI writing-assistance affordance is not offered at all,
  *  because a review recorded against no artifact is not evidence of anything. */
 resultId?: string | null;
 /** The owner's store for the interface state (so it outlives a layout swap; absent: kept here), and a ref this fills with a function that commits uncommitted note text. */
 uiControl?: ItemEditorUiControl; notesFlushRef?: { current: (() => void) | null };
}
