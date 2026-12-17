/**
 * Wizard shapes. Definitions live in hub-ui; this module binds the step
 * labels to this app's message catalogue so existing import sites are
 * unchanged.
 */
import { stepLabel as hubStepLabel, type WizardStepId } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

export type {
  WizardTemplate,
  WizardService,
  WizardTeamMember,
  AgentResult,
  ClientResult,
  AddressSelection,
} from "@core/hub-ui";

export function stepLabel(id: WizardStepId): string {
  return hubStepLabel(hubMessages, id);
}
