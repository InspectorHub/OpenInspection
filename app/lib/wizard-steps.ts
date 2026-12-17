/**
 * Wizard step plan + gate. Definitions live in hub-ui; this module binds the
 * gate's words to this app's message catalogue so existing import sites are
 * unchanged.
 */
import { stepBlockedReason as hubStepBlockedReason, type StepGateState, type WizardStepId } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";

export {
  buildWizardSteps,
  todayLocalISO,
  formatPriceCents,
  type WizardStepId,
  type StepGateState,
} from "@core/hub-ui";

export function stepBlockedReason(step: WizardStepId, s: StepGateState): string | null {
  return hubStepBlockedReason(hubMessages, step, s);
}
