import { Button, Pill } from "@core/shared-ui";
import type {
  EquipmentRecallNotice,
  EquipmentRecallResult,
} from "../../data-source-types";
import { CannedCommentRow } from "../editor-shared/CannedCommentRow";
import {
  equipmentDataAgeDays,
  equipmentDataDate,
  equipmentToday,
  type ChosenEquipmentCategory,
  type EquipmentComment,
  type SerialDecodeResult,
} from "./equipment-check-logic";
import { m } from "../../i18n";

/**
 * The two render halves of `EquipmentCheckPanel`: the local age decode line
 * and the recall result slab. State and effects stay in the panel; these are
 * presentational, so each state (candidate years, tiers, stale data, the
 * comment proposal row) reads in one place.
 */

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
  const recordedCandidate =
    recordedYear !== undefined && candidateYears.includes(recordedYear)
      ? recordedYear
      : undefined;
  const shownYear =
    candidateYears.length === 1
      ? candidateYears[0]
      : (pickedYear ?? recordedCandidate);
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

const TIER_PILL = {
  recall: { tone: "defect", label: () => m.editor_equipment_tier_recall() },
  possible: { tone: "warning", label: () => m.editor_equipment_tier_possible() },
  // Never the satisfactory green: "no matching recall found" is not a
  // satisfactory verdict on the equipment.
  none: { tone: "info", label: () => m.editor_equipment_tier_none() },
} as const;

function matchLabel(notice: EquipmentRecallNotice): string {
  return notice.match === "model"
    ? m.editor_equipment_match_model()
    : notice.match === "model_family"
      ? m.editor_equipment_match_model_family()
      : m.editor_equipment_match_brand();
}

export function equipmentReasonText(notice: EquipmentRecallNotice): string | null {
  if (!notice.reason) return null;
  const fn = (m as unknown as Record<
    string,
    ((params: { year: number }) => string) | undefined
  >)[`editor_equipment_reason_${notice.reason}`];
  return fn ? fn({ year: notice.scopeEndYear ?? 0 }) : null;
}

export type MadeAfterAnswer = "yes" | "no" | "unsure";

const TYPE_OPTIONS = [
  "water_heater", "furnace", "air_conditioner", "heat_pump", "boiler",
  "refrigerator", "freezer", "oven", "dishwasher", "range", "washer",
  "dryer", "microwave",
] as const;

function typeLabel(type: string): string {
  const fn = (m as unknown as Record<string, (() => string) | undefined>)[
    `editor_equipment_type_${type}`
  ];
  return fn ? fn() : type;
}

export interface EquipmentTierProposal {
  tier: "recall" | "possible" | "none";
  proposal: EquipmentComment;
  category: ChosenEquipmentCategory | null;
  checked: boolean;
}

export function EquipmentResultView({
  result,
  tier,
  proposals,
  categoryColor,
  canPropose,
  readOnly,
  openUrl,
  onToggleProposal,
  brand,
  manufactureYearKnown,
  madeAfter,
  onMadeAfter,
  notMatch,
  onNotMatch,
  onSetType,
}: {
  result: Extract<EquipmentRecallResult, { ok: true }>;
  tier: "recall" | "possible" | "none" | null;
  /** One comment proposal per tier present; definite and possible never merge. */
  proposals: readonly EquipmentTierProposal[];
  categoryColor?: Map<string, string>;
  canPropose: boolean;
  readOnly: boolean;
  openUrl?: (url: string) => void;
  onToggleProposal: (tier: "recall" | "possible" | "none", checked: boolean) => void;
  brand: string;
  manufactureYearKnown: boolean;
  madeAfter: Record<string, MadeAfterAnswer | undefined>;
  onMadeAfter: (notice: EquipmentRecallNotice, answer: MadeAfterAnswer) => void;
  /** Per-notice not-a-match state; absent handler means the host cannot record it. */
  notMatch: Record<string, "recorded" | "failed" | "busy">;
  onNotMatch?: (notice: EquipmentRecallNotice) => void;
  onSetType?: (equipmentType: string) => void;
}) {
  const dataDate = equipmentDataDate(result.dataAsOf);
  const ageDays = equipmentDataAgeDays(result.dataAsOf, equipmentToday());
  const noticeLink = (notice: EquipmentRecallNotice) => {
    if (!notice.url) return null;
    const url = notice.url;
    const label = notice.source === "health_canada"
      ? m.editor_equipment_view_notice_health_canada()
      : m.editor_equipment_view_notice();
    return openUrl ? (
      <Button
        variant="link"
        size="sm"
        onClick={() => openUrl(url)}
        className="h-auto min-h-11 px-0 py-0 text-[12px]"
      >
        {label}
      </Button>
    ) : (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center text-[12px] font-bold text-ih-primary-text underline"
      >
        {label}
      </a>
    );
  };

  const levelOf = (notice: EquipmentRecallNotice) =>
    notice.level ?? tier ?? "possible";
  const findingNotices = result.notices.filter(
    (notice) => levelOf(notice) === "recall" || levelOf(notice) === "possible",
  );
  const quietNotices = result.notices.filter((notice) => levelOf(notice) === "quiet");
  const typeUnknownNotices = quietNotices.filter(
    (notice) => notice.reason === "equipment_type_unknown",
  );
  const otherQuietNotices = quietNotices.filter(
    (notice) => notice.reason !== "equipment_type_unknown",
  );

  const freshness = (() => {
    if (result.stale) {
      return (
        <p className="text-[12px] font-bold text-ih-watch-fg">
          {dataDate && ageDays !== null
            ? m.editor_equipment_data_stale_days({ days: ageDays, date: dataDate })
            : dataDate
              ? m.editor_equipment_data_stale({ date: dataDate })
              : m.editor_equipment_data_stale_unknown()}
        </p>
      );
    }
    if (!dataDate) return null;
    return (
      <p className="text-[12px] text-ih-fg-3">
        {ageDays === 0
          ? m.editor_equipment_data_updated_today({ date: dataDate })
          : ageDays === 1
            ? m.editor_equipment_data_updated_yesterday({ date: dataDate })
            : ageDays !== null
              ? m.editor_equipment_data_updated_days({ days: ageDays, date: dataDate })
              : m.editor_equipment_data_as_of({ date: dataDate })}
      </p>
    );
  })();

  const notMatchRow = (notice: EquipmentRecallNotice) => {
    if (!onNotMatch || readOnly) return null;
    const state = notMatch[notice.id];
    if (state === "recorded") {
      return (
        <p className="text-[12px] text-ih-fg-3">
          {m.editor_equipment_not_a_match_thanks()}
        </p>
      );
    }
    return (
      <p className="flex flex-wrap items-center gap-x-2">
        <Button
          variant="link"
          size="sm"
          disabled={state === "busy"}
          onClick={() => onNotMatch(notice)}
          className="h-auto min-h-11 px-0 py-0 text-[12px]"
        >
          {m.editor_equipment_not_a_match()}
        </Button>
        {state === "failed" && (
          <span className="text-[12px] font-bold text-ih-bad-fg">
            {m.editor_equipment_not_a_match_failed()}
          </span>
        )}
      </p>
    );
  };

  return (
    <div className="space-y-2">
      {tier && (
        <p>
          <Pill tone={TIER_PILL[tier].tone}>{TIER_PILL[tier].label()}</Pill>
        </p>
      )}
      {tier === "none" && (
        <p className="text-[12px] text-ih-fg-3">{m.editor_equipment_none_scope()}</p>
      )}
      {result.tier === "unavailable" && (
        <p className="text-[12px] text-ih-fg-2">{m.editor_equipment_unavailable()}</p>
      )}
      {freshness}
      {findingNotices.length > 0 && (
        <ul className="space-y-2">
          {findingNotices.map((notice) => {
            const reason = equipmentReasonText(notice);
            const setAside =
              levelOf(notice) === "possible" && madeAfter[notice.id] === "yes";
            const askMadeAfter =
              levelOf(notice) === "possible" &&
              !manufactureYearKnown &&
              notice.scopeEndYear !== undefined &&
              madeAfter[notice.id] === undefined &&
              !readOnly;
            return (
              <li key={notice.id} className="space-y-0.5">
                <p className="text-[13px] font-bold text-ih-fg-1">{notice.title}</p>
                <p className="text-[12px] text-ih-fg-3">
                  {[notice.number, equipmentDataDate(notice.date), matchLabel(notice)]
                    .filter((part): part is string => Boolean(part))
                    .join(" · ")}
                </p>
                {setAside ? (
                  <p className="text-[12px] text-ih-fg-3">
                    {m.editor_equipment_made_after_set_aside({
                      year: notice.scopeEndYear ?? 0,
                    })}
                  </p>
                ) : (
                  <>
                    {levelOf(notice) === "possible" && reason && (
                      <p className="text-[12px] text-ih-fg-2">{reason}</p>
                    )}
                    {notice.hazard && (
                      <p className="text-[12px] text-ih-fg-2">
                        {m.editor_equipment_hazard({ hazard: notice.hazard })}
                      </p>
                    )}
                    {notice.remedy && (
                      <p className="text-[12px] text-ih-fg-2">
                        {m.editor_equipment_remedy({ remedy: notice.remedy })}
                      </p>
                    )}
                    {askMadeAfter && (
                      <div className="space-y-1">
                        <p className="text-[12px] text-ih-fg-2">
                          {m.editor_equipment_made_after_question({
                            year: notice.scopeEndYear as number,
                          })}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button variant="secondary" size="sm" className="min-h-11"
                            onClick={() => onMadeAfter(notice, "yes")}>
                            {m.editor_equipment_yes()}
                          </Button>
                          <Button variant="secondary" size="sm" className="min-h-11"
                            onClick={() => onMadeAfter(notice, "no")}>
                            {m.editor_equipment_no()}
                          </Button>
                          <Button variant="secondary" size="sm" className="min-h-11"
                            onClick={() => onMadeAfter(notice, "unsure")}>
                            {m.editor_equipment_not_sure()}
                          </Button>
                        </div>
                      </div>
                    )}
                    {noticeLink(notice)}
                    {notMatchRow(notice)}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {typeUnknownNotices.length > 0 && (
        <div className="space-y-1">
          <p className="text-[12px] text-ih-fg-3">
            {typeUnknownNotices.length === 1
              ? m.editor_equipment_type_unknown_one({
                  count: typeUnknownNotices.length, brand,
                })
              : m.editor_equipment_type_unknown_other({
                  count: typeUnknownNotices.length, brand,
                })}
          </p>
          {onSetType && !readOnly && (
            <>
              <p className="text-[12px] font-bold text-ih-fg-2">
                {m.editor_equipment_set_type()}
              </p>
              <div className="flex flex-wrap gap-2">
                {TYPE_OPTIONS.map((type) => (
                  <Button key={type} variant="secondary" size="sm" className="min-h-11"
                    onClick={() => onSetType(type)}>
                    {typeLabel(type)}
                  </Button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
      {otherQuietNotices.length > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-[12px] text-ih-fg-3">
            {otherQuietNotices.length === 1
              ? m.editor_equipment_quiet_notice_one({ count: otherQuietNotices.length })
              : m.editor_equipment_quiet_notice_other({ count: otherQuietNotices.length })}
          </summary>
          <ul className="space-y-1">
            {otherQuietNotices.map((notice) => (
              <li key={notice.id} className="text-[12px] text-ih-fg-3">
                <span className="font-bold text-ih-fg-2">{notice.title}</span>
                {equipmentReasonText(notice) && (
                  <span> — {equipmentReasonText(notice)}</span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {proposals.map(({ tier: proposalTier, proposal, category, checked }) =>
        !category && canPropose ? (
          <p key={proposalTier} className="text-[12px] text-ih-fg-3">
            {m.editor_equipment_no_comment_category()}
          </p>
        ) : category && canPropose ? (
          <CannedCommentRow
            key={proposalTier}
            title={proposal.title}
            category={category.name}
            categoryColor={categoryColor?.get(category.id) ?? categoryColor?.get(category.name)}
            extraBadge={
              category.drivesSummary ? (
                <Pill tone="neutral" className="ml-1.5">
                  {m.editor_customdefect_category_in_summary()}
                </Pill>
              ) : undefined
            }
            selected={checked}
            interactive={!readOnly}
            leading={
              <span className="min-w-11 min-h-11 flex items-center justify-center">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={readOnly}
                  onChange={(e) => onToggleProposal(proposalTier, e.target.checked)}
                  className="w-4 h-4 rounded border-ih-border-strong text-ih-primary focus:ring-ih-primary/30"
                />
              </span>
            }
            bodySlot={
              <p className="text-[12px] mt-0.5 leading-relaxed text-ih-fg-2">
                {proposal.comment}
              </p>
            }
          />
        ) : null,
      )}
    </div>
  );
}
