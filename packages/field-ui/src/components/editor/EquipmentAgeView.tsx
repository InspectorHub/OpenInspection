/**
 * The local age-decode half of `EquipmentCheckPanel`: candidate years,
 * confidence, and the Use-year landing. Presentational; state stays in
 * the panel. Split from `EquipmentCheckViews.tsx` (the recall result
 * slab) for the size ratchet.
 */
import { Button } from "@core/shared-ui";
import type { SerialDecodeResult } from "./equipment-check-logic";
import { m } from "../../i18n";

function monthName(month: number): string {
  const fn = (m as unknown as Record<string, (() => string) | undefined>)[
    `editor_equipment_month_${month}`
  ];
  return fn ? fn() : String(month);
}

function confidenceLabel(decode: SerialDecodeResult, candidateCount: number): string {
  // Several candidate years is the inspector's call however the rule
  // grades itself; a single low-confidence decode is too.
  if (candidateCount > 1 || decode.confidence === "low") {
    return m.editor_equipment_confidence_your_call();
  }
  return decode.confidence === "medium"
    ? m.editor_equipment_confidence_medium()
    : m.editor_equipment_confidence_high();
}

export function EquipmentAgeView({
  decode,
  candidateYears,
  recordedYear,
  canUseYear,
  onUseYear,
  brandMissing,
  serialPresent,
  pickedYear,
  monthNotStored,
}: {
  decode: SerialDecodeResult | null;
  candidateYears: number[];
  recordedYear: number | undefined;
  canUseYear: boolean;
  onUseYear: (year: number) => void;
  brandMissing: boolean;
  serialPresent: boolean;
  /** The candidate the inspector picked this session, when they picked one. */
  pickedYear?: number;
  /** A month decoded but only the year has a field to land in. */
  monthNotStored?: boolean;
}) {
  // Only a pick among the current candidates counts as chosen: a
  // recorded year that happens to match a candidate is not a pick, and
  // a pick from an earlier decode may no longer be a candidate at all.
  const validPickedYear =
    pickedYear !== undefined && candidateYears.includes(pickedYear)
      ? pickedYear
      : undefined;
  const shownYear =
    candidateYears.length === 1 ? candidateYears[0] : validPickedYear;
  const shownCandidate = decode?.candidates.find((c) => c.year === shownYear);
  const otherYears = candidateYears.filter((year) => year !== shownYear);
  return (
    <>
      {brandMissing && serialPresent && (
        <p className="text-[12px] text-ih-fg-3">{m.editor_equipment_add_brand_decode()}</p>
      )}
      {decode?.status === "unsupported_brand" && serialPresent && (
        <p className="text-[12px] text-ih-fg-3">{m.editor_equipment_unsupported_brand()}</p>
      )}
      {decode?.status === "undecodable" && (
        <div>
          <p className="text-[12px] text-ih-fg-2">{m.editor_equipment_undecodable()}</p>
          {decode.explanation && (
            <p className="text-[12px] text-ih-fg-3">{decode.explanation}</p>
          )}
        </div>
      )}
      {decode &&
        (decode.status === "decoded" || decode.status === "multiple") &&
        candidateYears.length > 0 && (
          <div className="space-y-1">
            {shownYear !== undefined ? (
              <p className="flex flex-wrap items-center gap-x-2 text-[13px] text-ih-fg-1">
                <span>
                  {candidateYears.length > 1
                    ? m.editor_equipment_your_pick({
                        year: shownYear,
                        other: otherYears.join(", "),
                      })
                    : shownCandidate?.month
                      ? m.editor_equipment_manufactured_month({
                          month: monthName(shownCandidate.month),
                          year: shownYear,
                        })
                      : m.editor_equipment_manufactured({ year: shownYear })}
                  {" · "}
                  {confidenceLabel(decode, candidateYears.length)}
                </span>
                {recordedYear !== shownYear && canUseYear && (
                  <Button
                    variant="link"
                    size="sm"
                    onClick={() => onUseYear(shownYear)}
                    className="h-auto min-h-11 px-0 py-0 text-[12px]"
                  >
                    {m.editor_equipment_use_year({ year: shownYear })}
                  </Button>
                )}
              </p>
            ) : (
              <>
                <p className="text-[13px] text-ih-fg-1">
                  {m.editor_equipment_manufactured_candidates()}
                  {" · "}
                  {confidenceLabel(decode, candidateYears.length)}
                </p>
                <div className="flex flex-wrap gap-2">
                  {candidateYears.map((year) => (
                    <Button
                      key={year}
                      variant="secondary"
                      size="sm"
                      disabled={!canUseYear}
                      onClick={() => onUseYear(year)}
                      className="min-h-11"
                    >
                      {m.editor_equipment_use_year({ year })}
                    </Button>
                  ))}
                </div>
              </>
            )}
            {monthNotStored && shownCandidate?.month && (
              <p className="text-[12px] text-ih-fg-3">
                {m.editor_equipment_month_not_stored()}
              </p>
            )}
            {decode.explanation && (
              <p className="text-[12px] text-ih-fg-3">{decode.explanation}</p>
            )}
          </div>
        )}
    </>
  );
}

