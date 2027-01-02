import { useEffect, useMemo, useRef, useState } from "react";
import { Button, useActionLatch } from "@core/shared-ui";
import { useFieldDataSource } from "../../context";
import { useReadOnly } from "../../read-only";
import type {
  EquipmentRecallInput,
  EquipmentRecallNotice,
  EquipmentRecallResult,
} from "../../data-source-types";
import type { ItemAttribute } from "../../shared/types";
import type { CustomDefect } from "../../shared/custom-defects";
import { recognizeEquipmentAttributes, inferEquipmentType } from "../../shared/equipment-attributes";
import { decodeSerialAge } from "../../shared/serial-decode";
import { lifespanReference } from "../../shared/equipment-lifespan";
import type { ItemAttributeValue } from "./ItemAttributesPanel";
import {
  buildEquipmentComment,
  chooseEquipmentCategory,
  equipmentCommentPrechecked,
  equipmentFieldId,
  equipmentFieldType,
  equipmentManufactureDateValue,
  equipmentManufactureYearOf,
  equipmentNumberValue,
  equipmentSessionKey,
  equipmentTextValue,
  equipmentToday,
  readEquipmentSession,
  recheckedEquipmentSessionEntry,
  writeEquipmentSession,
  type EquipmentCategoryLike,
  type EquipmentCheckSessionEntry,
  type SerialDecodeResult,
} from "./equipment-check-logic";
import {
  EquipmentAgeView,
  EquipmentResultView,
  type MadeAfterAnswer,
} from "./EquipmentCheckViews";
import { m } from "../../i18n";

/**
 * Equipment age decoding and the CPSC recall check, inline under the item's
 * attributes.
 *
 * The two halves have different network needs and the panel keeps them
 * separate: age decoding is a local rule over the serial, so it answers
 * offline and on every keystroke; the recall check is a host resource
 * (`resources.equipmentCheck`, the `aiAssist` precedent), so an absent
 * resource or a lost connection degrades the panel to decoding only — no
 * toast, no blocked editing, no cleared fields.
 *
 * Nothing here writes on its own authority. A decoded year lands only when
 * the inspector taps it, through the same `onItemAttribute` path the
 * attribute grid uses. A recall conclusion becomes a report comment only
 * through the checkbox row (a confirmed recall starts checked, the other
 * tiers do not), added through the existing custom-defect path so it carries
 * a category and summary semantics like any other defect note. The rating is
 * never touched. Conclusions live in the session cache only; the comment the
 * inspector kept is the record.
 */

type EquipmentFieldKey =
  | "brand"
  | "model"
  | "serial"
  | "year"
  | "age"
  | "manufactureDate"
  | "fdNumber"
  | "fuel"
  | "equipmentType";

interface RecognizedGroup {
  unit?: string;
  fields: Partial<Record<EquipmentFieldKey, ItemAttribute | string>>;
  values: Partial<Record<EquipmentFieldKey, string | number | null | undefined>>;
}

interface RecognizedEquipment {
  fields: Partial<Record<EquipmentFieldKey, ItemAttribute | string>>;
  values: Partial<Record<EquipmentFieldKey, string | number | null | undefined>>;
  groups?: RecognizedGroup[];
}

// The recognition and decode contracts live in shared/; these casts keep the
// panel coded against the agreed shapes without depending on their exact
// declared signatures.
const recognize = recognizeEquipmentAttributes as unknown as (
  attributes: ItemAttribute[],
  values: Record<string, ItemAttributeValue>,
) => RecognizedEquipment;
const inferType = inferEquipmentType as unknown as (
  label: string,
  sectionTitle?: string,
) => string | undefined;
const decodeAge = decodeSerialAge as unknown as (input: {
  brand: string;
  model: string;
  serial: string;
  fdNumber?: string;
  equipmentType?: string;
}) => SerialDecodeResult;

export interface EquipmentCheckPanelProps {
  inspectionId?: string;
  /** The unit scope findings are keyed by; null/undefined is the common scope. */
  unitId?: string | null;
  sectionId?: string;
  itemId: string;
  itemLabel: string;
  sectionTitle?: string;
  attributes: ItemAttribute[];
  values: Record<string, ItemAttributeValue>;
  /** Custom defects already on the item, so a kept proposal shows checked. */
  customDefects: CustomDefect[];
  defectCategories?: EquipmentCategoryLike[];
  categoryColor?: Map<string, string>;
  onItemAttribute?: (itemId: string, attributeId: string, value: ItemAttributeValue) => void;
  onAddCustomDefect?: (input: { title: string; comment: string; category: string }) => void;
  /** Rewrite a kept proposal comment when a notice leaves its tier. */
  onUpdateCustomDefect?: (input: {
    id: string; title: string; comment: string; category: string; included: boolean;
  }) => void;
  onToggleCustomDefect?: (customId: string, included: boolean) => void;
}

const CHECK_TIMEOUT_MS = 10_000;

export function EquipmentCheckPanel(props: EquipmentCheckPanelProps) {
  const { attributes, values } = props;
  const recognized = useMemo(
    () => recognize(attributes, values),
    [attributes, values],
  );
  // One group per unit ("Condenser serial" + "Air handler serial" on one
  // item is two units); an ungrouped recognition is the single unit.
  const groups: RecognizedGroup[] =
    recognized.groups && recognized.groups.length > 0
      ? recognized.groups
      : [{ fields: recognized.fields, values: recognized.values }];
  const shown = groups.filter(
    (group) => group.fields.brand || group.fields.model || group.fields.serial,
  );
  if (shown.length === 0) return null;
  return (
    <section
      data-testid="equipment-check-panel"
      className="rounded-ih-card border border-ih-border px-3 py-2 space-y-2"
    >
      <h4 className="text-[11px] font-bold uppercase tracking-[0.1em] text-ih-fg-3">
        {m.editor_equipment_heading()}
      </h4>
      {shown.map((group) => (
        <EquipmentCheckGroup
          key={group.unit ?? "_unit"}
          {...props}
          group={group}
          showUnitHeading={shown.length > 1 && Boolean(group.unit)}
        />
      ))}
    </section>
  );
}

function EquipmentCheckGroup(
  props: EquipmentCheckPanelProps & { group: RecognizedGroup; showUnitHeading: boolean },
) {
  const {
    inspectionId, unitId, sectionId, itemId, itemLabel, sectionTitle,
    attributes, customDefects, defectCategories, categoryColor,
    onItemAttribute, onAddCustomDefect, onUpdateCustomDefect, onToggleCustomDefect,
    group, showUnitHeading,
  } = props;
  const dataSource = useFieldDataSource();
  const readOnly = useReadOnly();
  const resource = dataSource.resources.equipmentCheck;

  const [online, setOnline] = useState(() => dataSource.isOnline());
  useEffect(() => dataSource.onOnlineChange(setOnline), [dataSource]);

  const recognized = group;
  const itemBrand = equipmentTextValue(recognized.values.brand);
  // A brand typed in the panel (missing, or correcting the item's) feeds
  // decoding and the recall check for this session only; the attribute
  // itself is the inspector's to edit in the grid.
  const [brandOverride, setBrandOverride] = useState<string | null>(null);
  const [brandDraft, setBrandDraft] = useState("");
  const [brandFormOpen, setBrandFormOpen] = useState(false);
  const brand = brandOverride ?? itemBrand;
  const model = equipmentTextValue(recognized.values.model);
  const serial = equipmentTextValue(recognized.values.serial);
  const fdNumber = equipmentTextValue(recognized.values.fdNumber);
  const fuel = equipmentTextValue(recognized.values.fuel);
  const [typeOverride, setTypeOverride] = useState<string | undefined>(undefined);
  const equipmentType =
    typeOverride ||
    equipmentTextValue(recognized.values.equipmentType) ||
    inferType(group.unit ?? itemLabel, sectionTitle) ||
    inferType(itemLabel, sectionTitle);
  const manufactureYear =
    equipmentNumberValue(recognized.values.year) ??
    equipmentManufactureYearOf(equipmentTextValue(recognized.values.manufactureDate));
  const [pickedYear, setPickedYear] = useState<number | undefined>(undefined);

  // Age decoding is local, so its year is known before any check runs: a
  // single candidate (or the inspector's pick among candidates) feeds the
  // recall check as the manufacture year, and the panel never asks
  // "Made after …?" about a year it already decoded. A low-confidence
  // decode is not knowledge and feeds nothing.
  const decode = useMemo<SerialDecodeResult | null>(() => {
    if (!brand || (!serial && !fdNumber)) return null;
    return decodeAge({
      brand,
      model,
      serial,
      ...(fdNumber ? { fdNumber } : {}),
      ...(equipmentType ? { equipmentType } : {}),
    });
  }, [brand, model, serial, fdNumber, equipmentType]);
  const decodedYears = decode
    ? [...new Set(decode.candidates.map((c) => c.year))].sort((a, b) => a - b)
    : [];
  const decodedYear = decode && decode.confidence !== "low"
    ? (decodedYears.length === 1 ? decodedYears[0] : pickedYear)
    : undefined;
  const knownManufactureYear = manufactureYear ?? decodedYear;

  const input: EquipmentRecallInput = {
    brand,
    model,
    ...(serial ? { serial } : {}),
    ...(equipmentType ? { equipmentType } : {}),
    ...(knownManufactureYear !== undefined ? { manufactureYear: knownManufactureYear } : {}),
    ...(fuel ? { fuel } : {}),
    // Check-metadata context for publish readiness; the session key and
    // input hash deliberately ignore it (identity is brand/model/serial).
    ...(inspectionId && sectionId
      ? {
          context: {
            inspectionId,
            ...(unitId ? { unitId } : {}),
            sectionId,
            itemId,
          },
        }
      : {}),
  };
  const sessionKey = equipmentSessionKey(
    inspectionId, unitId, sectionId,
    group.unit ? `${itemId}:${group.unit}` : itemId, input,
  );

  const [localEntry, setLocalEntry] = useState<{
    key: string;
    entry: EquipmentCheckSessionEntry;
  } | null>(null);
  const entry =
    localEntry?.key === sessionKey ? localEntry.entry : readEquipmentSession(sessionKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  // Same-frame guard: two clicks in one frame meet the ref before any render
  // could show the busy state (the AiAssistPanel pattern).
  const inFlight = useRef(false);
  // Same-frame guard for the manual proposal toggle, like runCheck's.
  // Declared with the other hooks: the no-equipment-fields return below
  // must not change the hook count between items.
  const toggleLatch = useActionLatch(false);
  const runToken = useRef(0);
  const autoAddedKeys = useRef(new Set<string>());

  function storeEntry(key: string, next: EquipmentCheckSessionEntry) {
    writeEquipmentSession(key, next);
    setLocalEntry({ key, entry: next });
  }

  const result = entry?.result;
  const tier =
    result && (result.tier === "recall" || result.tier === "possible" || result.tier === "none")
      ? result.tier
      : null;
  const [madeAfter, setMadeAfter] = useState<Record<string, MadeAfterAnswer>>({});
  const [notMatch, setNotMatch] = useState<
    Record<string, "recorded" | "failed" | "busy">
  >({});
  const levelOf = (notice: EquipmentRecallNotice) => notice.level ?? tier ?? "possible";
  const findingNotices = (result?.notices ?? []).filter(
    (notice) => levelOf(notice) === "recall" || levelOf(notice) === "possible",
  );
  // A notice the inspector set aside (made after its scope, or reported
  // not-a-match) leaves its tier's proposal; the other tier is untouched.
  const activeNotices = findingNotices.filter(
    (notice) => notMatch[notice.id] !== "recorded"
      && !(levelOf(notice) === "possible" && madeAfter[notice.id] === "yes"),
  );
  const confirmedMadeByYear = findingNotices
    .filter((notice) => madeAfter[notice.id] === "no" && notice.scopeEndYear)
    .map((notice) => notice.scopeEndYear as number)
    .sort((a, b) => a - b)[0];

  type ProposalTier = "recall" | "possible" | "none";
  type ProposalState = {
    commentId?: string; commentAdded?: boolean; commentDismissed?: boolean;
  };
  const proposalStateFor = (proposalTier: ProposalTier): ProposalState =>
    entry?.proposalByTier?.[proposalTier]
    ?? (entry && proposalTier === entry.result.tier
      ? {
          ...(entry.commentId !== undefined ? { commentId: entry.commentId } : {}),
          ...(entry.commentAdded !== undefined ? { commentAdded: entry.commentAdded } : {}),
          ...(entry.commentDismissed !== undefined
            ? { commentDismissed: entry.commentDismissed }
            : {}),
        }
      : {});
  function storeProposalState(proposalTier: ProposalTier, patch: ProposalState) {
    if (!entry) return;
    const nextState = { ...proposalStateFor(proposalTier), ...patch };
    storeEntry(sessionKey, {
      ...entry,
      proposalByTier: { ...entry.proposalByTier, [proposalTier]: nextState },
      // The legacy fields mirror the result tier's proposal, so a recheck
      // that changes tier still remembers each tier's state separately.
      ...(proposalTier === entry.result.tier
        ? {
            commentId: nextState.commentId,
            commentAdded: nextState.commentAdded,
            commentDismissed: nextState.commentDismissed,
          }
        : {}),
    });
  }

  const buildTierProposal = (
    proposalTier: ProposalTier,
    notices: readonly EquipmentRecallNotice[],
  ) => (entry && result
    ? buildEquipmentComment({
        tier: proposalTier,
        brand,
        model,
        serial: serial || undefined,
        notices: proposalTier === "none" ? [] : notices,
        dataAsOf: result.dataAsOf,
        checkedDate: entry.checkedDate,
        ...(proposalTier === "possible" && confirmedMadeByYear !== undefined
          ? { confirmedMadeByYear }
          : {}),
      })
    : null);

  // One proposal per tier present: a definite recall's comment quotes only
  // definite notices, a possible recall beside it gets its own unchecked
  // comment, and setting one aside never cancels the other.
  const proposals = (["recall", "possible", "none"] as const).flatMap((proposalTier) => {
    if (!tier || !entry || !result) return [];
    const notices = activeNotices.filter((notice) => levelOf(notice) === proposalTier);
    if (proposalTier === "none" ? tier !== "none" || result.stale : notices.length === 0) {
      return [];
    }
    const proposal = buildTierProposal(proposalTier, notices);
    if (!proposal) return [];
    const state = proposalStateFor(proposalTier);
    const keptDefect = customDefects.find(
      (d) =>
        (state.commentId !== undefined && d.id === state.commentId) ||
        (d.title === proposal.title && (d.comment ?? "") === proposal.comment),
    );
    return [{
      tier: proposalTier,
      proposal,
      category: chooseEquipmentCategory(defectCategories, proposalTier),
      keptDefect,
      checked: keptDefect !== undefined && keptDefect.included !== false,
      state,
    }];
  });
  const canPropose = Boolean(onAddCustomDefect || onToggleCustomDefect);
  const recallProposal = proposals.find((p) => p.tier === "recall");

  // A confirmed recall starts checked: add its comment once, unless the
  // inspector already unchecked it or the comment is already on the item.
  useEffect(() => {
    if (!recallProposal?.category || !entry || readOnly || !onAddCustomDefect) return;
    if (!equipmentCommentPrechecked("recall")) return;
    if (recallProposal.state.commentAdded || recallProposal.state.commentDismissed) return;
    if (recallProposal.keptDefect) return;
    if (autoAddedKeys.current.has(sessionKey)) return;
    autoAddedKeys.current.add(sessionKey);
    onAddCustomDefect({
      title: recallProposal.proposal.title,
      comment: recallProposal.proposal.comment,
      category: recallProposal.category.id,
    });
    storeProposalState("recall", { commentAdded: true });
    // storeProposalState and the proposal are rebuilt each render; the
    // guards above (session entry + autoAddedKeys) make this once-only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tier, sessionKey, readOnly, onAddCustomDefect, recallProposal?.keptDefect?.id]);

  // Adopt the id of a defect this session added once it is visible, so
  // unchecking still finds it after the inspector edits its wording.
  const adoptable = proposals
    .filter((p) => p.state.commentAdded && !p.state.commentId && p.keptDefect)
    .map((p) => `${p.tier}:${p.keptDefect?.id}`)
    .join(",");
  useEffect(() => {
    for (const p of proposals) {
      if (p.state.commentAdded && !p.state.commentId && p.keptDefect) {
        storeProposalState(p.tier, { commentId: p.keptDefect.id });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adoptable, sessionKey]);

  async function runCheck(inputOverride?: EquipmentRecallInput) {
    if (inFlight.current || !resource || !brand || !model || !online || readOnly) return;
    inFlight.current = true;
    const token = ++runToken.current;
    const keyAtStart = sessionKey;
    const inputAtStart = inputOverride ?? input;
    setBusy(true);
    setError(null);
    try {
      const answer: EquipmentRecallResult = await Promise.race([
        resource.run(inputAtStart),
        new Promise<EquipmentRecallResult>((resolve) =>
          setTimeout(
            () => resolve({ ok: false, error: m.editor_equipment_check_timeout() }),
            CHECK_TIMEOUT_MS,
          ),
        ),
      ]);
      if (token !== runToken.current) return;
      if (answer.ok) {
        // Cached under the inputs it answered for: if the nameplate changed
        // mid-flight, the conclusion does not show against the new equipment.
        // A same-tier re-check keeps the proposal state; a tier change
        // starts a fresh proposal (see recheckedEquipmentSessionEntry),
        // and a confirmed recall may auto-add again for the new tier.
        const previous = readEquipmentSession(keyAtStart);
        if (previous && previous.result.tier !== answer.tier) {
          autoAddedKeys.current.delete(keyAtStart);
        }
        storeEntry(
          keyAtStart,
          recheckedEquipmentSessionEntry(previous, answer, equipmentToday()),
        );
      } else {
        setError({ key: keyAtStart, message: answer.error || m.editor_equipment_check_failed() });
      }
    } catch (err) {
      if (token === runToken.current) {
        setError({
          key: keyAtStart,
          message: err instanceof Error && err.message ? err.message : m.editor_equipment_check_failed(),
        });
      }
    } finally {
      if (token === runToken.current) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }

  // Two clicks in one frame meet the latch before customDefects can
  // reflect the first add, so the comment is added once, not twice.
  function toggleProposal(proposalTier: ProposalTier, checked: boolean) {
    toggleLatch(() => applyProposalToggle(proposalTier, checked));
  }

  function applyProposalToggle(proposalTier: ProposalTier, checked: boolean) {
    const current = proposals.find((p) => p.tier === proposalTier);
    if (!current?.category || !entry || readOnly) return;
    if (checked) {
      if (current.keptDefect) onToggleCustomDefect?.(current.keptDefect.id, true);
      else {
        onAddCustomDefect?.({
          title: current.proposal.title,
          comment: current.proposal.comment,
          category: current.category.id,
        });
      }
      storeProposalState(proposalTier, {
        commentAdded: true,
        commentDismissed: false,
        ...(current.keptDefect ? { commentId: current.keptDefect.id } : {}),
      });
    } else {
      if (current.keptDefect) onToggleCustomDefect?.(current.keptDefect.id, false);
      storeProposalState(proposalTier, {
        commentDismissed: true,
        ...(current.keptDefect ? { commentId: current.keptDefect.id } : {}),
      });
    }
  }

  /**
   * A notice leaving a tier (not-a-match, made-after-yes) or joining its
   * wording (made-after-no) must reach the comment already on the item:
   * toggle that tier's comment off when nothing of the tier remains, or
   * rewrite it without the notice — only when its wording is still the
   * proposal's own, never over the inspector's edits. Other tiers' comments
   * are not touched.
   */
  function syncTierComment(
    proposalTier: ProposalTier,
    remaining: readonly EquipmentRecallNotice[],
    confirmedYear?: number,
  ) {
    const current = proposals.find((p) => p.tier === proposalTier);
    if (!current?.checked || !current.keptDefect || readOnly) return;
    if (remaining.length === 0) {
      applyProposalToggle(proposalTier, false);
      return;
    }
    if (!onUpdateCustomDefect || !entry || !result) return;
    if ((current.keptDefect.comment ?? "") !== current.proposal.comment) return;
    const next = buildEquipmentComment({
      tier: proposalTier,
      brand,
      model,
      serial: serial || undefined,
      notices: remaining,
      dataAsOf: result.dataAsOf,
      checkedDate: entry.checkedDate,
      ...(proposalTier === "possible" && confirmedYear !== undefined
        ? { confirmedMadeByYear: confirmedYear }
        : {}),
    });
    if (next.comment === current.proposal.comment) return;
    onUpdateCustomDefect({
      id: current.keptDefect.id,
      title: next.title,
      comment: next.comment,
      category: current.keptDefect.category,
      included: true,
    });
  }

  const candidateYears = decodedYears;
  const manufactureDateField = recognized.fields.manufactureDate;
  const yearField = recognized.fields.year;
  const ageField = recognized.fields.age;
  // The manufacture date keeps the month, so it is the first landing
  // spot; year and age keep only the year.
  const targetField = manufactureDateField ?? yearField ?? ageField;
  const currentYear = new Date().getFullYear();
  const recordedYear =
    manufactureYear ??
    (equipmentNumberValue(recognized.values.age) !== undefined
      ? currentYear - (equipmentNumberValue(recognized.values.age) as number)
      : undefined);
  // Typical-lifespan reference beside the age: a planning range with its
  // disclaimer, never a rating input. The recorded type may be free text
  // ("Water heater"), so it is inferred/normalized to the category keys.
  const lifespan = lifespanReference({
    equipmentType: equipmentType
      ? inferEquipmentType(equipmentType)
        ?? equipmentType.toLowerCase().replace(/[\s-]+/g, "_")
      : undefined,
    manufactureYear: recordedYear,
    asOfYear: currentYear,
  });
  const useYear = (year: number) => {
    if (candidateYears.length > 1) setPickedYear(year);
    const id = equipmentFieldId(targetField);
    if (!id || !onItemAttribute || readOnly) return;
    if (manufactureDateField) {
      const candidate = decode?.candidates.find((c) => c.year === year) ?? { year };
      onItemAttribute(
        itemId,
        id,
        equipmentManufactureDateValue(
          candidate,
          equipmentFieldType(targetField, attributes),
        ),
      );
      return;
    }
    const value = yearField ? year : currentYear - year;
    onItemAttribute(
      itemId,
      id,
      equipmentFieldType(targetField, attributes) === "number" ? value : String(value),
    );
  };
  const canUseYear = Boolean(targetField && onItemAttribute && !readOnly);
  const monthNotStored = Boolean(
    !manufactureDateField && (yearField || ageField),
  );

  async function reportNotMatch(notice: EquipmentRecallNotice) {
    if (!resource?.reportNotMatch || notMatch[notice.id] === "busy") return;
    setNotMatch((prev) => ({ ...prev, [notice.id]: "busy" }));
    const recorded = await resource.reportNotMatch({
      noticeId: notice.id,
      brand,
      model,
      ...(serial ? { serial } : {}),
    }).catch(() => false);
    setNotMatch((prev) => ({
      ...prev,
      [notice.id]: recorded ? "recorded" : "failed",
    }));
    // A notice reported as not a match must not stay in the report
    // through its tier's proposal — and only that tier's: a definite
    // recall beside it keeps its comment exactly as it was.
    if (recorded) {
      const noticeTier = levelOf(notice) === "recall" ? "recall" : "possible";
      syncTierComment(
        noticeTier,
        activeNotices.filter((n) => n.id !== notice.id && levelOf(n) === noticeTier),
        confirmedMadeByYear,
      );
    }
  }

  function answerMadeAfter(notice: EquipmentRecallNotice, answer: MadeAfterAnswer) {
    setMadeAfter((prev) => ({ ...prev, [notice.id]: answer }));
    const remaining = activeNotices.filter(
      (n) => n.id !== notice.id && levelOf(n) === "possible",
    );
    if (answer === "yes") {
      syncTierComment("possible", remaining, confirmedMadeByYear);
    } else if (answer === "no" && notice.scopeEndYear) {
      const confirmed = [confirmedMadeByYear, notice.scopeEndYear]
        .filter((y): y is number => y !== undefined)
        .sort((a, b) => a - b)[0];
      syncTierComment(
        "possible",
        activeNotices.filter((n) => levelOf(n) === "possible"),
        confirmed,
      );
    }
  }

  function setEquipmentType(type: string) {
    setTypeOverride(type);
    void runCheck({ ...input, equipmentType: type });
  }

  const missingHint = !brand && !model
    ? m.editor_equipment_needs_brand_model()
    : !brand
      ? m.editor_equipment_needs_brand()
      : !model
        ? m.editor_equipment_needs_model()
        : null;
  const shownError = error?.key === sessionKey ? error.message : null;

  const brandForm = !readOnly && (brandFormOpen || !brand) && (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const entered = brandDraft.trim();
        if (!entered) return;
        setBrandOverride(entered);
        setBrandFormOpen(false);
      }}
    >
      <label className="space-y-0.5 text-[12px] text-ih-fg-3">
        <span className="block">{m.editor_equipment_brand_label()}</span>
        <input
          value={brandDraft}
          onChange={(event) => setBrandDraft(event.target.value)}
          className="min-h-11 rounded border border-ih-border bg-ih-bg-app px-2 text-[16px] text-ih-fg-1"
        />
      </label>
      <Button type="submit" variant="secondary" size="sm" className="min-h-11">
        {m.editor_equipment_use_brand()}
      </Button>
    </form>
  );

  return (
    <div className="space-y-2">
      {showUnitHeading && (
        <h5 className="text-[12px] font-bold text-ih-fg-2">{group.unit}</h5>
      )}
      {/* Brand provenance: where the checked brand came from, and a way
          to correct it without leaving the panel. */}
      {brand && (
        <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-ih-fg-3">
          <span>
            {brandOverride
              ? m.editor_equipment_brand_you_entered({ brand })
              : m.editor_equipment_brand_from_item({ brand })}
          </span>
          {!readOnly && !brandFormOpen && (
            <Button
              variant="link"
              size="sm"
              onClick={() => {
                setBrandDraft(brand);
                setBrandFormOpen(true);
              }}
              className="h-auto min-h-11 px-0 py-0 text-[12px]"
            >
              {m.editor_equipment_change_brand()}
            </Button>
          )}
          {!readOnly && brandOverride && itemBrand && (
            <Button
              variant="link"
              size="sm"
              onClick={() => setBrandOverride(null)}
              className="h-auto min-h-11 px-0 py-0 text-[12px]"
            >
              {m.editor_equipment_use_item_brand()}
            </Button>
          )}
        </p>
      )}
      {brandForm}
      {/* Age decoding: local, so it answers offline. */}
      <EquipmentAgeView decode={decode} candidateYears={candidateYears} recordedYear={recordedYear} canUseYear={canUseYear} onUseYear={useYear} brandMissing={!brand} serialPresent={Boolean(serial || fdNumber)} pickedYear={pickedYear} monthNotStored={monthNotStored} />
      {lifespan && (
        <p data-testid="equipment-lifespan" className="text-[12px] text-ih-fg-3">
          {lifespan.label}
        </p>
      )}
      {/* Recall check: a host resource, so it needs a connection. */}
      {resource && !readOnly && missingHint && (
        <div className="space-y-0.5">
          <p className="text-[12px] text-ih-fg-3">{missingHint}</p>
          {!brand && (
            <p className="text-[12px] text-ih-fg-3">
              {m.editor_equipment_needs_brand_why()}
            </p>
          )}
        </div>
      )}
      {resource && !readOnly && !missingHint && (
        <div className="space-y-1">
          <Button
            variant="secondary"
            size="sm"
            pending={busy}
            disabled={!online}
            onClick={() => void runCheck()}
            className="min-h-11 w-full sm:w-auto"
          >
            {busy
              ? m.editor_equipment_checking_recalls()
              : entry
                ? m.editor_equipment_check_again()
                : m.editor_equipment_check_recalls()}
          </Button>
          {!online && (
            <p className="text-[12px] text-ih-fg-3">{m.editor_equipment_needs_connection()}</p>
          )}
        </div>
      )}
      {shownError && (
        <p className="flex flex-wrap items-center gap-x-2 text-[12px] font-bold text-ih-bad-fg">
          <span>{shownError}</span>
          <Button
            variant="link"
            size="sm"
            onClick={() => void runCheck()}
            className="h-auto min-h-11 px-0 py-0 text-[12px]"
          >
            {m.editor_equipment_retry()}
          </Button>
        </p>
      )}

      {result && (
        <EquipmentResultView
          result={result}
          tier={tier}
          proposals={proposals}
          categoryColor={categoryColor}
          canPropose={canPropose}
          readOnly={readOnly}
          openUrl={dataSource.openUrl}
          onToggleProposal={toggleProposal}
          brand={brand}
          manufactureYearKnown={knownManufactureYear !== undefined}
          madeAfter={madeAfter}
          onMadeAfter={answerMadeAfter}
          notMatch={notMatch}
          onNotMatch={resource?.reportNotMatch ? reportNotMatch : undefined}
          onSetType={resource && online ? setEquipmentType : undefined}
        />
      )}
    </div>
  );
}
