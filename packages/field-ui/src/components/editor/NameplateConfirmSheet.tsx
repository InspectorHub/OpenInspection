import { useMemo, useState } from "react";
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
  onConfirm: (plan: NameplateApplyPlan, plate: PlateReading) => void;
  onCancel: () => void;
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
  const [copied, setCopied] = useState(false);

  if (!plate || !sheet) {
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
                ? ` · ${candidate.photoIds.map((id, i) => m.editor_nameplate_photo_number({ number: i + 1 })).join(", ")}`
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
    equipmentType: plate.fields.equipmentType?.value,
  });
  const checkedFill = new Set(
    sheet.fillRows.filter((row) => fillOverrides[row.id] ?? row.checked).map((row) => row.id),
  );
  const checkedAlso = new Set(
    sheet.alsoRows.filter((row) => alsoOverrides[row.id] ?? row.checked).map((row) => row.id),
  );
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
              disabled={Boolean(row.yearChoices) && !chosenYears[row.id]}
              onChange={(event) => setFillOverrides((prev) => ({ ...prev, [row.id]: event.target.checked }))}
            />
            <span>
              {row.attributeName}: <strong>{row.yearChoices ? chosenYears[row.id] ?? "" : row.newValue}</strong>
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
                      setChosenYears((prev) => ({ ...prev, [row.id]: year }));
                      setFillOverrides((prev) => ({ ...prev, [row.id]: true }));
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
          {sheet.alsoRows.map((row) => (
            <label key={row.id} className="flex min-h-11 items-center gap-2 text-[13px] text-ih-fg-2">
              <input
                type="checkbox"
                className="h-4 w-4 text-ih-primary focus:ring-ih-primary/30"
                checked={checkedAlso.has(row.id)}
                onChange={(event) => setAlsoOverrides((prev) => ({ ...prev, [row.id]: event.target.checked }))}
              />
              <span>
                {row.label}: <strong>{row.value}</strong>
                {row.reason && <span className="block text-[12px] text-ih-fg-3">{row.reason}</span>}
              </span>
            </label>
          ))}
          {showTemplateToggle && (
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
          onClick={() => props.onConfirm(
            buildApplyPlan({
              plate,
              fillRows: sheet.fillRows,
              alsoRows: sheet.alsoRows,
              checkedFillIds: checkedFill,
              checkedAlsoIds: checkedAlso,
              chosenYears,
              addToTemplate,
            }),
            plate,
          )}
        >
          {m.editor_nameplate_fill_in()}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="min-h-11"
          onClick={() => {
            void navigator.clipboard?.writeText(copyAllText(plate)).then(() => setCopied(true));
          }}
        >
          {copied ? m.editor_nameplate_copied() : m.editor_nameplate_copy_all()}
        </Button>
        <Button variant="link" size="sm" className="min-h-11" onClick={props.onCancel}>
          {m.editor_nameplate_cancel()}
        </Button>
      </div>
    </section>
  );
}
