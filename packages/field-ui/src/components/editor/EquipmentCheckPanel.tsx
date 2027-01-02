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
    onItemAttribute, onAddCustomDefect, onToggleCustomDefect,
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

  const input: EquipmentRecallInput = {
    brand,
    model,
    ...(serial ? { serial } : {}),
    ...(equipmentType ? { equipmentType } : {}),
    ...(manufactureYear !== undefined ? { manufactureYear } : {}),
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

  const result = entry?.result;
  const tier =
    result && (result.tier === "recall" || result.tier === "possible" || result.tier === "none")
      ? result.tier
      : null;
  const [madeAfter, setMadeAfter] = useState<Record<string, MadeAfterAnswer>>({});
  const [notMatch, setNotMatch] = useState<
    Record<string, "recorded" | "failed" | "busy">
  >({});
  const [pickedYear, setPickedYear] = useState<number | undefined>(undefined);
  const findingNotices = (result?.notices ?? []).filter(
    (notice) => notice.level === undefined
      ? tier === "recall" || tier === "possible"
      : notice.level === "recall" || notice.level === "possible",
  );
  const activeNotices = findingNotices.filter(
    (notice) => !(notice.level === "possible" && madeAfter[notice.id] === "yes"),
  );
  const confirmedMadeByYear = findingNotices
    .filter((notice) => madeAfter[notice.id] === "no" && notice.scopeEndYear)
    .map((notice) => notice.scopeEndYear as number)
    .sort((a, b) => a - b)[0];
  const proposal =
    tier && entry && result && !(tier === "none" && result.stale) &&
    !(tier === "possible" && activeNotices.length === 0)
      ? buildEquipmentComment({
          tier,
          brand,
          model,
          serial: serial || undefined,
          notices: tier === "none" ? [] : activeNotices,
          dataAsOf: result.dataAsOf,
          checkedDate: entry.checkedDate,
          ...(confirmedMadeByYear !== undefined ? { confirmedMadeByYear } : {}),
        })
      : null;
  const category = tier ? chooseEquipmentCategory(defectCategories, tier) : null;
  const keptDefect = proposal
    ? customDefects.find(
        (d) =>
          (entry?.commentId !== undefined && d.id === entry.commentId) ||
          (d.title === proposal.title && (d.comment ?? "") === proposal.comment),
      )
    : undefined;
  const proposalChecked = keptDefect !== undefined && keptDefect.included !== false;
  const canPropose = Boolean(onAddCustomDefect || onToggleCustomDefect);

  // A confirmed recall starts checked: add its comment once, unless the
  // inspector already unchecked it or the comment is already on the item.
  useEffect(() => {
    if (!tier || !proposal || !category || !entry || readOnly || !onAddCustomDefect) return;
    if (!equipmentCommentPrechecked(tier)) return;
    if (entry.commentAdded || entry.commentDismissed || keptDefect) return;
    if (autoAddedKeys.current.has(sessionKey)) return;
    autoAddedKeys.current.add(sessionKey);
    onAddCustomDefect({ title: proposal.title, comment: proposal.comment, category: category.id });
    storeEntry(sessionKey, { ...entry, commentAdded: true });
    // storeEntry and the proposal are rebuilt each render; the guards above
    // (session entry + autoAddedKeys) are what make this once-only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tier, sessionKey, readOnly, onAddCustomDefect, keptDefect?.id]);

  // Adopt the id of the defect this session added once it is visible, so
  // unchecking still finds it after the inspector edits its wording.
  useEffect(() => {
    if (!entry?.commentAdded || entry.commentId || !keptDefect) return;
    storeEntry(sessionKey, { ...entry, commentId: keptDefect.id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry?.commentAdded, entry?.commentId, keptDefect?.id, sessionKey]);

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
  function toggleProposal(checked: boolean) {
    toggleLatch(() => applyProposalToggle(checked));
  }

  function applyProposalToggle(checked: boolean) {
    if (!proposal || !category || !entry || readOnly) return;
    if (checked) {
      if (keptDefect) onToggleCustomDefect?.(keptDefect.id, true);
      else onAddCustomDefect?.({ title: proposal.title, comment: proposal.comment, category: category.id });
      storeEntry(sessionKey, {
        ...entry,
        commentAdded: true,
        commentDismissed: false,
        ...(keptDefect ? { commentId: keptDefect.id } : {}),
      });
    } else {
      if (keptDefect) onToggleCustomDefect?.(keptDefect.id, false);
      storeEntry(sessionKey, {
        ...entry,
        commentDismissed: true,
        ...(keptDefect ? { commentId: keptDefect.id } : {}),
      });
    }
  }

  const candidateYears = decode
    ? [...new Set(decode.candidates.map((c) => c.year))].sort((a, b) => a - b)
    : [];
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
    // through the pre-checked proposal.
    if (recorded && proposalChecked) applyProposalToggle(false);
  }

  function answerMadeAfter(notice: EquipmentRecallNotice, answer: MadeAfterAnswer) {
    setMadeAfter((prev) => ({ ...prev, [notice.id]: answer }));
    if (answer === "yes") {
      const remaining = activeNotices.filter((n) => n.id !== notice.id);
      if (remaining.length === 0 && proposalChecked) applyProposalToggle(false);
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
          proposal={proposal}
          category={category}
          categoryColor={categoryColor}
          proposalChecked={proposalChecked}
          canPropose={canPropose}
          readOnly={readOnly}
          openUrl={dataSource.openUrl}
          onToggleProposal={toggleProposal}
          brand={brand}
          manufactureYearKnown={manufactureYear !== undefined}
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
