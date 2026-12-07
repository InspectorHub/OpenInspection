// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from "vitest";
import {
  clearWizardDraft,
  isWizardDraftEmpty,
  loadWizardDraft,
  saveWizardDraft,
  WIZARD_DRAFT_KEY,
  WIZARD_DRAFT_MAX_AGE_MS,
  type WizardDraftState,
} from "~/lib/wizard-draft";

/**
 * #510 — the draft is the only thing standing between an interrupted booking
 * and retyping it. The round-trip, the expiry and the shape refusal are the
 * contract: a corrupt or stale payload must never restore garbage into the
 * form.
 */
function draft(over: Partial<Omit<WizardDraftState, "version" | "savedAt">> = {}) {
  return {
    stepIdx: 1,
    propertyType: "single_family",
    address: "123 Main Street",
    addressSel: null,
    templateId: "tpl-1",
    clientName: "John Client",
    clientEmail: "john@example.com",
    clientPhone: "555-0123",
    pickedClientId: null,
    selectedAgent: null,
    newAgentMode: false,
    newAgentName: "",
    newAgentEmail: "",
    serviceIds: ["svc-1"],
    priceOverrides: [["svc-1", 30000]] as Array<[string, number]>,
    date: "2026-07-25",
    time: "09:00",
    soloMode: true,
    inspectorId: "",
    ...over,
  };
}

beforeEach(() => {
  localStorage.clear();
});

describe("wizard-draft", () => {
  it("round-trips a draft through storage", () => {
    saveWizardDraft(draft());
    const loaded = loadWizardDraft();
    expect(loaded).toMatchObject(draft());
    expect(loaded?.version).toBe(1);
    expect(loaded?.savedAt).toBeGreaterThan(0);
  });

  it("returns null when nothing was saved", () => {
    expect(loadWizardDraft()).toBeNull();
  });

  it("refuses a corrupt payload instead of restoring it", () => {
    localStorage.setItem(WIZARD_DRAFT_KEY, "{not json");
    expect(loadWizardDraft()).toBeNull();
  });

  it("refuses a payload from another version", () => {
    localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify({ ...draft(), version: 99, savedAt: Date.now() }));
    expect(loadWizardDraft()).toBeNull();
  });

  it("refuses a payload with the wrong shape", () => {
    localStorage.setItem(
      WIZARD_DRAFT_KEY,
      JSON.stringify({ version: 1, savedAt: Date.now(), stepIdx: "one", address: 42 }),
    );
    expect(loadWizardDraft()).toBeNull();
  });

  it("drops a draft older than a week, and removes it", () => {
    const stale = { ...draft(), version: 1, savedAt: Date.now() - WIZARD_DRAFT_MAX_AGE_MS - 1000 };
    localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify(stale));
    expect(loadWizardDraft()).toBeNull();
    expect(localStorage.getItem(WIZARD_DRAFT_KEY)).toBeNull();
  });

  it("keeps a draft from six days ago", () => {
    const fresh = { ...draft(), version: 1, savedAt: Date.now() - 6 * 24 * 60 * 60 * 1000 };
    localStorage.setItem(WIZARD_DRAFT_KEY, JSON.stringify(fresh));
    expect(loadWizardDraft()).toMatchObject({ address: "123 Main Street" });
  });

  it("clears the draft", () => {
    saveWizardDraft(draft());
    clearWizardDraft();
    expect(loadWizardDraft()).toBeNull();
  });

  it("an untouched wizard is empty; any entered answer is not", () => {
    expect(isWizardDraftEmpty(draft({ stepIdx: 0, address: "", templateId: "", clientName: "", clientEmail: "", clientPhone: "", serviceIds: [], priceOverrides: [] }))).toBe(true);
    // The date defaults to today and the time to 09:00 — those alone are not content.
    expect(isWizardDraftEmpty(draft({ stepIdx: 0, address: "", templateId: "", clientName: "", clientEmail: "", clientPhone: "", serviceIds: [], priceOverrides: [], date: "2026-07-25", time: "09:00" }))).toBe(true);
    expect(isWizardDraftEmpty(draft({ address: "123 Main Street" }))).toBe(false);
    expect(isWizardDraftEmpty(draft({ templateId: "tpl-1" }))).toBe(false);
    expect(isWizardDraftEmpty(draft({ stepIdx: 2 }))).toBe(false);
  });
});
