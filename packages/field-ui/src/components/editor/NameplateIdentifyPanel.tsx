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
  cacheByItem, executePlan, nameplateIdentityKey, provenanceByItem,
  queueByItem, runNameplateRead, useRecallTierProbe,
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
  return <NameplateIdentifyPanelInner key={nameplateIdentityKey(props)} {...props} />;
}

function NameplateIdentifyPanelInner(props: NameplateIdentifyPanelProps) {
  const dataSource = useFieldDataSource();
  const readOnly = useReadOnly();
  const resource = dataSource.resources.nameplateIdentify;
  const [online, setOnline] = useState(() => dataSource.isOnline());
  useEffect(() => dataSource.onOnlineChange(setOnline), [dataSource]);
  const identityKey = nameplateIdentityKey(props);
  const [cache, setCache] = useState<NameplateReadCache | undefined>(() => cacheByItem.get(identityKey));
  // The queue lives in session state keyed by identity: unmounting
  // (navigating to another item) must not lose a queued read.
  const [queue, setQueueState] = useState<NameplateQueueEntry[]>(
    // A previous mount may have died mid-read; its 'reading' entry
    // would otherwise stick forever. Requeue it for this mount.
    () => (queueByItem.get(identityKey) ?? []).map((entry) =>
      entry.status === "reading" ? { ...entry, status: "queued" as const } : entry),
  );
  const setQueue = (update: (prev: NameplateQueueEntry[]) => NameplateQueueEntry[]) => {
    setQueueState((prev) => {
      const next = update(prev);
      queueByItem.set(identityKey, next);
      return next;
    });
  };
  const photosRef = useRef(props.photos);
  photosRef.current = props.photos;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [failureReason, setFailureReason] = useState<string | undefined>();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [disclosure, setDisclosure] = useState<string | undefined>();
  const inFlight = useRef(false);

  const recognized = recognizeEquipmentAttributes(props.attributes, props.values);
  const recallTier = useRecallTierProbe(
    sheetOpen ? cache?.plates : undefined,
    recognized.values.brand ?? "",
  );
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
      cacheByItem.set(identityKey, next);
      setCache(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.photos]);

  async function runRead(
    photoIds: string[], mode: "batch" | "single", base?: NameplateReadCache,
  ): Promise<"ok" | "vision_unsupported" | "failed"> {
    if (!resource || inFlight.current || photoIds.length === 0) return "failed";
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    setFailureReason(undefined);
    try {
      const answer = await runNameplateRead(resource, identityKey, {
        inspectionId: props.inspectionId, itemId: props.itemId, photoIds, mode,
      });
      if (!answer.ok) {
        // vision_unsupported has its own manual-entry sentence below;
        // showing the server sentence too said the same thing twice.
        if (answer.reason !== "vision_unsupported") {
          setError(answer.error || m.editor_nameplate_failed());
        }
        setFailureReason(answer.reason);
        return answer.reason === "vision_unsupported" ? "vision_unsupported" : "failed";
      }
      // A photo deleted while the read was in flight takes its plates
      // with it: prune the base and the fresh plates against the
      // photos that still exist instead of resurrecting them.
      const currentPhotoIds = new Set(photosRef.current.map((photo) => photo.photoId));
      const prunedBase = base
        ? removePhotosFromCache(
          base, base.photoIds.filter((id) => !currentPhotoIds.has(id)),
        )
        : undefined;
      const survivingPhotoIds = photoIds.filter((id) => currentPhotoIds.has(id));
      const plates = mergePlateReadings(answer.plates)
        .map((plate) => ({
          ...plate,
          photoIds: plate.photoIds.filter((id) => currentPhotoIds.has(id)),
        }))
        .filter((plate) => plate.photoIds.length > 0);
      const next = applyIncrementalRead(prunedBase, {
        itemKey: identityKey,
        readAt: answer.readAt,
        photoIds: survivingPhotoIds,
        plates,
      });
      cacheByItem.set(identityKey, next);
      setCache(next);
      setSheetOpen(true);
      return "ok";
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : m.editor_nameplate_failed());
      return "failed";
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
    if (!online || busy || draining.current || readOnly) return;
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
          const outcome = await runRead(
            entry.photoIds, entry.mode ?? "batch",
            entry.replace ? undefined : cacheByItem.get(entry.itemKey),
          );
          setQueue((prev) => outcome === "ok"
            ? markQueueEntry(prev, entry.id, "ready")
            // Vision-unsupported is terminal with its own manual-entry
            // sentence; a generic queue failure would say it twice.
            : outcome === "vision_unsupported"
              ? prev.filter((candidate) => candidate.id !== entry.id)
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

  const enqueueRead = (photoIds: string[], replace = false) => {
    setQueue((prev) => enqueueNameplateRead(prev, {
      id: `np-${identityKey}-${replace ? "again-" : ""}${photoIds.join("-")}`,
      itemKey: identityKey,
      photoIds,
      ...(replace ? { replace: true } : {}),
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
    // Nothing new to read: the cache answers as-is. A cached photo
    // outside this batch's selection is not a deletion — the deletion
    // effect above owns that, against the full photo list.
    if (cache && cache.plates.length > 0 && plan.newPhotoIds.length === 0) {
      setSheetOpen(true);
      return;
    }
    const photoIds = cache && cache.plates.length > 0
      ? plan.newPhotoIds : selection.photoIds;
    if (!online) {
      enqueueRead(photoIds);
      return;
    }
    void runRead(photoIds, "batch", cache);
  };

  const confirm = (plan: NameplateApplyPlan, plate: PlateReading) =>
    executePlan(props, plan).then(({ ok, appliedPlan }) => {
      // Provenance records what actually landed, even when a later
      // part of the plan failed.
      provenanceByItem.set(
        identityKey,
        provenanceFromPlan(appliedPlan, plate, provenanceByItem.get(identityKey)),
      );
      if (!ok) {
        setError(m.editor_nameplate_add_attributes_failed());
        return false;
      }
      setError(undefined);
      setSheetOpen(false);
      return true;
    });

  const queued = queue.find((entry) => entry.itemKey === identityKey && entry.status !== "ready");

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
                const photoIds = readAgainPlan(selection.photoIds).photoIds;
                // The old cache stays until a replacement read lands:
                // a failed or queued re-read must not lose it. Read
                // again queues offline like Identify does; it must not
                // fire a request the connection cannot carry.
                if (!online) {
                  enqueueRead(photoIds, true);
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
          // A replacement read is a new confirmation: answers and
          // checkbox overrides from the previous plates must not
          // carry onto corrected readings.
          key={`${cache.readAt}:${cache.plates.map((plate) => plate.plateId).join(",")}`}
          plates={cache.plates}
          itemLabel={props.itemLabel}
          attributes={props.attributes}
          values={props.values}
          provenance={provenanceByItem.get(identityKey)}
          selectedPlateId={cache.selectedPlateId}
          photoOrder={props.photos.map((photo) => photo.photoId)}
          recallTier={recallTier}
          addAttributesAvailable={Boolean(props.onAddAttributes)}
          inspectionDate={props.inspectionDate}
          templateEligibility={props.templateEligibility}
          onSelectPlate={(plateId) => {
            const next = rememberPlateSelection(cache, plateId);
            cacheByItem.set(identityKey, next);
            setCache(next);
          }}
          onConfirm={confirm}
          onCancel={() => setSheetOpen(false)}
        />
      )}
    </section>
  );
}

