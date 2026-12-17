import { useState } from "react";
import { useContactSearch } from "./useContactSearch";
import type { AgentResult, ClientResult } from "./wizard-types";

/**
 * IA-1 + Batch D — the People step’s client/agent search state and selection
 * handlers, split out of ../NewInspectionWizard.tsx so that file stays under
 * the large-file ceiling. State, handlers and derived flags are verbatim.
 */
export function useWizardPeople(ports: {
  searchAgents: (query: string) => Promise<AgentResult[] | undefined>;
  searchClients: (query: string) => Promise<ClientResult[] | undefined>;
}) {
  // IA-1 agent typeahead, and (Batch D) the same search for the client — one
  // hook, two instances, each with its own fetcher.
  const [agentSearch, setAgentSearch] = useState("");
  const agentSearchCtl = useContactSearch<AgentResult>(ports.searchAgents, setAgentSearch);
  const [clientName, setClientName] = useState("");
  /** Set when the client fields were filled from a Contacts hit; cleared on any
   *  hand edit, since the values are then no longer that contact's. */
  const [pickedClientId, setPickedClientId] = useState<string | null>(null);
  // The client's search box IS the name field — there is no separate query to
  // keep, and typing a name nobody has on file is still a valid answer.
  const clientSearchCtl = useContactSearch<ClientResult>(ports.searchClients, (value) => {
    setClientName(value);
    setPickedClientId(null);
  });

  // IA-1 People step state (clientName lives with its search hook above)
  const [clientEmail, setClientEmail] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  // Agent: either a selected existing contact or inline-new mode.
  const [selectedAgent, setSelectedAgent] = useState<AgentResult | null>(null);
  const [newAgentMode, setNewAgentMode] = useState(false);
  const [newAgentName, setNewAgentName] = useState("");
  const [newAgentEmail, setNewAgentEmail] = useState("");

  function selectClient(client: ClientResult) {
    // Fill all three fields: the create endpoint deduplicates the contact by
    // email, so carrying it over is what links this inspection to the existing
    // client instead of making a second row with the same name.
    setClientName(client.name);
    setClientEmail(client.email ?? "");
    setClientPhone(client.phone ?? "");
    // Remember that these three values came from a contact. Picking an existing
    // client and typing a new one left the fields looking identical, and they
    // mean different things — one joins a history, the other starts one.
    setPickedClientId(client.id);
    clientSearchCtl.setDropdownOpen(false);
  }

  function selectAgent(agent: AgentResult) {
    setSelectedAgent(agent);
    setAgentSearch("");
    agentSearchCtl.setDropdownOpen(false);
    setNewAgentMode(false);
    setNewAgentName("");
    setNewAgentEmail("");
  }

  function clearAgent() {
    setSelectedAgent(null);
    setAgentSearch("");
    agentSearchCtl.setDropdownOpen(false);
  }

  function enableNewAgentMode() {
    setNewAgentMode(true);
    setSelectedAgent(null);
    setAgentSearch("");
    agentSearchCtl.setDropdownOpen(false);
  }

  // #198 — editing the address text by hand invalidates any previously picked
  // Places suggestion (its coordinates no longer describe what's typed).

  // IA-1 — People step: block Next when email or phone is filled without a name.
  const clientHasContact = clientEmail.trim().length > 0 || clientPhone.trim().length > 0;
  const clientNameMissing = clientHasContact && clientName.trim().length === 0;

  /** Reset every people-step field, for the wizard’s close/reset effect. */
  function resetPeople() {
    setClientName("");
    setClientEmail("");
    setClientPhone("");
    clientSearchCtl.setDropdownOpen(false);
    setAgentSearch("");
    agentSearchCtl.setDropdownOpen(false);
    setSelectedAgent(null);
    setNewAgentMode(false);
    setNewAgentName("");
    setNewAgentEmail("");
  }

  /**
   * #510 — restore a saved draft's people fields. Sets the raw state rather
   * than going through the search controls: a draft is already-resolved
   * answers, not a query to re-run.
   */
  function restorePeople(d: {
    clientName: string;
    clientEmail: string;
    clientPhone: string;
    pickedClientId: string | null;
    selectedAgent: AgentResult | null;
    newAgentMode: boolean;
    newAgentName: string;
    newAgentEmail: string;
  }) {
    setClientName(d.clientName);
    setClientEmail(d.clientEmail);
    setClientPhone(d.clientPhone);
    setPickedClientId(d.pickedClientId);
    setSelectedAgent(d.selectedAgent);
    setNewAgentMode(d.newAgentMode);
    setNewAgentName(d.newAgentName);
    setNewAgentEmail(d.newAgentEmail);
    setAgentSearch("");
    clientSearchCtl.setDropdownOpen(false);
    agentSearchCtl.setDropdownOpen(false);
  }

  return {
    agentSearch,
    agentSearchCtl,
    clientName,
    pickedClientId,
    setPickedClientId,
    clientSearchCtl,
    clientEmail,
    setClientEmail,
    clientPhone,
    setClientPhone,
    selectedAgent,
    newAgentMode,
    setNewAgentMode,
    newAgentName,
    setNewAgentName,
    newAgentEmail,
    setNewAgentEmail,
    selectClient,
    selectAgent,
    clearAgent,
    enableNewAgentMode,
    clientNameMissing,
    resetPeople,
    restorePeople,
  };
}
