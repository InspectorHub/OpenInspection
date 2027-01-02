/**
 * The optional host capabilities a field host may provide (see
 * `FieldDataSource.resources`). Split from `data-source.ts` so neither
 * file crosses the size ratchet; `data-source.ts` re-exports the type.
 */
import type { PublishReadiness } from './shared/types';
import type { CommandResult } from './commands';
import type {
  AiAssistInput, AiAssistResult, CommentsLibraryEntry, CommentsLibraryQuery,
  CommentsLibraryRow, CostItemsListing, CostItemWrite,
  EquipmentRecallFeedbackInput, EquipmentRecallInput, EquipmentRecallResult,
  InspectionPrefs, ItemTagMap, MediaPoolListing, NameplateIdentifyInput,
  NameplateIdentifyResult, RepairItemOption,
  TemplateSearchResult, VersionSnapshotContent, VersionSnapshotEntry,
  VideoFinalizeInput, VideoUploadTicket,
} from './data-source-types';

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
   * The equipment recall check against the host's recall data. Never rejects:
   * every failure answers `{ ok: false, error }`. The caller owns the
   * same-frame guard. Absent means the host cannot check recalls (offline
   * native hosts leave it out): the panel then offers age decoding only.
   */
  equipmentCheck?: {
    run(input: EquipmentRecallInput): Promise<EquipmentRecallResult>;
    /**
     * Record a "not a match" report for one notice. Never rejects; false
     * means it could not be recorded. Absent on hosts without the route:
     * the panel then offers no such button.
     */
    reportNotMatch?(input: EquipmentRecallFeedbackInput): Promise<boolean>;
  };
  /**
   * Nameplate reading from photos, on the workspace's own AI key (the
   * host refuses any platform-funded path). Never rejects: failures
   * answer `{ ok: false, error }`. Absent means the host cannot read
   * plates and no Identify entry is offered.
   */
  nameplateIdentify?: { run(input: NameplateIdentifyInput): Promise<NameplateIdentifyResult> };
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

