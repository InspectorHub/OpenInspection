import { useEffect, useRef, useState } from "react";
import { Button } from "@core/shared-ui";
import { useFieldDataSource } from "../../context";
import { useReadOnly } from "../../read-only";
import type { ItemAttribute } from "../../shared/types";
import {
  applyIncrementalRead,
  cacheProvenance,
  enqueueNameplateRead,
  markQueueEntry,
  mergePlateReadings,
  nameplateEntryAvailability,
  planIncrementalRead,
  queueEntriesToStart,
  queueNotice,
  readAgainPlan,
  rememberPlateSelection,
  removePhotosFromCache,
  selectNameplatePhotos,
  type NameplatePhotoCandidate,
  type NameplateQueueEntry,
  type NameplateReadCache,
  type PlateReading,
} from "../../shared/nameplate";
import { recognizeEquipmentAttributes } from "../../shared/equipment-attributes";
import { NameplateConfirmSheet } from "./NameplateConfirmSheet";
import {
  provenanceFromPlan,
  type AttributeProvenance,
  type NameplateApplyPlan,
} from "./nameplate-sheet-logic";
import { m } from "../../i18n";

/**
 * "Identify from photo" entry and its read lifecycle.
 *
 * The read itself is a host resource (`resources.nameplateIdentify`,
 * the `equipmentCheck` precedent): absent resource, no entry. Reads are
 * cached per item for the session with their provenance; new photos
 * read incrementally, deleted photos take their plates with them, and
 * Read again re-reads everything. Offline, a read queues visibly on
 * the item and runs when connectivity returns — the finished sheet
 * waits for the inspector instead of popping over their work.
 *
 * Confirming writes through the same `onItemAttribute` path the
 * attribute grid uses. New attributes and template additions are
 * handed to the host callbacks when it provides them; without them
 * those rows simply have nowhere to land and are not offered a write.
 */

export interface NameplateIdentifyPanelProps {
  inspectionId: string;
  itemId: string;
  itemLabel: string;
  attributes: ItemAttribute[];
  values: Record<string, unknown>;
  photos: NameplatePhotoCandidate[];
  /** Host has on-device text detection (native); web passes false. */
  prescreenAvailable?: boolean;
  inspectionDate?: string;
  templateEligibility?: {
    role?: string;
    online: boolean;
    editable: boolean;
    isReinspection: boolean;
    itemFromTemplate: boolean;
  };
  onItemAttribute?: (itemId: string, attributeId: string, value: string) => void;
  onAddAttributes?: (itemId: string, attributes: Array<{ name: string; value: string }>, addToTemplate: boolean) => void;
}

// Session-scoped, like the equipment check cache: conclusions are not
// persisted, and the transcription cache lives only as long as the
// editing session until a host persists it with the item.
const cacheByItem = new Map<string, NameplateReadCache>();
const provenanceByItem = new Map<string, Record<string, AttributeProvenance>>();

/** Test seam. */
export function clearNameplateSessionCache(): void {
  cacheByItem.clear();
  provenanceByItem.clear();
}

export function NameplateIdentifyPanel(props: NameplateIdentifyPanelProps) {
  const dataSource = useFieldDataSource();
  const readOnly = useReadOnly();
  const resource = dataSource.resources.nameplateIdentify;
  const [online, setOnline] = useState(() => dataSource.isOnline());
  useEffect(() => dataSource.onOnlineChange(setOnline), [dataSource]);
  const [cache, setCache] = useState<NameplateReadCache | undefined>(() => cacheByItem.get(props.itemId));
  const [queue, setQueue] = useState<NameplateQueueEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [failureReason, setFailureReason] = useState<string | undefined>();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [disclosure, setDisclosure] = useState<string | undefined>();
  const inFlight = useRef(false);

  const recognized = recognizeEquipmentAttributes(props.attributes, props.values);
  const hasFillable = Boolean(
    recognized.fields.brand || recognized.fields.model || recognized.fields.serial,
  );
  const availability = nameplateEntryAvailability({
    hasFillableAttributes: hasFillable,
    photoCount: props.photos.length,
    resourceAvailable: Boolean(resource),
  });

  // Deleted photos take their plates with them, cache-side.
  useEffect(() => {
    if (!cache) return;
    const plan = planIncrementalRead(cache, props.photos.map((p) => p.photoId));
    if (plan.removedPhotoIds.length > 0) {
      const next = removePhotosFromCache(cache, plan.removedPhotoIds);
      cacheByItem.set(props.itemId, next);
      setCache(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.photos]);

  async function runRead(photoIds: string[], mode: "batch" | "single", base?: NameplateReadCache) {
    if (!resource || inFlight.current || photoIds.length === 0) return;
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    setFailureReason(undefined);
    try {
      const answer = await resource.run({ inspectionId: props.inspectionId, itemId: props.itemId, photoIds, mode });
      if (!answer.ok) {
        setError(answer.error || m.editor_nameplate_failed());
        setFailureReason(answer.reason);
        return;
      }
      const next = applyIncrementalRead(base, {
        itemKey: props.itemId,
        readAt: answer.readAt,
        photoIds,
        plates: mergePlateReadings(answer.plates),
      });
      cacheByItem.set(props.itemId, next);
      setCache(next);
      setSheetOpen(true);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : m.editor_nameplate_failed());
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  // Connectivity returning starts queued reads; the sheet opens only
  // when the inspector is looking at this item, which they are if this
  // panel is mounted — a queued read for another item stays "ready".
  useEffect(() => {
    if (!online) return;
    const toStart = queueEntriesToStart(queue);
    for (const entry of toStart) {
      setQueue((prev) => markQueueEntry(prev, entry.id, "reading"));
      void runRead(entry.photoIds, "batch", cache).then(() => {
        setQueue((prev) => markQueueEntry(prev, entry.id, "ready"));
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);

  if (!availability.batch.visible || readOnly) return null;

  const identify = () => {
    const selection = selectNameplatePhotos(props.photos, {
      prescreenAvailable: Boolean(props.prescreenAvailable),
    });
    setDisclosure(selection.disclosure);
    const plan = planIncrementalRead(cache, selection.photoIds);
    if (plan.upToDate && cache) {
      setSheetOpen(true);
      return;
    }
    const photoIds = cache ? plan.newPhotoIds : selection.photoIds;
    if (!online) {
      setQueue((prev) => enqueueNameplateRead(prev, {
        id: `np-${props.itemId}-${photoIds.join("-")}`,
        itemKey: props.itemId,
        photoIds,
        queuedAt: new Date().toISOString(),
      }));
      return;
    }
    void runRead(photoIds, "batch", cache);
  };

  const confirm = (plan: NameplateApplyPlan, plate: PlateReading) => {
    for (const write of plan.attributeWrites) {
      props.onItemAttribute?.(props.itemId, write.attributeId, write.value);
    }
    if (plan.newAttributes.length > 0) {
      props.onAddAttributes?.(props.itemId, plan.newAttributes, plan.addToTemplate);
    }
    provenanceByItem.set(
      props.itemId,
      provenanceFromPlan(plan, plate, provenanceByItem.get(props.itemId)),
    );
    setSheetOpen(false);
  };

  const queued = queue.find((entry) => entry.itemKey === props.itemId && entry.status !== "ready");

  return (
    <section data-testid="nameplate-identify-panel" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" pending={busy} className="min-h-11" onClick={identify}>
          {busy ? m.editor_nameplate_reading() : m.editor_nameplate_identify()}
        </Button>
        {cache && cache.plates.length > 0 && (
          <>
            <span className="text-[12px] text-ih-fg-3">{cacheProvenance(cache)}</span>
            <Button
              variant="link"
              size="sm"
              className="h-auto min-h-11 px-0 py-0 text-[12px]"
              onClick={() => {
                cacheByItem.delete(props.itemId);
                setCache(undefined);
                const selection = selectNameplatePhotos(props.photos, {
                  prescreenAvailable: Boolean(props.prescreenAvailable),
                });
                void runRead(readAgainPlan(selection.photoIds).photoIds, "batch", undefined);
              }}
            >
              {m.editor_nameplate_read_again()}
            </Button>
          </>
        )}
      </div>
      {disclosure && <p className="text-[12px] text-ih-fg-3">{disclosure}</p>}
      {queued && <p className="text-[12px] text-ih-fg-3">{queueNotice(queued)}</p>}
      {error && <p className="text-[12px] font-bold text-ih-bad-fg">{error}</p>}
      {failureReason === "vision_unsupported" && (
        <p data-testid="nameplate-manual-fallback" className="text-[12px] text-ih-fg-2">
          {m.editor_nameplate_vision_unsupported_manual()}
        </p>
      )}
      {sheetOpen && cache && cache.plates.length > 0 && (
        <NameplateConfirmSheet
          plates={cache.plates}
          itemLabel={props.itemLabel}
          attributes={props.attributes}
          values={props.values}
          provenance={provenanceByItem.get(props.itemId)}
          selectedPlateId={cache.selectedPlateId}
          inspectionDate={props.inspectionDate}
          templateEligibility={props.templateEligibility}
          onSelectPlate={(plateId) => {
            const next = rememberPlateSelection(cache, plateId);
            cacheByItem.set(props.itemId, next);
            setCache(next);
          }}
          onConfirm={confirm}
          onCancel={() => setSheetOpen(false)}
        />
      )}
    </section>
  );
}

/**
 * Single-photo entry for the photo viewer/markup surface: reads exactly
 * this photo, and works on items with no fillable attributes (Copy all
 * and add-as-attribute are its landing spots).
 */
export function NameplateSinglePhotoButton(props: NameplateIdentifyPanelProps & { photoId: string }) {
  const dataSource = useFieldDataSource();
  const resource = dataSource.resources.nameplateIdentify;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [failureReason, setFailureReason] = useState<string | undefined>();
  const [plates, setPlates] = useState<PlateReading[] | undefined>();
  if (!resource) return null;

  const confirm = (plan: NameplateApplyPlan, plate: PlateReading) => {
    for (const write of plan.attributeWrites) {
      props.onItemAttribute?.(props.itemId, write.attributeId, write.value);
    }
    if (plan.newAttributes.length > 0) {
      props.onAddAttributes?.(props.itemId, plan.newAttributes, plan.addToTemplate);
    }
    provenanceByItem.set(
      props.itemId,
      provenanceFromPlan(plan, plate, provenanceByItem.get(props.itemId)),
    );
    setPlates(undefined);
  };

  return (
    <section data-testid="nameplate-single-photo" className="space-y-2">
      <Button
        variant="secondary"
        size="sm"
        pending={busy}
        className="min-h-11"
        onClick={() => {
          setBusy(true);
          setError(undefined);
          setFailureReason(undefined);
          void resource.run({ inspectionId: props.inspectionId, itemId: props.itemId, photoIds: [props.photoId], mode: "single" })
            .then((answer) => {
              if (answer.ok) setPlates(mergePlateReadings(answer.plates));
              else { setError(answer.error || m.editor_nameplate_failed()); setFailureReason(answer.reason); }
            })
            .catch((err: unknown) => {
              setError(err instanceof Error && err.message ? err.message : m.editor_nameplate_failed());
            })
            .finally(() => setBusy(false));
        }}
      >
        {busy ? m.editor_nameplate_reading() : m.editor_nameplate_identify_one()}
      </Button>
      {error && <p className="text-[12px] font-bold text-ih-bad-fg">{error}</p>}
      {failureReason === "vision_unsupported" && (
        <p data-testid="nameplate-manual-fallback" className="text-[12px] text-ih-fg-2">
          {m.editor_nameplate_vision_unsupported_manual()}
        </p>
      )}
      {plates && plates.length > 0 && (
        <NameplateConfirmSheet
          plates={plates}
          itemLabel={props.itemLabel}
          attributes={props.attributes}
          values={props.values}
          provenance={provenanceByItem.get(props.itemId)}
          inspectionDate={props.inspectionDate}
          templateEligibility={props.templateEligibility}
          onConfirm={confirm}
          onCancel={() => setPlates(undefined)}
        />
      )}
    </section>
  );
}
