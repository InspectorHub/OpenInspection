import { useEffect, useMemo, useState } from "react";
import type { AddressSelection } from "~/routes/resources/places";
import type { AgentResult } from "./wizard-types";
import {
  clearWizardDraft,
  isWizardDraftEmpty,
  loadWizardDraft,
  saveWizardDraft,
  type WizardDraftState,
} from "~/lib/wizard-draft";

// Re-exported for the wizard: it types the draft the hook offers back.
export type { WizardDraftState };

/**
 * #510 — the wizard's local draft, split out of ../NewInspectionWizard.tsx
 * so that file stays under the large-file ceiling.
 *
 * All wizard state used to be local and reset on close, so an interrupted
 * booking — a call, a dead battery, navigating away — meant retyping. The
 * in-progress booking is persisted to localStorage (debounced, while it is
 * being filled) under one key, and offered back on open.
 *
 * The hook owns the offer and the save; the wizard owns the form state and
 * passes an `applyDraft` that writes a resumed draft back into it.
 */

/** Every field a draft carries, as the wizard holds it. */
export interface WizardDraftInput {
  stepIdx: number;
  propertyType: string;
  address: string;
  addressSel: AddressSelection | null;
  templateId: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  pickedClientId: string | null;
  selectedAgent: AgentResult | null;
  newAgentMode: boolean;
  newAgentName: string;
  newAgentEmail: string;
  serviceIds: Set<string>;
  priceOverrides: Map<string, number>;
  date: string;
  time: string;
  soloMode: boolean;
  inspectorId: string;
}

export function useWizardDraft(
  open: boolean,
  input: WizardDraftInput,
  applyDraft: (draft: WizardDraftState) => void,
) {
  // A saved draft from an interrupted booking, offered on open until the
  // inspector resumes it or starts fresh. Null when there is no draft.
  const [draftOffer, setDraftOffer] = useState<WizardDraftState | null>(null);

  // The in-progress booking as a restorable draft, rebuilt whenever a field
  // changes. Memoized so the save timer below is not reset by every render;
  // an untouched wizard saves nothing at all.
  const draftState = useMemo<Omit<WizardDraftState, "version" | "savedAt">>(
    () => ({
      stepIdx: input.stepIdx,
      propertyType: input.propertyType,
      address: input.address,
      addressSel: input.addressSel,
      templateId: input.templateId,
      clientName: input.clientName,
      clientEmail: input.clientEmail,
      clientPhone: input.clientPhone,
      pickedClientId: input.pickedClientId,
      selectedAgent: input.selectedAgent,
      newAgentMode: input.newAgentMode,
      newAgentName: input.newAgentName,
      newAgentEmail: input.newAgentEmail,
      serviceIds: [...input.serviceIds],
      priceOverrides: [...input.priceOverrides],
      date: input.date,
      time: input.time,
      soloMode: input.soloMode,
      inspectorId: input.inspectorId,
    }),
    [input.stepIdx, input.propertyType, input.address, input.addressSel, input.templateId,
      input.clientName, input.clientEmail, input.clientPhone, input.pickedClientId,
      input.selectedAgent, input.newAgentMode, input.newAgentName, input.newAgentEmail,
      input.serviceIds, input.priceOverrides, input.date, input.time, input.soloMode,
      input.inspectorId],
  );

  useEffect(() => {
    if (!open) {
      setDraftOffer(null);
      return;
    }
    // The wizard's state is fresh on open (reset on close), so a draft can
    // only be an earlier booking.
    setDraftOffer(loadWizardDraft());
  }, [open ]);

  useEffect(() => {
    if (!open || isWizardDraftEmpty(draftState)) return;
    const t = setTimeout(() => saveWizardDraft(draftState), 500);
    return () => clearTimeout(t);
  }, [open, draftState]);

  /** Put the offered draft back into the form, where it was left. */
  function resumeDraft() {
    const d = draftOffer;
    if (!d) return;
    applyDraft(d);
    setDraftOffer(null);
  }

  /** Drop the saved draft and start with an empty form. */
  function discardDraft() {
    clearWizardDraft();
    setDraftOffer(null);
  }

  return { draftOffer, resumeDraft, discardDraft };
}
