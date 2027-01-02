/**
 * Single-photo nameplate entry. Split from `NameplateIdentifyPanel.tsx`
 * (the batch entry) for the size ratchet; that module re-exports this
 * so hosts keep one import site.
 */
import { useEffect, useRef, useState } from "react";
import { Button } from "@core/shared-ui";
import { useFieldDataSource } from "../../context";
import { useReadOnly } from "../../read-only";
import { recognizeEquipmentAttributes } from "../../shared/equipment-attributes";
import {
  enqueueNameplateRead, markQueueEntry, mergePlateReadings,
  nameplateEntryAvailability, queueEntriesToStart, queueNotice,
  type NameplateQueueEntry, type PlateReading,
} from "../../shared/nameplate";
import { NameplateConfirmSheet } from "./NameplateConfirmSheet";
import { provenanceFromPlan, type NameplateApplyPlan } from "./nameplate-sheet-logic";
import {
  executePlan, nameplateIdentityKey, provenanceByItem, queueByItem,
  runNameplateRead, useRecallTierProbe,
  type NameplateIdentifyPanelProps,
} from "./nameplate-panel-shared";
import { m } from "../../i18n";

/**
 * Single-photo entry for the photo viewer/markup surface: reads exactly
 * this photo, and works on items with no fillable attributes (Copy all
 * and add-as-attribute are its landing spots).
 */
export function NameplateSinglePhotoButton(props: NameplateIdentifyPanelProps & { photoId: string }) {
  // Plates read from one photo must not present against another item or
  // photo when the host reuses this component.
  return (
    <NameplateSinglePhotoButtonInner
      key={`${nameplateIdentityKey(props)}:${props.photoId}`}
      {...props}
    />
  );
}

function NameplateSinglePhotoButtonInner(props: NameplateIdentifyPanelProps & { photoId: string }) {
  const dataSource = useFieldDataSource();
  const readOnly = useReadOnly();
  const resource = dataSource.resources.nameplateIdentify;
  const identityKey = nameplateIdentityKey(props);
  const [online, setOnline] = useState(() => dataSource.isOnline());
  useEffect(() => dataSource.onOnlineChange(setOnline), [dataSource]);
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [failureReason, setFailureReason] = useState<string | undefined>();
  const [plates, setPlates] = useState<PlateReading[] | undefined>();
  const inFlight = useRef(false);
  const draining = useRef(false);
  const availability = nameplateEntryAvailability({
    hasFillableAttributes: false,
    photoCount: Math.max(1, props.photos.length),
    resourceAvailable: Boolean(resource),
  });
  const recallTier = useRecallTierProbe(
    plates,
    recognizeEquipmentAttributes(props.attributes, props.values).values.brand ?? "",
  );
  const confirm = (plan: NameplateApplyPlan, plate: PlateReading) =>
    executePlan(props, plan).then(({ ok, appliedPlan }) => {
      provenanceByItem.set(
        identityKey,
        provenanceFromPlan(appliedPlan, plate, provenanceByItem.get(identityKey)),
      );
      if (!ok) {
        setError(m.editor_nameplate_add_attributes_failed());
        return false;
      }
      setError(undefined);
      setPlates(undefined);
      return true;
    });

  const runSingle = async (): Promise<"ok" | "vision_unsupported" | "failed"> => {
    if (!resource || inFlight.current) return "failed";
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    setFailureReason(undefined);
    try {
      const answer = await runNameplateRead(resource, identityKey, {
        inspectionId: props.inspectionId, itemId: props.itemId,
        photoIds: [props.photoId], mode: "single",
      });
      if (answer.ok) {
        setPlates(mergePlateReadings(answer.plates));
        // A direct retry that lands clears the failed queue entry and
        // its notice for this photo.
        setQueue((prev) => prev.filter((entry) => !(
          entry.itemKey === identityKey && entry.mode === "single"
          && entry.photoIds.includes(props.photoId)
        )));
        return "ok";
      }
      if (answer.reason !== "vision_unsupported") {
        setError(answer.error || m.editor_nameplate_failed());
      }
      setFailureReason(answer.reason);
      return answer.reason === "vision_unsupported" ? "vision_unsupported" : "failed";
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : m.editor_nameplate_failed());
      return "failed";
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  // Offline reads queue like the batch entry's and run when
  // connectivity returns; the finished sheet waits here.
  useEffect(() => {
    if (!online || busy || draining.current || readOnly) return;
    // Only this photo's single-photo request drains here: another
    // photo's queued read must wait for its own button, never be
    // marked ready by reading this photo instead.
    const toStart = queueEntriesToStart(queue).filter((entry) =>
      entry.mode === "single" && entry.photoIds.length === 1
      && entry.photoIds[0] === props.photoId);
    if (toStart.length === 0) return;
    draining.current = true;
    void (async () => {
      try {
        for (const entry of toStart) {
          setQueue((prev) => markQueueEntry(prev, entry.id, "reading"));
          const outcome = await runSingle();
          setQueue((prev) => outcome === "ok"
            ? markQueueEntry(prev, entry.id, "ready")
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

  // Read-only hides the entry like the batch panel does, instead of
  // offering a tap the resource wrapper then refuses.
  if (!resource || !availability.single.visible || readOnly) return null;

  const queued = queue.find((entry) => entry.status !== "ready"
    && entry.mode === "single" && entry.photoIds.includes(props.photoId));

  return (
    <section data-testid="nameplate-single-photo" className="space-y-2">
      <Button
        variant="secondary"
        size="sm"
        pending={busy}
        className="min-h-11"
        onClick={() => {
          if (!online) {
            // A queued re-read replaces what is on screen; the old
            // plates and error must not sit beside the queued notice.
            setPlates(undefined);
            setError(undefined);
            setFailureReason(undefined);
            setQueue((prev) => enqueueNameplateRead(prev, {
              id: `np-single-${identityKey}-${props.photoId}`,
              itemKey: identityKey,
              photoIds: [props.photoId],
              mode: "single",
              queuedAt: new Date().toISOString(),
            }));
            return;
          }
          void runSingle();
        }}
      >
        {busy ? m.editor_nameplate_reading() : m.editor_nameplate_identify_one()}
      </Button>
      {queued && <p className="text-[12px] text-ih-fg-3">{queueNotice(queued)}</p>}
      {error && <p className="text-[12px] font-bold text-ih-bad-fg">{error}</p>}
      {failureReason === "vision_unsupported" && (
        <p data-testid="nameplate-manual-fallback" className="text-[12px] text-ih-fg-2">
          {m.editor_nameplate_vision_unsupported_manual()}
        </p>
      )}
      {plates && plates.length > 0 && (
        <NameplateConfirmSheet
          key={plates.map((plate) => plate.plateId).join(",")}
          plates={plates}
          itemLabel={props.itemLabel}
          attributes={props.attributes}
          values={props.values}
          provenance={provenanceByItem.get(identityKey)}
          photoOrder={props.photos.map((photo) => photo.photoId)}
          recallTier={recallTier}
          addAttributesAvailable={Boolean(props.onAddAttributes)}
          inspectionDate={props.inspectionDate}
          templateEligibility={props.templateEligibility}
          onConfirm={confirm}
          onCancel={() => setPlates(undefined)}
        />
      )}
    </section>
  );
}
