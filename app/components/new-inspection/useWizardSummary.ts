import { useMemo } from "react";
import { summariseNewInspection, type NewInspectionSummary } from "~/lib/wizard-review";
import type { AgentResult } from "./wizard-types";
import type { WizardService, WizardTeamMember, WizardTemplate } from "./wizard-types";

/**
 * What the final step states back before Create is pressed, split out of
 * ../NewInspectionWizard.tsx so that file stays under the large-file ceiling.
 * State and derivation are verbatim.
 */
export function useWizardSummary(input: {
  address: string;
  templates: WizardTemplate[];
  templateId: string;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  selectedAgent: AgentResult | null;
  newAgentName: string;
  serviceCatalog: WizardService[];
  selectedServiceIds: string[];
  priceOverrides: Map<string, number>;
  soloMode: boolean;
  inspectorId: string;
  teamMembers: WizardTeamMember[];
  selfName: string | null;
}): NewInspectionSummary {
  return useMemo(
    () =>
      summariseNewInspection({
        address: input.address,
        templates: input.templates,
        templateId: input.templateId,
        clientName: input.clientName,
        clientEmail: input.clientEmail,
        clientPhone: input.clientPhone,
        selectedAgent: input.selectedAgent,
        newAgentName: input.newAgentName,
        serviceCatalog: input.serviceCatalog,
        selectedServiceIds: input.selectedServiceIds,
        priceOverrides: input.priceOverrides,
        soloMode: input.soloMode,
        inspectorId: input.inspectorId,
        teamMembers: input.teamMembers,
        selfName: input.selfName,
      }),
    [input.address, input.templates, input.templateId, input.clientName, input.clientEmail,
      input.clientPhone, input.selectedAgent, input.newAgentName, input.serviceCatalog,
      input.selectedServiceIds, input.priceOverrides, input.soloMode, input.inspectorId,
      input.teamMembers, input.selfName],
  );
}
