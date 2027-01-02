import { useEffect, useRef, useState } from "react";
import { Button } from "@core/shared-ui";
import { useFieldDataSource } from "../../context";
import { useReadOnly } from "../../read-only";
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
  type NameplateQueueEntry,
  type NameplateReadCache,
  type PlateReading,
} from "../../shared/nameplate";
import { recognizeEquipmentAttributes } from "../../shared/equipment-attributes";
import { NameplateConfirmSheet } from "./NameplateConfirmSheet";
import { provenanceFromPlan, type NameplateApplyPlan } from "./nameplate-sheet-logic";
import {
  cacheByItem, executePlan, provenanceByItem, useRecallTierProbe,
  type NameplateIdentifyPanelProps,
} from "./nameplate-panel-shared";

export { clearNameplateSessionCache } from "./nameplate-panel-shared";
export type { NameplateIdentifyPanelProps } from "./nameplate-panel-shared";
export { NameplateSinglePhotoButton } from "./NameplateSinglePhotoButton";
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

export function NameplateIdentifyPanel(props: NameplateIdentifyPanelProps) {
  // Item-scoped state (cache, queue, sheet) resets with the item: the
  // session cache is keyed by item, and a panel reused for another item
  // must not show the previous item's plates against it.
  return <NameplateIdentifyPanelInner key={props.itemId} {...props} />;
}

function NameplateIdentifyPanelInner(props: NameplateIdentifyPanelProps) {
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

  const recallTier = useRecallTierProbe(
    sheetOpen ? cache?.plates : undefined,
    String(props.values[props.attributes.find((a) => a.id === "brand")?.id ?? ""] ?? ""),
  );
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

  async function runRead(
    photoIds: string[], mode: "batch" | "single", base?: NameplateReadCache,
  ): Promise<boolean> {
    if (!resource || inFlight.current || photoIds.length === 0) return false;
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    setFailureReason(undefined);
    try {
      const answer = await resource.run({ inspectionId: props.inspectionId, itemId: props.itemId, photoIds, mode });
      if (!answer.ok) {
        // vision_unsupported has its own manual-entry sentence below;
        // showing the server sentence too said the same thing twice.
        if (answer.reason !== "vision_unsupported") {
          setError(answer.error || m.editor_nameplate_failed());
        }
        setFailureReason(answer.reason);
        return false;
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
      return true;
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : m.editor_nameplate_failed());
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  // Connectivity returning starts queued reads; the sheet opens only
  // when the inspector is looking at this item, which they are if this
  // panel is mounted — a queued read for another item stays "ready".
  const draining = useRef(false);
  useEffect(() => {
    if (!online || busy || draining.current) return;
    const toStart = queueEntriesToStart(queue);
    if (toStart.length === 0) return;
    draining.current = true;
    void (async () => {
      try {
        // Sequential: one read at a time, each marked by its own
        // outcome. A read that could not start (another in flight)
        // stays queued and this effect re-runs when busy clears.
        for (const entry of toStart) {
          setQueue((prev) => markQueueEntry(prev, entry.id, "reading"));
          const landed = await runRead(
            entry.photoIds, entry.mode ?? "batch",
            cacheByItem.get(entry.itemKey),
          );
          setQueue((prev) => landed
            ? markQueueEntry(prev, entry.id, "ready")
            : markQueueEntry(prev, entry.id, "failed",
              m.editor_nameplate_failed()));
        }
      } finally {
        draining.current = false;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online, busy, queue]);

  if (!availability.batch.visible || readOnly) return null;

  const enqueueRead = (photoIds: string[]) => {
    setQueue((prev) => enqueueNameplateRead(prev, {
      id: `np-${props.itemId}-${photoIds.join("-")}`,
      itemKey: props.itemId,
      photoIds,
      queuedAt: new Date().toISOString(),
    }));
  };

  const identify = () => {
    const selection = selectNameplatePhotos(props.photos, {
      prescreenAvailable: Boolean(props.prescreenAvailable),
    });
    if (selection.photoIds.length === 0) {
      // Every photo was screened out as text-free: say so and point at
      // manual entry instead of a tap that silently does nothing.
      setDisclosure(undefined);
      setError(m.editor_nameplate_no_text_manual());
      return;
    }
    setError(undefined);
    setDisclosure(
      selection.skippedNoText.length > 0
        ? (selection.skippedNoText.length === 1
          ? m.editor_nameplate_skipped_no_text_one({ count: 1 })
          : m.editor_nameplate_skipped_no_text_other({ count: selection.skippedNoText.length }))
        : selection.disclosure,
    );
    const plan = planIncrementalRead(cache, selection.photoIds);
    if (plan.upToDate && cache) {
      setSheetOpen(true);
      return;
    }
    const photoIds = cache ? plan.newPhotoIds : selection.photoIds;
    if (!online) {
      enqueueRead(photoIds);
      return;
    }
    void runRead(photoIds, "batch", cache);
  };

  const confirm = (plan: NameplateApplyPlan, plate: PlateReading) =>
    executePlan(props, plan).then((landed) => {
      if (!landed) {
        setError(m.editor_nameplate_add_attributes_failed());
        return false;
      }
      setError(undefined);
      provenanceByItem.set(
        props.itemId,
        provenanceFromPlan(plan, plate, provenanceByItem.get(props.itemId)),
      );
      setSheetOpen(false);
      return true;
    });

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
                const selection = selectNameplatePhotos(props.photos, {
                  prescreenAvailable: Boolean(props.prescreenAvailable),
                });
                if (selection.photoIds.length === 0) {
                  setError(m.editor_nameplate_no_text_manual());
                  return;
                }
                cacheByItem.delete(props.itemId);
                setCache(undefined);
                const photoIds = readAgainPlan(selection.photoIds).photoIds;
                // Read again queues offline like Identify does; it must
                // not fire a request the connection cannot carry.
                if (!online) {
                  enqueueRead(photoIds);
                  return;
                }
                void runRead(photoIds, "batch", undefined);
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
          photoOrder={props.photos.map((photo) => photo.photoId)}
          recallTier={recallTier}
          addAttributesAvailable={Boolean(props.onAddAttributes)}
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

