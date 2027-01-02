import { useMemo, useRef, useState } from "react";
import { Button } from "@core/shared-ui";
import type { ItemAttribute } from "../../shared/types";
import {
  answerUncertainCharacter,
  copyAllText,
  plateLabel,
  sortPlatesForItem,
  uncertainCharacterQuestions,
  type PlateReading,
} from "../../shared/nameplate";
import {
  buildApplyPlan,
  buildNameplateSheet,
  canAlsoAddToTemplate,
  NAMEPLATE_TEMPLATE_DEFAULT,
  type AttributeProvenance,
  type NameplateApplyPlan,
} from "./nameplate-sheet-logic";
import { m } from "../../i18n";

/**
 * The nameplate confirmation sheet.
 *
 * Inline, like the equipment panel it sits beside — not a modal. With
 * two or more plates it asks "Which plate?" first (item-matching plate
 * first, photo numbers shown, nothing pre-selected), then shows the
 * chosen plate's Fill-in rows with the values they replace, the
 * Also-on-the-plate rows, and Copy all. Nothing is written until the
 * inspector taps Fill in; the sheet hands the host an apply plan of
 * checked rows only.
 */

export interface NameplateConfirmSheetProps {
  plates: PlateReading[];
  itemLabel: string;
  attributes: ItemAttribute[];
  values: Record<string, unknown>;
  provenance?: Record<string, AttributeProvenance>;
  /** Remembered plate choice for this item, when one was made before. */
  selectedPlateId?: string;
  /** The item's photos in display order: Which-plate numbers are the
   *  global photo numbers the inspector sees in the strip, not a
   *  per-plate counter that calls every plate "Photo 1". */
  photoOrder?: string[];
  /** Recall tier for a model/serial variant, when the host probed it:
   *  an uncertain character that changes the tier is asked about. */
  recallTier?: (variant: {
    brand: string; model: string; serial: string; equipmentType?: string;
  }) => string | undefined;
  /** False when the host cannot add new attributes: Also rows are then
   *  shown disabled with the reason, never silently dropped on Fill in. */
  addAttributesAvailable?: boolean;
  typedBrand?: string;
  inspectionDate?: string;
  templateEligibility?: {
    role?: string;
    online: boolean;
    editable: boolean;
    isReinspection: boolean;
    itemFromTemplate: boolean;
  };
  onSelectPlate?: (plateId: string) => void;
  /** Resolves false when the plan did not land: the sheet stays open
   *  and Fill in re-arms. Void reads as landed. */
  onConfirm: (plan: NameplateApplyPlan, plate: PlateReading) => Promise<boolean> | boolean | void;
  onCancel: () => void;
}

/** A reading with its unsettled characters marked, so the inspector can
 *  find the exact character to check against the photo. */
function MarkedValue({ value, indices }: { value: string; indices?: number[] }) {
  if (!indices || indices.length === 0) return <>{value}</>;
  const marked = new Set(indices);
  return (
    <>
      {[...value].map((char, i) => marked.has(i)
        ? (
          <mark key={i} data-testid="nameplate-uncertain-char"
            className="rounded-sm bg-ih-watch-bg px-0.5 text-ih-watch-fg underline decoration-dotted">
            {char}
          </mark>
        )
        : <span key={i}>{char}</span>)}
    </>
  );
}

export function NameplateConfirmSheet(props: NameplateConfirmSheetProps) {
  const sorted = useMemo(
    () => sortPlatesForItem(props.plates, props.itemLabel),
    [props.plates, props.itemLabel],
  );
  const remembered = sorted.find((p) => p.plateId === props.selectedPlateId);
  const [chosenId, setChosenId] = useState<string | undefined>(
    remembered?.plateId ?? (sorted.length === 1 ? sorted[0].plateId : undefined),
  );
  const [answers, setAnswers] = useState<Record<string, PlateReading>>({});
  const chosen = sorted.find((p) => p.plateId === chosenId);
  const plate = chosen ? answers[chosen.plateId] ?? chosen : undefined;

  const sheet = useMemo(
    () => plate
      ? buildNameplateSheet({
          plate,
          attributes: props.attributes,
          values: props.values,
          provenance: props.provenance,
          typedBrand: props.typedBrand,
          inspectionDate: props.inspectionDate,
        })
      : undefined,
    [plate, props.attributes, props.values, props.provenance, props.typedBrand, props.inspectionDate],
  );
  const [fillOverrides, setFillOverrides] = useState<Record<string, boolean>>({});
  const [alsoOverrides, setAlsoOverrides] = useState<Record<string, boolean>>({});
  const [chosenYears, setChosenYears] = useState<Record<string, number>>({});
  const [addToTemplate, setAddToTemplate] = useState(NAMEPLATE_TEMPLATE_DEFAULT);
  // The copied payload itself: "Copied" shows only while the plate on
  // screen still produces exactly that text.
  const [copiedText, setCopiedText] = useState<string | undefined>();
  // Same-frame duplicate-submit latch: two taps in one frame meet the
  // ref before any render could disable the button.
  const confirming = useRef(false);
  const [confirmPending, setConfirmPending] = useState(false);

  if (!plate || !sheet) {
    const photoOrder = [...(props.photoOrder ?? [])];
    for (const candidate of sorted) {
      for (const id of candidate.photoIds) {
        if (!photoOrder.includes(id)) photoOrder.push(id);
      }
    }
    const photoNumber = (id: string) => photoOrder.indexOf(id) + 1;
    return (
      <section data-testid="nameplate-sheet" className="rounded-ih-card border border-ih-border px-3 py-2 space-y-2">
        <h4 className="text-[11px] font-bold uppercase tracking-[0.1em] text-ih-fg-3">
          {m.editor_nameplate_which_plate()}
        </h4>
        <div className="space-y-1">
          {sorted.map((candidate) => (
            <Button
              key={candidate.plateId}
              variant="secondary"
              size="sm"
              className="min-h-11 w-full justify-start"
              onClick={() => {
                setChosenId(candidate.plateId);
                props.onSelectPlate?.(candidate.plateId);
              }}
            >
              {plateLabel(candidate)}
              {candidate.fields.model ? ` · ${candidate.fields.model.value}` : ""}
              {candidate.photoIds.length > 0
                ? ` · ${candidate.photoIds.map((id) => m.editor_nameplate_photo_number({ number: photoNumber(id) })).join(", ")}`
                : ""}
            </Button>
          ))}
        </div>
        <Button variant="link" size="sm" className="min-h-11" onClick={props.onCancel}>
          {m.editor_nameplate_cancel()}
        </Button>
      </section>
    );
  }

  const questions = uncertainCharacterQuestions(plate, {
    brand: sheet.resolvedBrand ?? "",
    ...(sheet.brandSource ? { brandSource: sheet.brandSource } : {}),
    equipmentType: plate.fields.equipmentType?.value,
    ...(props.recallTier ? { recallTier: props.recallTier } : {}),
  });
  // Overrides are keyed per plate: row ids repeat across plates, and a
  // checkbox or year chosen for one plate must not carry to another.
  // Switching back keeps that plate's own choices.
  const rowKey = (rowId: string) => `${plate.plateId}:${rowId}`;
  const checkedFill = new Set(
    sheet.fillRows.filter((row) => fillOverrides[rowKey(row.id)] ?? row.checked).map((row) => row.id),
  );
  const checkedAlso = new Set(
    props.addAttributesAvailable === false
      ? []
      : sheet.alsoRows.filter((row) => alsoOverrides[rowKey(row.id)] ?? row.checked).map((row) => row.id),
  );
  const chosenYearsForPlate: Record<string, number> = {};
  for (const row of sheet.fillRows) {
    const year = chosenYears[rowKey(row.id)];
    // A year chosen before an uncertain-character answer changed the
    // candidates is stale when the new candidates no longer offer it.
    if (year !== undefined && (!row.yearChoices || row.yearChoices.includes(year))) {
      chosenYearsForPlate[row.id] = year;
    }
  }
  const showTemplateToggle = props.templateEligibility
    ? canAlsoAddToTemplate(props.templateEligibility)
    : false;

  return (
    <section data-testid="nameplate-sheet" className="rounded-ih-card border border-ih-border px-3 py-2 space-y-2">
      <div className="flex flex-wrap items-center gap-x-2">
        <h4 className="text-[11px] font-bold uppercase tracking-[0.1em] text-ih-fg-3">
          {m.editor_nameplate_plate({ label: plateLabel(plate) })}
        </h4>
        {sorted.length > 1 && (
          <Button variant="link" size="sm" className="h-auto min-h-11 px-0 py-0 text-[12px]"
            onClick={() => setChosenId(undefined)}>
            {m.editor_nameplate_change()}
          </Button>
        )}
      </div>

      {sheet.printedDateMismatch && (
        <p className="text-[12px] font-bold text-ih-watch-fg">{sheet.printedDateMismatch}</p>
      )}

      {questions.map((question) => (
        <div key={`${question.field}:${question.index}`} className="space-y-1">
          <p className="text-[12px] text-ih-fg-2">
            <strong>
              <MarkedValue
                value={plate.fields[question.field]?.value ?? ""}
                indices={[question.index]}
              />
            </strong>{" "}
            {m.editor_nameplate_uncertain_question({
              position: question.index + 1,
              decides: question.decides === "year"
                ? m.editor_nameplate_decides_year()
                : m.editor_nameplate_decides_recall(),
            })}
          </p>
          <div className="flex gap-2">
            {[question.read, ...question.alternatives].map((choice) => (
              <Button
                key={choice}
                variant="secondary"
                size="sm"
                className="min-h-11 min-w-11"
                onClick={() => setAnswers((prev) => ({
                  ...prev,
                  [plate.plateId]: answerUncertainCharacter(plate, question, choice),
                }))}
              >
                {choice}
              </Button>
            ))}
          </div>
        </div>
      ))}

      <div className="space-y-1">
        {sheet.fillRows.map((row) => (
          <label key={row.id} className="flex min-h-11 items-center gap-2 text-[13px] text-ih-fg-2">
            <input
              type="checkbox"
              className="h-4 w-4 text-ih-primary focus:ring-ih-primary/30"
              checked={checkedFill.has(row.id)}
              disabled={Boolean(row.yearChoices) && !chosenYearsForPlate[row.id]}
              onChange={(event) => setFillOverrides((prev) => ({ ...prev, [rowKey(row.id)]: event.target.checked }))}
            />
            <span>
              {row.attributeName}:{" "}
              <strong>
                {row.yearChoices
                  ? chosenYearsForPlate[row.id] ?? ""
                  : <MarkedValue value={row.newValue} indices={row.uncertainIndices} />}
              </strong>
              {row.sameValue && (
                <span className="text-ih-fg-3"> · {m.editor_nameplate_already_recorded()}</span>
              )}
              {row.oldValue && (
                <span className="text-ih-fg-3"> · {m.editor_nameplate_replaces({ value: row.oldValue })}</span>
              )}
              {row.note && <span className="block text-[12px] text-ih-fg-3">{row.note}</span>}
            </span>
            {row.yearChoices && (
              <span className="flex gap-1">
                {row.yearChoices.map((year) => (
                  <Button
                    key={year}
                    variant="secondary"
                    size="sm"
                    className="min-h-11"
                    onClick={() => {
                      setChosenYears((prev) => ({ ...prev, [rowKey(row.id)]: year }));
                      setFillOverrides((prev) => ({ ...prev, [rowKey(row.id)]: true }));
                    }}
                  >
                    {year}
                  </Button>
                ))}
              </span>
            )}
          </label>
        ))}
      </div>

      {sheet.alsoRows.length > 0 && (
        <div className="space-y-1">
          <h5 className="text-[11px] font-bold uppercase tracking-[0.1em] text-ih-fg-3">
            {m.editor_nameplate_also_on_plate()}
          </h5>
          {props.addAttributesAvailable === false && (
            <p className="text-[12px] font-bold text-ih-watch-fg">
              {m.editor_nameplate_add_attributes_unavailable()}
            </p>
          )}
          {sheet.alsoRows.map((row) => (
            <label key={row.id} className="flex min-h-11 items-center gap-2 text-[13px] text-ih-fg-2">
              <input
                type="checkbox"
                className="h-4 w-4 text-ih-primary focus:ring-ih-primary/30"
                disabled={props.addAttributesAvailable === false}
                checked={props.addAttributesAvailable !== false && checkedAlso.has(row.id)}
                onChange={(event) => setAlsoOverrides((prev) => ({ ...prev, [rowKey(row.id)]: event.target.checked }))}
              />
              <span>
                {row.label}: <strong>{row.value}</strong>
                {row.reason && <span className="block text-[12px] text-ih-fg-3">{row.reason}</span>}
              </span>
            </label>
          ))}
          {showTemplateToggle && props.addAttributesAvailable !== false && (
            <label className="flex min-h-11 items-center gap-2 text-[13px] text-ih-fg-2">
              <input
                type="checkbox"
                className="h-4 w-4 text-ih-primary focus:ring-ih-primary/30"
                checked={addToTemplate}
                onChange={(event) => setAddToTemplate(event.target.checked)}
              />
              {m.editor_nameplate_add_to_template()}
            </label>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          size="sm"
          className="min-h-11"
          pending={confirmPending}
          onClick={() => {
            if (confirming.current) return;
            confirming.current = true;
            setConfirmPending(true);
            const release = () => {
              confirming.current = false;
              setConfirmPending(false);
            };
            try {
              const result = props.onConfirm(
                buildApplyPlan({
                  plate,
                  fillRows: sheet.fillRows,
                  alsoRows: sheet.alsoRows,
                  checkedFillIds: checkedFill,
                  checkedAlsoIds: checkedAlso,
                  chosenYears: chosenYearsForPlate,
                  addToTemplate,
                }),
                plate,
              );
              if (result instanceof Promise) {
                void result.then((landed) => {
                  if (landed === false) release();
                }, release);
              } else if (result === false) {
                release();
              }
            } catch {
              release();
            }
          }}
        >
          {m.editor_nameplate_fill_in()}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="min-h-11"
          onClick={() => {
            const text = copyAllText(plate);
            void navigator.clipboard?.writeText(text).then(() => setCopiedText(text));
          }}
        >
          {copiedText !== undefined && copiedText === copyAllText(plate)
            ? m.editor_nameplate_copied() : m.editor_nameplate_copy_all()}
        </Button>
        <Button variant="link" size="sm" className="min-h-11" onClick={props.onCancel}>
          {m.editor_nameplate_cancel()}
        </Button>
      </div>
    </section>
  );
}
