import type { ComponentProps } from "react";
import { VersionHistoryPanel } from "../components/collab/VersionHistoryPanel";
import type { DiscardedCopyNotice as DiscardedCopyNoticeData } from "../collab/results-doc-connection";
import { BurstCamera } from "../components/editor/BurstCamera";
import { CommentLibraryDrawer } from "../components/editor/CommentLibraryDrawer";
import { TagPickerModal } from "../components/editor/TagPickerModal";
import { UnitsManager } from "../components/editor/UnitsManager";
import type { UnitScopeRow } from "../components/editor/BreadcrumbDropdown";
import type { useInspectionState } from "../hooks/useInspection";
import type { useStructureEdit } from "../hooks/useStructureEdit";
import type { useReportCoverWrites } from "../hooks/useReportCoverWrites";
import type { useAddStatutoryInstance } from "../hooks/useAddStatutoryInstance";
import type { useStatutoryGroups } from "../hooks/useStatutoryGroups";
import type { useCannedComments } from "../hooks/useCannedComments";
import type { usePhotoOps } from "../hooks/usePhotoOps";
import type { PhotoStudioItem } from "../components/media-studio/photo-studio-target";
import type { EditorCapabilities } from "../hooks/useEditorCapabilities";

/**
 * The prop contract for `SharedOverlays`, split out when that file crossed
 * the 400-line gate. Pure movement: the interface is byte-identical, and
 * `SharedOverlays` re-exports it, so any importer of the type keeps working.
 */
type PhotoOps = ReturnType<typeof usePhotoOps>;

export interface SharedOverlaysProps {
  state: ReturnType<typeof useInspectionState>;
  caps: EditorCapabilities;
  structure: ReturnType<typeof useStructureEdit>;
  coverWrites: ReturnType<typeof useReportCoverWrites>;
  comments: ReturnType<typeof useCannedComments>;
  statutoryInstance: ReturnType<typeof useAddStatutoryInstance>;
  statutoryGroups: ReturnType<typeof useStatutoryGroups>;
  /** The live collaboration document; null until the connection is up. */
  collabDoc: ComponentProps<typeof VersionHistoryPanel>["doc"];
  inspectionId: string;
  /** The named report open in the editor; absent means the primary report. */
  reportId?: string;
  /** The phone layout: the comment library opens as a bottom sheet instead of the right-hand drawer. */
  phone: boolean;
  streamCustomerSubdomain: string | null;
  /** Asks the host to reload the editor data (after a version restore). */
  onReload: () => void;

  /* Burst camera */
  handleBurstCommit: ComponentProps<typeof BurstCamera>["onCommit"];
  /** #494 — a denied camera in BurstCamera: the host says so and offers the library instead of a silent close. */
  onBurstCameraError?: ComponentProps<typeof BurstCamera>["onCameraError"];

  /* Photo studio (annotator) */
  studio: {
    open: boolean;
    url: string | null;
    key: string | null;
    index: number;
    total: number;
    /** The item (and section) the studio saves onto; null means the active item in the open section. */
    item: PhotoStudioItem | null;
    setOpen: (open: boolean) => void;
  };

  /* Photo operations */
  photoOps: Pick<
    PhotoOps,
    | "viewer" | "setViewer" | "itemGalleryPhotos" | "onViewerAction"
    | "posterTarget" | "setPosterTarget"
    | "photoCropTarget" | "setPhotoCropTarget" | "recropWarn" | "setRecropWarn"
    | "galleryCropSource" | "setGalleryCropSource" | "sessionCoverCrop" | "setSessionCoverCrop"
    | "performPhotoCropSave" | "performPhotoAnnotationSave" | "getItemPhotos"
  >;

  /* Statutory group instances */
  addingToGroup: string | null;
  setAddingToGroup: (groupId: string | null) => void;

  /* Version history, library, pickers */
  versionHistoryOpen: boolean;
  setVersionHistoryOpen: (open: boolean) => void;
  /** #478 — the latest discarded local copy, or null when there is none to show (no findings lost, or already dismissed). */
  discardedNotice: DiscardedCopyNoticeData | null;
  onDismissDiscardedNotice: () => void;
  serverComments: ComponentProps<typeof CommentLibraryDrawer>["serverComments"];
  onInsert: ComponentProps<typeof CommentLibraryDrawer>["onInsert"];
  tagPickerOpen: boolean;
  setTagPickerOpen: (open: boolean) => void;
  presetTags: ComponentProps<typeof TagPickerModal>["presetTags"];
  toggleTag: ComponentProps<typeof TagPickerModal>["onToggle"];

  /* Commercial surfaces */
  showUnitsSurface: boolean;
  unitsManagerOpen: boolean;
  setUnitsManagerOpen: (open: boolean) => void;
  units: UnitScopeRow[];
  unitInspectionMode: ComponentProps<typeof UnitsManager>["mode"];
  costItemsOpen: boolean;
  setCostItemsOpen: (open: boolean) => void;
}
