import type { CostItemView, TemplateSummary } from './data-source-types';
import type { GalleryPhoto } from './shared/inspection-media';
import type { ResultsProjection } from './shared/results-doc.types';

/** Data types of the host resources (cost lines, repair items, media pool, settings sheet, version history, video, equipment recall). */

/**
 * The cost lines of one inspection, as the host's cost-items read answers them. `reserveEnabled` is the
 * tenant's reserve-schedule switch (it shows the EUL / effective age / RUL fields); a host that cannot
 * read it answers false, which hides them.
 */
export interface CostItemsListing {
  items: CostItemView[];
  reserveEnabled: boolean;
}

/**
 * One write to the cost lines. `create` answers the stored line's id as `data.id` (the panel swaps its
 * draft id for it); `update` replaces the stored line by id; `delete` removes it by id.
 */
export type CostItemWrite =
  | { intent: 'create'; item: CostItemView }
  | { intent: 'update'; item: CostItemView }
  | { intent: 'delete'; itemId: string };

/** One catalogue entry the repair-item picker offers. */
export interface RepairItemOption {
  id: string;
  name: string;
  category: string | null;
  defaultRepairSummary: string;
  contractorTypeName: string | null;
}

/**
 * The photos of an inspection as the gallery lists them. `answered` is the difference between "this
 * inspection has no photos" (answered, empty) and "no answer came back" (not answered): only the first
 * may be shown as a statement about the inspection.
 */
export interface MediaPoolListing {
  photos: GalleryPhoto[];
  answered: boolean;
}

/** One photo the report-cover picker offers. */
export interface CoverPhotoOption {
  key: string;
  url: string;
  label: string;
}

/** One report appearance profile the settings sheet offers. Presentational: only its id and name. */
export interface ReportProfileOption {
  id: string;
  name: string;
}

/**
 * What the inspection settings sheet reads when it opens. `inspection` is the stored inspection row (null
 * when the host has none to give); the sheet reads `templateId`, `requireDefectFieldsOverride`,
 * `profileOverride`, `coverPhotoId` / `coverPhoto` and `coverCrop` off it.
 */
export interface SettingsSheetData {
  inspection: Record<string, unknown> | null;
  templates: TemplateSummary[];
  photos: CoverPhotoOption[];
  profiles: ReportProfileOption[];
}

/** One stored version of an inspection's report content. */
export interface VersionSnapshotEntry {
  seq: number;
  atMs: number;
  byUserId: string | null;
  /** Why it was captured; absent on legacy rows. */
  reason?: 'periodic' | 'manual' | 'connect';
}

/** One stored version's content: the per-finding projection a compare diffs against the live results. */
export interface VersionSnapshotContent {
  projection: ResultsProjection;
}

/** The provider-specific reference a video upload is addressed by. */
export type VideoUploadRef =
  | { provider: 'stream'; streamUid: string }
  | { provider: 'r2'; mediaId: string; r2Key: string };

/**
 * What `video.createUpload` answers: where to send the bytes and the backend reference the upload will
 * end up under. For r2 the `ref` is a placeholder; the real `mediaId` and `r2Key` come back from the
 * file upload.
 */
export interface VideoUploadTicket {
  uploadURL: string;
  provider: 'stream' | 'r2';
  ref: VideoUploadRef;
}

/** What `video.finalize` takes: the final reference (r2 may carry the poster frame's key). */
export type VideoFinalizeInput =
  | { provider: 'stream'; streamUid: string }
  | { provider: 'r2'; mediaId: string; r2Key: string; posterKey?: string };

/**
 * One equipment recall check: the nameplate fields the inspector recorded.
 * `brand` and `model` are required by the panel before it asks; `serial`,
 * `equipmentType` and `manufactureYear` narrow the match when present.
 */
export interface EquipmentRecallInput {
  brand: string;
  model: string;
  serial?: string;
  equipmentType?: string;
  manufactureYear?: number;
  /** Fuel as recorded ("Natural Gas", "Electric"); excludes other-fuel notices. */
  fuel?: string;
  /**
   * Where this equipment sits, when known. The host records check
   * metadata (tier, data date, input hash — never the conclusion) so
   * publish readiness can prompt for unchecked equipment.
   */
  context?: {
    inspectionId: string;
    /** Report the equipment sits in; separates sibling reports. */
    reportId?: string;
    unitId?: string;
    sectionId: string;
    itemId: string;
    /** Equipment unit group within the item ("Condenser"); absent = unprefixed. */
    group?: string;
  };
}

/** Why a possible notice is undecided, or why a quiet one does not apply. */
export type EquipmentRecallReason =
  | 'serial_out_of_range' | 'made_after_notice' | 'made_before_notice'
  | 'fuel_mismatch' | 'type_mismatch' | 'equipment_type_unknown'
  | 'model_family' | 'brand_same_type'
  | 'serial_unknown' | 'manufacture_year_unknown' | 'scope_undecidable'
  | 'manufacture_out_of_scope';

/** One "not a match" report for a notice shown to the inspector. */
export interface EquipmentRecallFeedbackInput {
  noticeId: string;
  brand: string;
  model: string;
  serial?: string;
}

/** One recall notice (CPSC or Health Canada) the host matched. */
export interface EquipmentRecallNotice {
  id: string;
  /** Public recall number; null when the source notice carries none. */
  number: string | null;
  title: string;
  /** Notice date (YYYY-MM-DD); null when the source carries none. */
  date: string | null;
  hazard?: string;
  remedy?: string;
  /** Canonical notice URL; null when the source carries none. */
  url: string | null;
  /** How the notice matched: the exact model, its model family, or only the brand. */
  match: 'model' | 'model_family' | 'brand';
  /** This notice's own level; quiet notices may ride beside a `none` tier. Absent on older hosts. */
  level?: 'recall' | 'possible' | 'quiet';
  /** Why it is possible, or why it does not apply. Absent on older hosts. */
  reason?: EquipmentRecallReason;
  /** Last manufacture year the notice scope covers, when it states one. */
  scopeEndYear?: number;
  /** Which source published it; absent from older hosts means CPSC. */
  source?: 'cpsc' | 'health_canada';
  /** The recorded serial falls inside this notice's serial scope: a
   *  made-after answer must not dismiss it. */
  serialInScope?: boolean;
}

/**
 * What a recall check answers. The tiers are conclusions the inspector may
 * quote, so they are deliberately narrow: `recall` and `possible` carry the
 * notices behind them, `none` means no matching notice was found in data as
 * of `dataAsOf` (never that the equipment is safe), `quiet` means the host
 * has no conclusion for this equipment, and `unavailable` means the recall
 * data is not ready yet. `stale` marks data too old to support a `none`
 * comment. `error` is the sentence to show.
 */
export type EquipmentRecallResult =
  | {
      ok: true;
      tier: 'recall' | 'possible' | 'none' | 'quiet' | 'unavailable';
      dataAsOf: string | null;
      stale: boolean;
      notices: EquipmentRecallNotice[];
      /** Per-source coverage: a source that never synced held no data
       *  for this check and must not be claimed in provenance. */
      sources?: {
        cpsc: { available: boolean; dataAsOf: string | null };
        healthCanada: { available: boolean; dataAsOf: string | null };
      };
      /** Licence attribution to show with Health Canada notices, when present. */
      attribution?: string | null;
    }
  | { ok: false; error: string };


/**
 * One nameplate read request: the item and the photos the host should
 * send to the workspace's own AI provider. Photo bytes never travel
 * through the field package; the host resolves ids to media it owns.
 */
export interface NameplateIdentifyInput {
  /** Inspection the photos belong to; the host scopes photo resolution to it. */
  inspectionId: string;
  itemId: string;
  photoIds: string[];
  /** 'batch' reads the item's selected photos; 'single' exactly one. */
  mode: 'batch' | 'single';
}

/**
 * What a nameplate read answers. `plates` are transcriptions for the
 * confirmation sheet, never writes. Failures answer a sentence the
 * panel shows inline (no plate readable, model without vision, AI not
 * configured on the workspace's own key).
 */
type NameplateIdentifyFailureReason = 'vision_unsupported' | 'no_plate' | 'failed';
export type NameplateIdentifyResult =
  | { ok: true; plates: import('./shared/nameplate').PlateReading[]; readAt: string }
  | { ok: false; error: string; reason?: NameplateIdentifyFailureReason };
