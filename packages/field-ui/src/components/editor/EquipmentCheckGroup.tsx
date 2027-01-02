/**
 * One recognised unit's equipment check: brand correction, age decode,
 * the recall check run, and the result slab. The panel above it groups
 * units; proposal state lives in `useEquipmentProposals`, decoding in
 * `useEquipmentAge`. Split from `EquipmentCheckPanel.tsx` for the size
 * ratchet.
 */
import { useEffect, useRef, useState } from "react";
import { Button, useActionLatch } from "@core/shared-ui";
import { useFieldDataSource } from "../../context";
import { useReadOnly } from "../../read-only";
import type {
  EquipmentRecallInput, EquipmentRecallNotice, EquipmentRecallResult,
} from "../../data-source-types";
import {
  equipmentManufactureYearOf, equipmentNumberValue, equipmentSessionKey,
  equipmentTextValue, equipmentToday, readEquipmentSession,
  recheckedEquipmentSessionEntry, writeEquipmentSession,
  type EquipmentCheckSessionEntry,
} from "./equipment-check-logic";
import { EquipmentAgeView, EquipmentResultView, type MadeAfterAnswer } from "./EquipmentCheckViews";
import {
  inferType, type EquipmentCheckPanelProps, type RecognizedGroup,
} from "./equipment-check-types";
import { buildEquipmentRecallInput } from "./equipment-check-input";
import { useEquipmentAge } from "./useEquipmentAge";
import { useEquipmentProposals } from "./useEquipmentProposals";
import { m } from "../../i18n";

const CHECK_TIMEOUT_MS = 10_000;
export function EquipmentCheckGroup(
  props: EquipmentCheckPanelProps & { group: RecognizedGroup; showUnitHeading: boolean },
) {
  const {
    inspectionId, reportId, unitId, sectionId, itemId, itemLabel, sectionTitle,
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
  const {
    decode, candidateYears, recordedYear, canUseYear, useYear,
    monthNotStored, lifespan, knownManufactureYear, pickedYear,
  } = useEquipmentAge({
    brand, model, serial, fdNumber, equipmentType, manufactureYear,
    recognized, attributes, itemId, onItemAttribute, readOnly,
  });

  const input = buildEquipmentRecallInput({
    brand, model, serial, equipmentType,
    manufactureYear: knownManufactureYear, fuel,
    inspectionId, reportId, unitId, sectionId, itemId,
    groupUnit: group.unit,
  });
  const sessionKey = equipmentSessionKey(
    inspectionId, unitId, sectionId,
    group.unit ? `${itemId}:${group.unit}` : itemId, input, reportId,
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
  // Answers are session-scoped (equipment identity + input): an answer for
  // one unit must not hide the notice for another. Setters capture the key
  // at call time, so async completions land in their starting session.
  // Answers are stored per session key: a stale async setter captured
  // for one session updates only that session's answers and can never
  // clear the current session's.
  const [answersByKey, setAnswersByKey] = useState<Record<string, {
    madeAfter: Record<string, MadeAfterAnswer>;
    notMatch: Record<string, "recorded" | "failed" | "busy">;
  }>>({});
  const madeAfter = answersByKey[sessionKey]?.madeAfter ?? {};
  const notMatch = answersByKey[sessionKey]?.notMatch ?? {};
  const setMadeAfter = (
    update: (prev: Record<string, MadeAfterAnswer>) => Record<string, MadeAfterAnswer>,
  ) => {
    const key = sessionKey;
    setAnswersByKey((prev) => ({
      ...prev,
      [key]: {
        madeAfter: update(prev[key]?.madeAfter ?? {}),
        notMatch: prev[key]?.notMatch ?? {},
      },
    }));
  };
  const setNotMatch = (
    update: (
      prev: Record<string, "recorded" | "failed" | "busy">,
    ) => Record<string, "recorded" | "failed" | "busy">,
  ) => {
    const key = sessionKey;
    setAnswersByKey((prev) => ({
      ...prev,
      [key]: {
        madeAfter: prev[key]?.madeAfter ?? {},
        notMatch: update(prev[key]?.notMatch ?? {}),
      },
    }));
  };
  // A legacy result without per-notice levels: a quiet tier's notices are
  // quiet, not possible findings.
  const levelOf = (notice: EquipmentRecallNotice) =>
    notice.level ?? (result?.tier === "quiet" ? "quiet" : tier ?? "possible");
  const findingNotices = (result?.notices ?? []).filter(
    (notice) => levelOf(notice) === "recall" || levelOf(notice) === "possible",
  );
  // A notice the inspector set aside (made after its scope, or reported
  // not-a-match) leaves its tier's proposal; the other tier is untouched.
  const activeNotices = findingNotices.filter(
    (notice) => notMatch[notice.id] !== "recorded"
      // A serial inside the notice's scope is positive evidence; a
      // made-after answer does not dismiss that notice.
      && !(levelOf(notice) === "possible" && madeAfter[notice.id] === "yes"
        && !notice.serialInScope),
  );
  const confirmedMadeByYear = findingNotices
    .filter((notice) => madeAfter[notice.id] === "no" && notice.scopeEndYear)
    .map((notice) => notice.scopeEndYear as number)
    .sort((a, b) => a - b)[0];

  const {
    proposals, canPropose, toggleProposal,
    reportNotMatch, answerMadeAfter,
  } = useEquipmentProposals({
    entry, result, tier, activeNotices, levelOf, brand, model, serial,
    confirmedMadeByYear, customDefects, defectCategories, readOnly,
    sessionKey, storeEntry, autoAddedKeys, toggleLatch,
    onAddCustomDefect, onUpdateCustomDefect, onToggleCustomDefect,
    resource, notMatch, setNotMatch, setMadeAfter,
  });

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

  function setEquipmentType(type: string) {
    // While a check is in flight the displayed result answers for the
    // old type; changing the type now would present it as the new
    // type's conclusion. The picker re-arms when the check lands.
    if (inFlight.current) return;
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

  // Not a <form>: applying a typed brand is synchronous local state, so
  // there is no submission to guard against double-posting. Enter in the
  // input applies it, like the button.
  const applyBrandDraft = () => {
    const entered = brandDraft.trim();
    if (!entered) return;
    setBrandOverride(entered);
    setBrandFormOpen(false);
  };
  const brandForm = !readOnly && (brandFormOpen || !brand) && (
    <div className="flex flex-wrap items-end gap-2">
      <label className="space-y-0.5 text-[12px] text-ih-fg-3">
        <span className="block">{m.editor_equipment_brand_label()}</span>
        <input
          value={brandDraft}
          onChange={(event) => setBrandDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              applyBrandDraft();
            }
          }}
          className="min-h-11 rounded border border-ih-border bg-ih-bg-app px-2 text-[16px] text-ih-fg-1"
        />
      </label>
      <Button variant="secondary" size="sm" className="min-h-11" onClick={applyBrandDraft}>
        {m.editor_equipment_use_brand()}
      </Button>
    </div>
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
          onSetType={resource && online && !busy ? setEquipmentType : undefined}
        />
      )}
    </div>
  );
}
