import type * as Y from 'yjs';
import type { DiscardedCopyNotice } from './collab/results-doc-connection';
import type { DateFormat, TimeFormat } from './shared/display-prefs';
import type { PublishReadiness } from './shared/types';
import type { CommandData, CommandResult, FieldCommand } from './commands';
import type { PendingMediaStore, MediaUploader } from './media-types';
import type { DecodeImage } from './decode-image';
import type {
  AiAssistInput,
  AiAssistResult,
  CommercialPresets,
  CompliancePanelData,
  CostItemsListing,
  CostItemWrite,
  DefectCategory,
  EditorInspection,
  InspectionPrefs,
  InspectionUnit,
  MediaPoolListing,
  OutboundCoolingWindow,
  PcaNarrative,
  RatingLevel,
  ResultMap,
  RevisionStatus,
  StatutoryCoverage,
  StatutoryDetails,
  CommentsLibraryEntry,
  CommentsLibraryQuery,
  CommentsLibraryRow,
  ItemTagMap,
  TagLibraryEntry,
  TemplateSchema,
  TemplateSearchResult,
  TemplateSnapshot,
  UnitProgress,
  RelianceText,
  RepairItemOption,
  VersionSnapshotContent,
  VersionSnapshotEntry,
  VideoFinalizeInput,
  VideoUploadTicket,
} from './data-source-types';

/** Everything the editor reads on open. Mirrors the inspection-edit loader's return value. */
export interface EditorData {
  inspection: EditorInspection;
  /** The schema with report-data sections overlaid. Never PATCH this; use `templateSnapshot`. */
  schema: TemplateSchema;
  results: ResultMap;
  ratingLevels: RatingLevel[];
  tagLibrary: TagLibraryEntry[];
  defectCategories: DefectCategory[];
  units: InspectionUnit[];
  unitProgress: UnitProgress;
  /** 'tagged' is the loader's default; 'per_unit' loads findings per scope. */
  unitInspectionMode: 'tagged' | 'per_unit';
  /**
   * Always an object. The data source supplies the loader's default shape
   * (`{ schemaVersion: 2, sections: [] }`) when the inspection has no snapshot
   * (loader.server.ts, the `templateSnapshot` const).
   */
  templateSnapshot: TemplateSnapshot;
  /**
   * Null for every inspection whose template declares no statutory form, or names
   * no revision (`revisionStatusForInspection` returns null). Computed by the data
   * source; the package never imports revision-status (it pulls in pdf-lib).
   */
  revisionStatus: RevisionStatus | null;
  /** Null when the template declares no statutory form, or the read failed (loader: `statutoryDetails`). */
  statutoryDetails: StatutoryDetails | null;
  /**
   * Null means "could not be answered", NOT "nothing is missing" (loader:
   * `statutoryCoverage`). An empty `missing` array is the other thing.
   */
  statutoryCoverage: StatutoryCoverage | null;
  /**
   * Always an object: the data source supplies the loader's default shape (empty
   * sign-offs and checklist, `psq: null`, `conforms: false`) when the inspection
   * has no compliance rows or the read failed. The route merges
   * `{ ...compliance, relianceText }`, so a null here would reach the panel as undefined.
   */
  compliance: Omit<CompliancePanelData, 'relianceText'>;
  /** Always an object: the seed-resolved narrative (`resolvePcaNarrative`); the data source supplies the seed. */
  pcaNarrative: PcaNarrative;
  /** Always an object: stored text, falling back to the standard boilerplate per field; the data source supplies it. */
  relianceText: RelianceText;
  commercialPresets: CommercialPresets;
  nextPublishIsAmendment: boolean; reopenedForEditing?: boolean; // reopened with "Edit and republish": the only state where the server honours the publish notice choice
  /**
   * #506 — whether this workspace may PRODUCE a courtesy translation (#23).
   * Gates the editor publish dialog's opt-in, the same power the hub modal
   * has. It never gates a reader: a translation already delivered stays
   * visible when this is switched off. Optional so hosts that predate it
   * (the App) keep compiling: absent reads as off.
   */
  courtesyTranslationEnabled?: boolean;
  /** #506 — the locale a translation would be produced in, e.g. `es-419`. */
  courtesyTranslationLocale?: string;
  /**
   * #506 — the primary client's preferred language, for the publish dialog's
   * translation nudge. Null when unknown; absent reads as unknown.
   */
  clientLocale?: string | null;
  /** Null unless the session context reports a cooling window. */
  outboundCoolingWindow: OutboundCoolingWindow | null;
  /** Null on legacy inspections created before every inspection got a results row. */
  resultId: string | null;
  /** Named report open in the editor (absent = primary); structural edits and the findings document carry it. */
  reportId?: string;
  /** The layout band this device showed last time, if the host remembers it: the first frame renders in it, then the viewport decides. Absent means 'desktop'. */
  initialLayout?: 'phone' | 'tablet' | 'desktop';
}

export interface SessionInfo {
  tenantSlug: string | null;
  /** The company's video backend; the session-context contract always answers one of the two. */
  videoProvider: 'r2' | 'stream';
  streamCustomerSubdomain: string | null;
  collabEditing: boolean;
  /** Who the viewer is for presence. Null when the host cannot tell: no presence is announced. Never a placeholder shared by several people. */
  userId: string | null;
  role: string;
  /**
   * The VIEWER's display language: user override, else the tenant default, else
   * 'en-US' (`useDisplayLocale`). Language follows the viewer on every surface.
   */
  locale: string;
  /**
   * The VIEWER's display time zone (IANA id): user override, else the tenant's.
   * Null when the host has none to give; the package then falls back to 'UTC',
   * which is where `useDisplayTimeZone` ends (the tenant column is NOT NULL
   * DEFAULT 'UTC', so the web host never answers null).
   */
  timeZone: string | null;
  /**
   * The VIEWER's date order, resolved per field (user, else tenant, else 'us'),
   * for workspace chrome (`useChromeDateTimeFormat`). Never use it for a date a
   * second party also reads.
   */
  dateFormat: DateFormat;
  /** The VIEWER's clock, resolved like `dateFormat`. */
  timeFormat: TimeFormat;
  /**
   * The TENANT's date order, ignoring any personal override: the shape for
   * inspection, report and appointment dates (`useInspectionDateTimeFormat` /
   * `useTenantFormatPrefs`). Resolved with the same fallback as `dateFormat`.
   */
  tenantDateFormat: DateFormat;
  /** The TENANT's clock; see `tenantDateFormat`. */
  tenantTimeFormat: TimeFormat;
}

/** What `notify` can say: a neutral note, a success, a degraded outcome that is not a failure, or a failure. */
export type NotifyVariant = 'info' | 'success' | 'warning' | 'error';

/**
 * Per-call options of `notify`. `durationMs` replaces the host's default display time for the variant.
 * `action` adds one button to the message (the editor's "Undo"): `run` is called when it is pressed.
 */
export interface NotifyOptions {
  durationMs?: number;
  action?: { label: string; run: () => void };
}

/**
 * Per-call options of `execute`. The key is the write's idempotency key; how it reaches the server is the host's
 * business. The web host sends it as the `idempotencyKey` form field and its route action lifts it to an
 * `Idempotency-Key` header on the one write of each command that would duplicate a record if repeated (unit create,
 * statutory instance, cover upload); other commands are idempotent and ignore it. `useFieldCommand` holds the key
 * across a retry of a failed attempt and rotates it after an `ok` answer; without one `execute` is not idempotent.
 */
export interface ExecuteOptions {
  idempotencyKey?: string;
  reportId?: string | null; // captured destination: a string names it, null is the primary report explicitly, absent leaves it to the host
}

export type {
  AutofillReason,
  BulkCreateUnitsBody,
  CommandData,
  CommandDataMap,
  CommandKey,
  CommandResult,
  ComplianceCommand,
  FieldCommand,
  SaveStructureTemplateCommand,
  UnitCommand,
} from './commands';
export type {
  MediaFileResult,
  MediaUploader,
  PendingMediaRecord,
  PendingMediaStore,
  PhotoAnnotateMeta,
  PhotoCropMeta,
  PhotoSource,
  PhotoUploadMeta,
} from './media-types';

export interface ResultsDocHandle {
  doc: Y.Doc;
  persistenceSynced: Promise<void>;
  synced: () => boolean;
  held?: () => boolean; // true while a stale offline copy could not be backed up: not syncing, retrying (lineage guard)
  locked?: () => boolean; // true once the server closed the socket because the report is published (no reconnect follows)
  /** #478 — the last local copy the connection discarded, if any (see `DiscardedCopyNotice`); the editor shows a recovery notice from it. */
  discarded?: () => DiscardedCopyNotice | undefined;
  destroy(): void;
}

export interface CollabConnector {
  /** Open one report's results document (the primary report's when no reportId is named): local persistence first, then the network. */
  connect(inspectionId: string, opts: { reportId?: string; onChange?: () => void; onSynced?: () => void; onDiscarded?: (notice: DiscardedCopyNotice) => void }): ResultsDocHandle;
  purge(inspectionId: string): Promise<void>;
  /**
   * #478 — read the one backup slot the lineage guard kept for the last
   * discarded copy (`update` is the full Yjs state, `atMs` when it was saved),
   * or null when the slot is empty. Absent on a host whose lineage store has
   * no readable slot: the editor then offers no review/restore path.
   */
  readDiscardedBackup?: (inspectionId: string, reportId?: string) => Promise<{ update: Uint8Array; atMs: number } | null>;
  /**
   * #478 — delete the one backup slot for the last discarded copy (see
   * `readDiscardedBackup`). The editor's discarded-copy notice calls it once
   * the person has decided — after a whole-backup restore, or after keeping
   * the current version — so a host that shows its own notice for the same
   * loss can clear it too, and one resolution clears both notices. Absent on
   * a host with no clearable slot: the notice then only dismisses itself.
   * Best-effort: a rejection never fails the restore or the dismiss.
   */
  clearDiscardedBackup?: (inspectionId: string, reportId?: string) => Promise<void> | void;
}

export type { FieldUrls, PhotoSize } from './field-urls';
import type { FieldUrls } from './field-urls';
/**
 * Optional host capabilities. An absent member hides its entry point.
 * The `unknown` payloads are tightened by plan B Task 8, which gives each
 * capability the concrete shape its panel reads.
 */
export interface FieldResources {
  /**
   * The tenant's editor preferences (auto-advance, pinned tags, required defect
   * fields, ...). Owner: `useInspectionPrefs`, which reads and saves through this
   * (the web host serves it from `/resources/inspection-prefs`). Absent means the host
   * has no preference store, and the editor uses its built-in defaults.
   * `patch` takes a partial delta; a not-ok result means the host did not save it, and
   * an ok result carries the host's validated, merged preferences as `data`, which the
   * editor adopts in place of its optimistic copy.
   */
  prefs?: {
    load(): Promise<InspectionPrefs>;
    patch(delta: Partial<InspectionPrefs>): Promise<CommandResult<InspectionPrefs>>;
  };
  /**
   * The tenant's canned-comment library. Owner: `useCannedComments` (the web host serves it from
   * `/resources/comments-library`). `list` never rejects: a failed read answers `[]`. `save` creates
   * an entry, `edit` replaces one, `touch` records one use; a not-ok answer means the host did not
   * store it. There is no remove: the library page deletes through its own route.
   */
  commentsLibrary?: {
    list(query?: CommentsLibraryQuery): Promise<CommentsLibraryRow[]>;
    touch(id: string): Promise<CommandResult>;
    save(entry: CommentsLibraryEntry): Promise<CommandResult>;
    edit(id: string, entry: CommentsLibraryEntry): Promise<CommandResult>;
  };
  /**
   * The cost lines. `list` never rejects: a failed read answers no lines and no reserve fields. `save`
   * never rejects either: a refused or unreachable write answers `{ ok: false }`, and a `create` that
   * landed answers the stored line's id as `data.id`. The caller owns the same-frame guard: a `create`
   * is not idempotent.
   */
  costItems?: {
    list(inspectionId: string): Promise<CostItemsListing>;
    save(inspectionId: string, write: CostItemWrite): Promise<CommandResult<{ id?: string }>>;
  };
  /**
   * The tags on each checklist item of one inspection (the web host serves it from
   * `/resources/inspection-item-tags`). `list` never rejects: `null` means the host could not read it, and the
   * editor then shows what it already has. `add` and `remove` never reject either: a not-ok answer means the host
   * did not store the change, and the editor takes it back. Both are idempotent (adding a tag that is attached, or
   * removing one that is not, changes nothing), and the tag must be one of the company's own (`EditorData.tagLibrary`).
   * Absent means the host cannot keep item tags: the editor holds them in memory for the session only, as it did
   * before this member existed.
   */
  itemTags?: {
    list(inspectionId: string): Promise<ItemTagMap | null>;
    add(inspectionId: string, itemId: string, tagId: string): Promise<CommandResult>;
    remove(inspectionId: string, itemId: string, tagId: string): Promise<CommandResult>;
  };
  /** The tenant's repair-item catalogue (it is not per inspection). `list` never rejects: a failed read answers none. */
  repairItems?: { list(): Promise<RepairItemOption[]> };
  /** The inspection's photos for the gallery. `list` never rejects: a failed read answers `answered: false`. */
  mediaPool?: { list(inspectionId: string): Promise<MediaPoolListing> };
  /**
   * AI writing assistance for an inspection note (the web host serves it from `/resources/ai-assist`).
   * Never rejects: every failure answers `{ ok: false, error }`. The caller owns the same-frame guard:
   * an `assist` spends a metered AI call.
   */
  aiAssist?: { run(input: AiAssistInput): Promise<AiAssistResult> };
  /**
   * The pre-publish check. `check` never rejects: `null` means the host could not answer (a failed or
   * unreadable read), and the caller then goes on to the publish dialog rather than blocking on a flaky
   * pre-flight. A non-null answer is the host's verdict, ready or not. Absent means the host has no
   * pre-flight and the publish dialog opens directly.
   */
  publishReadiness?: { check(inspectionId: string, reportId?: string): Promise<PublishReadiness | null> };
  /** The template picker's search. Typed from the existing route loader (see `TemplateSearchResult`). */
  templateSearch?: { search(input: { q: string; page: number }): Promise<TemplateSearchResult> };
  /**
   * Stored versions of the report content. None of them rejects. A not-ok `list` or `get` means the host
   * could not read it (the panel shows its retry); a not-ok `restore` carries the sentence to show. The
   * caller owns the same-frame guard: `capture` and `restore` each store a version row.
   */
  versionHistory?: {
    list(inspectionId: string, reportId?: string): Promise<CommandResult<VersionSnapshotEntry[]>>;
    get(inspectionId: string, seq: number, reportId?: string): Promise<CommandResult<VersionSnapshotContent>>;
    restore(inspectionId: string, seq: number, reportId?: string): Promise<CommandResult>;
    /** The "Save version now" POST. */
    capture(inspectionId: string, reportId?: string): Promise<CommandResult>;
  };
  /**
   * The video upload flow, in the order the capture sheet calls it: `createUpload`, `uploadFile`, (r2)
   * `uploadPoster`, `finalize`. None of them rejects: a failure answers `{ ok: false, error }` where `error` is
   * the reason to show, or absent when the host has none (the sheet then shows its own sentence). A host
   * without the video flow leaves the member out, and the capture entry point is not offered.
   */
  video?: {
    /**
     * Optional, per backend: the most bytes one clip may be on this host. Absent (or absent for a backend), the editor applies the
     * large default (200 MB). A host whose upload takes the clip in one buffered request sets a lower one for that backend; a
     * host that uploads in parts (the native client) sets none.
     */
    maxUploadBytes?: { r2?: number; stream?: number };
    createUpload(inspectionId: string, input: { itemId?: string }): Promise<CommandResult<VideoUploadTicket>>;
    /**
     * Send the clip to the ticket's `uploadURL`, reporting `0..100` progress. For r2 the answer carries the real
     * `{ mediaId, r2Key }` the finalize needs; for stream it carries no data.
     */
    uploadFile(
      ticket: VideoUploadTicket,
      file: Blob,
      onProgress: (pct: number) => void,
    ): Promise<CommandResult<{ mediaId: string; r2Key: string } | undefined>>;
    /** r2 only: store the clip's first frame as its poster. A failure is not fatal to the upload. */
    uploadPoster(inspectionId: string, ticket: VideoUploadTicket, blob: Blob): Promise<CommandResult<{ posterKey: string }>>;
    /** Pick the poster frame of a Stream video; `posterPct` is 0..1. */
    setPoster(inspectionId: string, input: { streamUid: string; posterPct: number }): Promise<CommandResult>;
    /** Turn the uploaded clip into a media-pool row; `data.poolId` is that row's id. */
    finalize(inspectionId: string, input: VideoFinalizeInput): Promise<CommandResult<{ poolId: string }>>;
    remove(inspectionId: string, ref: string): Promise<CommandResult>;
  };
}

export type { FieldHostSlots } from './host-slots';

export interface FieldDataSource {
  load(inspectionId: string, scope?: string): Promise<EditorData>;
  session(): SessionInfo;
  /** The answer's `data` is typed from the command (see `CommandDataMap`). */
  execute<C extends FieldCommand>(inspectionId: string, cmd: C, opts?: ExecuteOptions): Promise<CommandResult<CommandData<C>>>;
  /** Show a transient message (replaces the host's toast inside the package). */
  notify(message: string, variant?: NotifyVariant, opts?: NotifyOptions): void;
  reload(): void;
  /**
   * Start the editor over from a clean mount. `reload()` only re-reads the loader data, but the editor freezes
   * its template schema (and seeds the collab document from it) when it mounts, so a template change needs a
   * fresh mount. The web host reloads the page. A host that cannot do this leaves the member out: the editor
   * then tells the person to reopen the inspection instead of silently showing the old template.
   */
  restartSession?(): void;
  /** Open an address outside the editor (the report preview), in a new tab without an opener on the web. A host that
   * cannot leaves the member out: the editor then tells the person the preview is unavailable. */
  openUrl?(url: string): void;
  exit(): void;
  /**
   * Optional sign-in expiry signal. A host that can tell the sign-in has expired while the editor
   * is open reports it here; the editor then blocks the whole screen with a sign-in action instead
   * of letting the inspector keep editing into a session that cannot save. `signIn` takes the
   * person to sign in and back to this editor. Absent: no blocking screen, as before.
   */
  auth?: {
    onSessionExpired(cb: () => void): () => void;
    signIn(): void;
  };
  isOnline(): boolean;
  onOnlineChange(cb: (online: boolean) => void): () => void;
  collab: CollabConnector;
  media: {
    store: PendingMediaStore;
    /**
     * `doc` is the live results document, or null when the host has none yet. A crop or
     * annotation addresses its photo by index, so the uploader resolves the CURRENT index from
     * `doc` at upload time and answers `{ ok: false }` when `doc` is null or the photo is gone.
     */
    uploader(inspectionId: string, doc: Y.Doc | null): MediaUploader;
    /**
     * Optional. Turns a file the browser cannot decode (HEIC/HEIF) into a JPEG the browser can. Return null when this
     * host cannot decode that file (the caller keeps its own behaviour); reject with `DecodeImageError` for a file
     * that is recognised but cannot be decoded. Absent: photos behave exactly as before.
     */
    decodeImage?: DecodeImage;
    /**
     * Optional. Copy photos already stored under this inspection onto fresh keys, so one shot can
     * be referenced from another item or defect row as an independent file. Answers one slot per
     * requested entry, in order: the new keys, or null when that entry could not be copied.
     * Absent: the editor does not offer reuse.
     */
    copyPhotos?(
      inspectionId: string,
      entries: Array<{ key: string; croppedKey?: string; annotatedKey?: string; mediaId?: string }>,
    ): Promise<Array<{ key: string; croppedKey?: string; annotatedKey?: string; mediaId?: string } | null>>;
  };
  urls: FieldUrls;
  resources: FieldResources;
  /** Where the editor runs. It picks the phone and tablet app bar; a native host sets `viewport-fit=cover`, since the native
   * bars and the bottom tabs reserve `env(safe-area-inset-*)`. The web adapter reports 'web': the bar stays as it was. */
  platform: 'web' | 'ios' | 'android';
}
