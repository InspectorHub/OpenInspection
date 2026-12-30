import { useEffect, useMemo, useRef, useState } from "react";
import { Button, useActionLatch } from "@core/shared-ui";
import { useFieldDataSource } from "../../context";
import { useReadOnly } from "../../read-only";
import type { EquipmentRecallInput, EquipmentRecallResult } from "../../data-source-types";
import type { ItemAttribute } from "../../shared/types";
import type { CustomDefect } from "../../shared/custom-defects";
import { recognizeEquipmentAttributes, inferEquipmentType } from "../../shared/equipment-attributes";
import { decodeSerialAge } from "../../shared/serial-decode";
import type { ItemAttributeValue } from "./ItemAttributesPanel";
import {
  buildEquipmentComment,
  chooseEquipmentCategory,
  equipmentCommentPrechecked,
  equipmentFieldId,
  equipmentFieldType,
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
import { EquipmentAgeView, EquipmentResultView } from "./EquipmentCheckViews";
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
  | "fdNumber"
  | "fuel"
  | "equipmentType";

interface RecognizedEquipment {
  fields: Partial<Record<EquipmentFieldKey, ItemAttribute | string>>;
  values: Partial<Record<EquipmentFieldKey, string | number | null | undefined>>;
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
  const {
    inspectionId, unitId, sectionId, itemId, itemLabel, sectionTitle,
    attributes, values, customDefects, defectCategories, categoryColor,
    onItemAttribute, onAddCustomDefect, onToggleCustomDefect,
  } = props;
  const dataSource = useFieldDataSource();
  const readOnly = useReadOnly();
  const resource = dataSource.resources.equipmentCheck;

  const [online, setOnline] = useState(() => dataSource.isOnline());
  useEffect(() => dataSource.onOnlineChange(setOnline), [dataSource]);

  const recognized = useMemo(
    () => recognize(attributes, values),
    [attributes, values],
  );
  const brand = equipmentTextValue(recognized.values.brand);
  const model = equipmentTextValue(recognized.values.model);
  const serial = equipmentTextValue(recognized.values.serial);
  const fdNumber = equipmentTextValue(recognized.values.fdNumber);
  const equipmentType =
    equipmentTextValue(recognized.values.equipmentType) || inferType(itemLabel, sectionTitle);
  const manufactureYear = equipmentNumberValue(recognized.values.year);

  const input: EquipmentRecallInput = {
    brand,
    model,
    ...(serial ? { serial } : {}),
    ...(equipmentType ? { equipmentType } : {}),
    ...(manufactureYear !== undefined ? { manufactureYear } : {}),
  };
  const sessionKey = equipmentSessionKey(inspectionId, unitId, sectionId, itemId, input);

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
  const proposal =
    tier && entry && !(tier === "none" && result?.stale)
      ? buildEquipmentComment({
          tier,
          brand,
          model,
          serial: serial || undefined,
          notices: result?.notices ?? [],
          dataAsOf: result?.dataAsOf ?? null,
          checkedDate: entry.checkedDate,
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

  const hasEquipmentFields = Boolean(
    recognized.fields.brand || recognized.fields.model || recognized.fields.serial,
  );
  if (!hasEquipmentFields) return null;

  async function runCheck() {
    if (inFlight.current || !resource || !brand || !model || !online || readOnly) return;
    inFlight.current = true;
    const token = ++runToken.current;
    const keyAtStart = sessionKey;
    const inputAtStart = input;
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
  const yearField = recognized.fields.year;
  const ageField = recognized.fields.age;
  const targetField = yearField ?? ageField;
  const currentYear = new Date().getFullYear();
  const recordedYear =
    manufactureYear ??
    (equipmentNumberValue(recognized.values.age) !== undefined
      ? currentYear - (equipmentNumberValue(recognized.values.age) as number)
      : undefined);
  const useYear = (year: number) => {
    const id = equipmentFieldId(targetField);
    if (!id || !onItemAttribute || readOnly) return;
    const value = yearField ? year : currentYear - year;
    onItemAttribute(
      itemId,
      id,
      equipmentFieldType(targetField, attributes) === "number" ? value : String(value),
    );
  };
  const canUseYear = Boolean(targetField && onItemAttribute && !readOnly);

  const missingHint = !brand && !model
    ? m.editor_equipment_needs_brand_model()
    : !brand
      ? m.editor_equipment_needs_brand()
      : !model
        ? m.editor_equipment_needs_model()
        : null;
  const shownError = error?.key === sessionKey ? error.message : null;

  return (
    <section
      data-testid="equipment-check-panel"
      className="rounded-ih-card border border-ih-border px-3 py-2 space-y-2"
    >
      <h4 className="text-[11px] font-bold uppercase tracking-[0.1em] text-ih-fg-3">
        {m.editor_equipment_heading()}
      </h4>

      {/* Age decoding: local, so it answers offline. */}
      <EquipmentAgeView decode={decode} candidateYears={candidateYears} recordedYear={recordedYear} canUseYear={canUseYear} onUseYear={useYear} brandMissing={!brand} serialPresent={Boolean(serial || fdNumber)} />
      {/* Recall check: a host resource, so it needs a connection. */}
      {resource && !readOnly && missingHint && (
        <p className="text-[12px] text-ih-fg-3">{missingHint}</p>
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

      {result && <EquipmentResultView result={result} tier={tier} proposal={proposal} category={category} categoryColor={categoryColor} proposalChecked={proposalChecked} canPropose={canPropose} readOnly={readOnly} openUrl={dataSource.openUrl} onToggleProposal={toggleProposal} />}
    </section>
  );
}
