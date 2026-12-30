import { Button, Pill } from "@core/shared-ui";
import type {
  EquipmentRecallNotice,
  EquipmentRecallResult,
} from "../../data-source-types";
import { CannedCommentRow } from "../editor-shared/CannedCommentRow";
import {
  equipmentDataDate,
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

export function EquipmentAgeView({
  decode,
  candidateYears,
  recordedYear,
  canUseYear,
  onUseYear,
  brandMissing,
  serialPresent,
}: {
  decode: SerialDecodeResult | null;
  candidateYears: number[];
  recordedYear: number | undefined;
  canUseYear: boolean;
  onUseYear: (year: number) => void;
  brandMissing: boolean;
  serialPresent: boolean;
}) {
  const recordedCandidate =
    recordedYear !== undefined && candidateYears.includes(recordedYear)
      ? recordedYear
      : undefined;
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
            {candidateYears.length === 1 || recordedCandidate !== undefined ? (
              <p className="flex flex-wrap items-center gap-x-2 text-[13px] text-ih-fg-1">
                <span>
                  {m.editor_equipment_manufactured({
                    year: candidateYears.length === 1 ? candidateYears[0] : (recordedCandidate as number),
                  })}
                </span>
                {candidateYears.length === 1 &&
                  recordedYear !== candidateYears[0] &&
                  canUseYear && (
                    <Button
                      variant="link"
                      size="sm"
                      onClick={() => onUseYear(candidateYears[0])}
                      className="h-auto min-h-11 px-0 py-0 text-[12px]"
                    >
                      {m.editor_equipment_use_year({ year: candidateYears[0] })}
                    </Button>
                  )}
              </p>
            ) : (
              <>
                <p className="text-[13px] text-ih-fg-1">
                  {m.editor_equipment_manufactured_candidates()}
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

export function EquipmentResultView({
  result,
  tier,
  proposal,
  category,
  categoryColor,
  proposalChecked,
  canPropose,
  readOnly,
  openUrl,
  onToggleProposal,
}: {
  result: Extract<EquipmentRecallResult, { ok: true }>;
  tier: "recall" | "possible" | "none" | null;
  proposal: EquipmentComment | null;
  category: ChosenEquipmentCategory | null;
  categoryColor?: Map<string, string>;
  proposalChecked: boolean;
  canPropose: boolean;
  readOnly: boolean;
  openUrl?: (url: string) => void;
  onToggleProposal: (checked: boolean) => void;
}) {
  const dataDate = equipmentDataDate(result.dataAsOf);
  const noticeLink = (notice: EquipmentRecallNotice) => {
    // The url is nullable in the host contract; a notice without one
    // simply offers no link.
    if (!notice.url) return null;
    const url = notice.url;
    return openUrl ? (
      <Button
        variant="link"
        size="sm"
        onClick={() => openUrl(url)}
        className="h-auto min-h-11 px-0 py-0 text-[12px]"
      >
        {m.editor_equipment_view_notice()}
      </Button>
    ) : (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center text-[12px] font-bold text-ih-primary-text underline"
      >
        {m.editor_equipment_view_notice()}
      </a>
    );
  };

  return (
    <div className="space-y-2">
      {tier && (
        <p>
          <Pill tone={TIER_PILL[tier].tone}>{TIER_PILL[tier].label()}</Pill>
        </p>
      )}
      {result.tier === "unavailable" && (
        <p className="text-[12px] text-ih-fg-2">{m.editor_equipment_unavailable()}</p>
      )}
      {result.tier === "quiet" && result.notices.length > 0 && (
        <p className="text-[12px] text-ih-fg-3">
          {result.notices.length === 1
            ? m.editor_equipment_quiet_notice_one({ count: result.notices.length })
            : m.editor_equipment_quiet_notice_other({ count: result.notices.length })}
        </p>
      )}
      {result.stale ? (
        <p className="text-[12px] font-bold text-ih-watch-fg">
          {dataDate
            ? m.editor_equipment_data_stale({ date: dataDate })
            : m.editor_equipment_data_stale_unknown()}
        </p>
      ) : (
        dataDate && (
          <p className="text-[12px] text-ih-fg-3">
            {m.editor_equipment_data_as_of({ date: dataDate })}
          </p>
        )
      )}
      {(tier === "recall" || tier === "possible") && result.notices.length > 0 && (
        <ul className="space-y-2">
          {result.notices.map((notice) => (
            <li key={notice.id} className="space-y-0.5">
              <p className="text-[13px] font-bold text-ih-fg-1">{notice.title}</p>
              <p className="text-[12px] text-ih-fg-3">
                {[notice.number, equipmentDataDate(notice.date), matchLabel(notice)]
                  .filter((part): part is string => Boolean(part))
                  .join(" · ")}
              </p>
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
              {noticeLink(notice)}
            </li>
          ))}
        </ul>
      )}
      {proposal && !category && canPropose && (
        <p className="text-[12px] text-ih-fg-3">
          {m.editor_equipment_no_comment_category()}
        </p>
      )}
      {proposal && category && canPropose && (
        <CannedCommentRow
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
          selected={proposalChecked}
          interactive={!readOnly}
          leading={
            <span className="min-w-11 min-h-11 flex items-center justify-center">
              <input
                type="checkbox"
                checked={proposalChecked}
                disabled={readOnly}
                onChange={(e) => onToggleProposal(e.target.checked)}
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
      )}
    </div>
  );
}
