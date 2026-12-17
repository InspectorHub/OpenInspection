import type { AddressSelection, AgentResult } from "./wizard-types";

/**
 * Local draft for the new-inspection wizard (#510).
 *
 * All wizard state used to be local and reset on close, so an interrupted
 * booking — a call, a dead battery, navigating away — meant retyping. The
 * in-progress booking is persisted to localStorage (debounced, by the
 * wizard) under one key, and the wizard offers to resume it on open.
 *
 * One draft, keyed by a draft id: a wizard is one booking at a time, and a
 * second booking replaces the first rather than piling up stale ones. The
 * stored shape carries its own version + saved time so an old or foreign
 * payload is refused instead of restored into the form.
 *
 * Pure storage helpers — no React — so the round-trip, expiry and shape
 * rules are unit-testable without rendering the wizard.
 */

/** One draft at a time; the id is the key. */
export const WIZARD_DRAFT_KEY = "openinspection:new-inspection-draft:v1";
const WIZARD_DRAFT_VERSION = 1;
/**
 * A booking a week old is a stale booking: the date has usually passed and
 * the people may have changed. Older drafts are dropped on read, not offered.
 */
export const WIZARD_DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface WizardDraftState {
  version: number;
  savedAt: number;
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
  serviceIds: string[];
  priceOverrides: Array<[string, number]>;
  date: string;
  time: string;
  soloMode: boolean;
  inspectorId: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

/** The fields a restore cannot run without, in the right shapes. */
function hasDraftShape(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const d = value as Record<string, unknown>;
  return (
    d.version === WIZARD_DRAFT_VERSION &&
    typeof d.savedAt === "number" &&
    Number.isFinite(d.savedAt) &&
    typeof d.stepIdx === "number" &&
    typeof d.address === "string" &&
    typeof d.templateId === "string" &&
    typeof d.date === "string" &&
    DATE_RE.test(d.date) &&
    typeof d.time === "string" &&
    Array.isArray(d.serviceIds) &&
    d.serviceIds.every((id) => typeof id === "string") &&
    Array.isArray(d.priceOverrides) &&
    d.priceOverrides.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        typeof p[0] === "string" &&
        typeof p[1] === "number",
    )
  );
}

/** Fill every optional field from a shape-checked payload. */
function normalizeDraft(d: Record<string, unknown>): WizardDraftState {
  const addressSel = d.addressSel;
  return {
    version: WIZARD_DRAFT_VERSION,
    savedAt: d.savedAt as number,
    stepIdx: Math.max(0, Math.floor(d.stepIdx as number)),
    propertyType: asString(d.propertyType, "single_family"),
    address: d.address as string,
    addressSel:
      typeof addressSel === "object" && addressSel !== null
        ? (addressSel as AddressSelection)
        : null,
    templateId: d.templateId as string,
    clientName: asString(d.clientName),
    clientEmail: asString(d.clientEmail),
    clientPhone: asString(d.clientPhone),
    pickedClientId: typeof d.pickedClientId === "string" ? d.pickedClientId : null,
    selectedAgent:
      typeof d.selectedAgent === "object" && d.selectedAgent !== null
        ? (d.selectedAgent as AgentResult)
        : null,
    newAgentMode: d.newAgentMode === true,
    newAgentName: asString(d.newAgentName),
    newAgentEmail: asString(d.newAgentEmail),
    serviceIds: [...(d.serviceIds as string[])],
    priceOverrides: (d.priceOverrides as Array<[string, number]>).map(([id, cents]) => [id, cents] as [string, number]),
    date: d.date as string,
    time: d.time as string,
    soloMode: d.soloMode !== false,
    inspectorId: asString(d.inspectorId),
  };
}

/**
 * Read the saved draft, or null when there is none, it is stale, or it is
 * not a draft this code wrote. Never throws: storage can be unavailable or
 * the payload hand-edited, and neither may break opening the wizard.
 */
export function loadWizardDraft(): WizardDraftState | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(WIZARD_DRAFT_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!hasDraftShape(parsed)) return null;
    if (Date.now() - (parsed.savedAt as number) > WIZARD_DRAFT_MAX_AGE_MS) {
      localStorage.removeItem(WIZARD_DRAFT_KEY);
      return null;
    }
    return normalizeDraft(parsed);
  } catch {
    return null;
  }
}

/** Persist the in-progress booking. Stamps version + time; never throws. */
export function saveWizardDraft(
  draft: Omit<WizardDraftState, "version" | "savedAt">,
): void {
  try {
    if (typeof localStorage === "undefined") return;
    const stored: WizardDraftState = {
      ...draft,
      version: WIZARD_DRAFT_VERSION,
      savedAt: Date.now(),
    };
    localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify(stored));
  } catch {
    // A full or unavailable store must not break typing in the wizard.
  }
}

/** Drop the draft — after a successful create, or when the inspector starts fresh. */
export function clearWizardDraft(): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(WIZARD_DRAFT_KEY);
  } catch {
    // Nothing to do: the draft is already unreachable.
  }
}

/**
 * Whether the inspector has entered anything worth resuming. The date/time
 * are excluded on purpose: the date defaults to today and the time to 09:00,
 * so they say nothing about whether anything was typed.
 */
export function isWizardDraftEmpty(draft: Omit<WizardDraftState, "version" | "savedAt">): boolean {
  return (
    draft.address.trim() === "" &&
    draft.templateId === "" &&
    draft.clientName.trim() === "" &&
    draft.clientEmail.trim() === "" &&
    draft.clientPhone.trim() === "" &&
    draft.selectedAgent === null &&
    !draft.newAgentMode &&
    draft.newAgentName.trim() === "" &&
    draft.newAgentEmail.trim() === "" &&
    draft.serviceIds.length === 0 &&
    draft.priceOverrides.length === 0 &&
    draft.inspectorId === "" &&
    draft.stepIdx === 0
  );
}

/**
 * Where the draft lives, as a port: the default below is the browser's
 * localStorage (what the web app and a webview host both have); a host with
 * its own storage passes its own store with the same three verbs.
 */
export interface WizardDraftStore {
  load: () => WizardDraftState | null;
  save: (draft: Omit<WizardDraftState, "version" | "savedAt">) => void;
  clear: () => void;
}

export const localStorageWizardDraftStore: WizardDraftStore = {
  load: loadWizardDraft,
  save: saveWizardDraft,
  clear: clearWizardDraft,
};
