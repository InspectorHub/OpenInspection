/** Wizard local draft. Definitions live in hub-ui; re-exported so existing import sites are unchanged. */
export {
  WIZARD_DRAFT_KEY,
  WIZARD_DRAFT_MAX_AGE_MS,
  loadWizardDraft,
  saveWizardDraft,
  clearWizardDraft,
  isWizardDraftEmpty,
  localStorageWizardDraftStore,
  type WizardDraftState,
  type WizardDraftStore,
} from "@core/hub-ui";
