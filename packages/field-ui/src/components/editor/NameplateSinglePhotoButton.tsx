/**
 * Single-photo nameplate entry. Split from `NameplateIdentifyPanel.tsx`
 * (the batch entry) for the size ratchet; that module re-exports this
 * so hosts keep one import site.
 */
import { useEffect, useRef, useState } from "react";
import { Button } from "@core/shared-ui";
import { useFieldDataSource } from "../../context";
import {
  enqueueNameplateRead, markQueueEntry, mergePlateReadings,
  nameplateEntryAvailability, queueEntriesToStart, queueNotice,
  type NameplateQueueEntry, type PlateReading,
} from "../../shared/nameplate";
import { NameplateConfirmSheet } from "./NameplateConfirmSheet";
import { provenanceFromPlan, type NameplateApplyPlan } from "./nameplate-sheet-logic";
import {
  executePlan, provenanceByItem, useRecallTierProbe,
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
      key={`${props.itemId}:${props.photoId}`}
      {...props}
    />
  );
}

function NameplateSinglePhotoButtonInner(props: NameplateIdentifyPanelProps & { photoId: string }) {
  const dataSource = useFieldDataSource();
  const resource = dataSource.resources.nameplateIdentify;
  const [online, setOnline] = useState(() => dataSource.isOnline());
  useEffect(() => dataSource.onOnlineChange(setOnline), [dataSource]);
  const [queue, setQueue] = useState<NameplateQueueEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [failureReason, setFailureReason] = useState<string | undefined>();
  const [plates, setPlates] = useState<PlateReading[] | undefined>();
  const availability = nameplateEntryAvailability({
    hasFillableAttributes: false,
    photoCount: Math.max(1, props.photos.length),
    resourceAvailable: Boolean(resource),
  });
  const recallTier = useRecallTierProbe(
    plates,
    String(props.values[props.attributes.find((a) => a.id === "brand")?.id ?? ""] ?? ""),
  );
  if (!resource || !availability.single.visible) return null;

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
      setPlates(undefined);
      return true;
    });

  const inFlight = useRef(false);
  const runSingle = async (): Promise<boolean> => {
    if (!resource || inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    setFailureReason(undefined);
    try {
      const answer = await resource.run({
        inspectionId: props.inspectionId, itemId: props.itemId,
        photoIds: [props.photoId], mode: "single",
      });
      if (answer.ok) {
        setPlates(mergePlateReadings(answer.plates));
        return true;
      }
      if (answer.reason !== "vision_unsupported") {
        setError(answer.error || m.editor_nameplate_failed());
      }
      setFailureReason(answer.reason);
      return false;
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : m.editor_nameplate_failed());
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  // Offline reads queue like the batch entry's and run when
  // connectivity returns; the finished sheet waits here.
  const draining = useRef(false);
  useEffect(() => {
    if (!online || busy || draining.current) return;
    const toStart = queueEntriesToStart(queue);
    if (toStart.length === 0) return;
    draining.current = true;
    void (async () => {
      try {
        for (const entry of toStart) {
          setQueue((prev) => markQueueEntry(prev, entry.id, "reading"));
          const landed = await runSingle();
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

  const queued = queue.find((entry) => entry.status !== "ready");

  return (
    <section data-testid="nameplate-single-photo" className="space-y-2">
      <Button
        variant="secondary"
        size="sm"
        pending={busy}
        className="min-h-11"
        onClick={() => {
          if (!online) {
            setQueue((prev) => enqueueNameplateRead(prev, {
              id: `np-single-${props.itemId}-${props.photoId}`,
              itemKey: props.itemId,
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
          plates={plates}
          itemLabel={props.itemLabel}
          attributes={props.attributes}
          values={props.values}
          provenance={provenanceByItem.get(props.itemId)}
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
