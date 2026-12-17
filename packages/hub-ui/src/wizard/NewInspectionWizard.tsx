import { useEffect, useMemo, useState, type ReactNode } from "react";
import { PageHeader } from "@inspectorhub/shared-ui";
import { useHubMessages } from "../messages";
import { civilToInstantISO } from "../civil-time";
import type { InspectionDateTimeFormat } from "../format";
import { buildWizardSteps, stepBlockedReason, type WizardStepId } from "./wizard-steps";
import { useWizardCreate, type WizardCreateResult } from "./useWizardCreate";
import { useWizardDraft, type WizardDraftState } from "./useWizardDraft";
import { localStorageWizardDraftStore, type WizardDraftStore } from "./wizard-draft";
import { orderTemplatesForPicker } from "./template-order";
import { buildWizardCreatePayload, INSPECTION_PROPERTY_TYPES } from "./wizard-submit";
import { PropertyStep } from "./PropertyStep";
import { PeopleStep } from "./PeopleStep";
import { ServicesStep } from "./ServicesStep";
import { ConfirmStep } from "./ConfirmStep";
import { ReviewPanel } from "./ReviewPanel";
import { WizardLayout } from "./WizardLayout";
import {
  stepLabel,
  type AddressSelection,
  type AgentResult,
  type ClientResult,
  type WizardService,
  type WizardTeamMember,
  type WizardTemplate,
} from "./wizard-types";
import { useWizardPeople } from "./useWizardPeople";
import { useWizardSchedule, type HolidayCheck, type ScheduleConflict } from "./useWizardSchedule";
import { useWizardServices } from "./useWizardServices";
import { useWizardSummary } from "./useWizardSummary";
import { WizardNotices } from "./WizardNotices";
import { QuotaExceededPanel } from "./QuotaExceededPanel";

/**
 * Everything the wizard needs from its host. Data arrives via the component
 * props; the session facts, the searches, the advisory checks and the create
 * post arrive here as ports the host implements with its own transport, and
 * the surfaces only the host has (address typeahead, map, find-a-time,
 * breadcrumb) arrive as render slots. A port that resolves `undefined`
 * leaves the wizard's previous answer standing.
 */
export interface WizardPorts {
  /** The zone the Schedule step names and the typed time is read in. */
  schedulingTimeZone: string;
  /** The viewer's display locale (conflict times, renewal note). */
  displayLocale: string;
  /** The viewer's display zone (renewal note). */
  displayTimeZone: string;
  /** The viewer's locale + date/time shape for the review panel. */
  dateTimeFormat: InspectionDateTimeFormat;
  viewerCanInspect: boolean;
  /** The viewer's own name, for the review's assignee row. */
  selfName: string | null;
  /** The workspace's region (`US`, `US-TX`, …) for template ordering. */
  holidayRegion: string | null;
  searchAgents: (query: string) => Promise<AgentResult[] | undefined>;
  searchClients: (query: string) => Promise<ClientResult[] | undefined>;
  checkConflicts: (args: { dateIso: string; inspectorId: string }) => Promise<ScheduleConflict[] | undefined>;
  checkHoliday: (date: string) => Promise<HolidayCheck | undefined>;
  /**
   * Post the create payload through the host's guarded, idempotent submit.
   * Resolves the result body, or `undefined` for a success with no body
   * (a redirect the host followed).
   */
  createInspection: (payload: Record<string, string>) => Promise<WizardCreateResult | undefined>;
  /** Where the interrupted-booking draft lives. Defaults to localStorage. */
  draftStore?: WizardDraftStore;
  renderAddressField?: (props: {
    value: string;
    onValueChange: (v: string) => void;
    onSelect: (sel: AddressSelection) => void;
    placeholder: string;
  }) => ReactNode;
  renderAddressMap?: (lat: number, lng: number) => ReactNode;
  renderFindATime?: (props: {
    date: string;
    teamMembers: WizardTeamMember[];
    onPick: (pick: { date: string; time: string; inspectorId: string | null }) => void;
  }) => ReactNode;
  renderConflictLink?: (conflict: ScheduleConflict, className: string) => ReactNode;
  onOpenConflict?: (conflict: ScheduleConflict) => void;
  /** The host's breadcrumb row above the title. */
  breadcrumb?: ReactNode;
  /** Attribute marking the footer as an obstacle for the address typeahead. */
  footerObstacleAttr?: string;
}

export function NewInspectionWizard({
  open,
  onClose,
  templates = [],
  services: serviceCatalog = [],
  teamMembers = [],
  templatesFailed = false,
  servicesFailed = false,
  onRetryLoad,
  retryingLoad = false,
  quotaExceededAtOpen,
  quotaAllowance,
  initialDate,
  ports,
}: {
  open: boolean;
  onClose: () => void;
  templates?: WizardTemplate[];
  services?: WizardService[];
  /** B-21 — when empty (solo workspace) the Team step is skipped entirely. */
  teamMembers?: WizardTeamMember[];
  /**
   * #502 — the loader's templates/services fetches failed (as opposed to
   * returning empty): the wizard shows a retry notice instead of an empty
   * picker / a silently missing step. `onRetryLoad` re-runs the loader.
   */
  templatesFailed?: boolean;
  servicesFailed?: boolean;
  onRetryLoad?: () => void;
  retryingLoad?: boolean;
  /**
   * Optional at-open free-tier quota gate: a tenant already at the monthly
   * inspection cap sees the panel the instant the wizard opens, instead of
   * walking all four steps and hitting the 402 QUOTA_EXHAUSTED on Create.
   * Tri-state, like the internal 402-driven `quotaExceeded` state below:
   * `undefined` = no gate (the server 402 stays the backstop); `null` = at cap
   * with no billing portal (CTA hidden); a string is the billingPortalUrl.
   */
  quotaExceededAtOpen?: string | null;
  quotaAllowance?: { cap: number; resetsAt: string | null }; // month cap + ISO renewal, for the cap panel
  /**
   * #500 — the civil date (YYYY-MM-DD) the wizard opens on, e.g. the day
   * tapped on the calendar. Defaults to today when omitted or malformed.
   */
  initialDate?: string;
  ports: WizardPorts;
}) {
  const messages = useHubMessages();
  const draftStore = ports.draftStore ?? localStorageWizardDraftStore;
  // The zone the Schedule step names, the zone the typed time is read in, and
  // the zone "today" is counted in — one value, never UTC by default, which had
  // this step scheduling 9:00 AM UTC while the home checklist still asked for one.
  const schedulingTz = ports.schedulingTimeZone;
  const viewerCanInspect = ports.viewerCanInspect;
  const {
    agentSearch, agentSearchCtl, clientName, pickedClientId, setPickedClientId,
    clientSearchCtl, clientEmail, setClientEmail, clientPhone, setClientPhone,
    selectedAgent, newAgentMode, setNewAgentMode, newAgentName, setNewAgentName,
    newAgentEmail, setNewAgentEmail, selectClient, selectAgent, clearAgent,
    enableNewAgentMode, clientNameMissing, resetPeople, restorePeople,
  } = useWizardPeople(ports);
  const {
    date, setDate, time, setTime, soloMode, setSoloMode, inspectorId,
    setInspectorId, conflicts, holiday, resetSchedule, restoreSchedule,
  } = useWizardSchedule(schedulingTz, initialDate, ports);
  const {
    services, priceOverrides, toggleService, handlePriceOverrideChange, resetServices, restoreServices,
  } = useWizardServices();
  const [stepIdx, setStepIdx] = useState(0);
  const [propertyType, setPropertyType] = useState<string>(INSPECTION_PROPERTY_TYPES[0]);
  const [address, setAddress] = useState("");
  // #198 — structured, geocoded address captured when the inspector picks a
  // Places suggestion. Cleared when they edit the text back to free-form, so we
  // never persist stale coordinates against a hand-typed address.
  const [addressSel, setAddressSel] = useState<AddressSelection | null>(null);
  const [templateId, setTemplateId] = useState("");

  const hasServiceCatalog = serviceCatalog.length > 0;

  // B-21 — steps with nothing to decide are skipped instead of rendered as
  // empty placeholders ("No services configured" + a mandatory Next click).
  // Batch D — Schedule and Team merged into `confirm`, which also reviews.
  const steps = useMemo(() => buildWizardSteps({ hasServiceCatalog }), [hasServiceCatalog]);
  const step: WizardStepId = steps[Math.min(stepIdx, steps.length - 1)];

  // What the final step states back before Create is pressed.
  const summary = useWizardSummary({
    address,
    templates,
    templateId,
    clientName,
    clientEmail,
    clientPhone,
    selectedAgent,
    newAgentName,
    serviceCatalog,
    selectedServiceIds: [...services],
    priceOverrides,
    soloMode,
    inspectorId,
    teamMembers,
    selfName: viewerCanInspect ? ports.selfName : null,
  });

  // The Create submit: guarded submit, quota gate, failure reporting and
  // close-on-success live in useWizardCreate; it needs the payload builder,
  // which reads the form state above.
  const { creating, quotaExceeded, quotaWindow, createError, handleSubmit, seedQuota, resetCreate } =
    useWizardCreate(onClose, () =>
      buildWizardCreatePayload({
        propertyType,
        address,
        addressSel,
        templateId,
        serviceIds: [...services],
        priceOverrides,
        date,
        time,
        timeZone: schedulingTz,
        soloMode,
        inspectorId,
        clientName,
        clientEmail,
        clientPhone,
        selectedAgentId: selectedAgent?.id ?? null,
        newAgentName,
        newAgentEmail,
      }),
    { createInspection: ports.createInspection, draftStore },
    );

  useEffect(() => {
    if (!open) {
      setStepIdx(0);
      setPropertyType("single_family");
      setAddress("");
      setAddressSel(null);
      setTemplateId("");
      resetServices();
      resetSchedule();
      resetPeople();
      resetCreate();
      return;
    }
    // At-open quota gate — seed quotaExceeded from the caller-supplied prop
    // every time the modal opens, so a tenant already at cap sees the
    // upgrade panel immediately instead of the property step. Deliberately
    // NOT keyed on quotaExceededAtOpen (only on `open`): re-evaluating on
    // every parent re-render while the modal is already open would let a
    // background loader revalidation stomp on a 402 that just set
    // quotaExceeded to a different value via the submit-fetcher effect below.
    seedQuota(quotaExceededAtOpen, quotaAllowance);
  }, [open]);

  // #510 — the local draft: persist the in-progress booking while it is
  // filled, offer it back on open. `applyDraft` writes a resumed draft into
  // the form; the step list can be shorter than when the draft was saved (a
  // service catalog that has since emptied drops the Services step).
  const { draftOffer, resumeDraft, discardDraft } = useWizardDraft(
    open,
    {
      stepIdx, propertyType, address, addressSel, templateId, clientName, clientEmail,
      clientPhone, pickedClientId, selectedAgent, newAgentMode, newAgentName, newAgentEmail,
      serviceIds: services, priceOverrides, date, time, soloMode, inspectorId,
    },
    (d: WizardDraftState) => {
      setPropertyType(d.propertyType);
      setAddress(d.address);
      setAddressSel(d.addressSel);
      setTemplateId(d.templateId);
      restorePeople(d);
      restoreServices(d.serviceIds, d.priceOverrides);
      restoreSchedule(d);
      setStepIdx(Math.min(d.stepIdx, steps.length - 1));
    },
    draftStore,
  );

  function handleAddressChange(v: string) {
    setAddress(v);
    if (addressSel) setAddressSel(null);
  }
  function handleAddressSelect(sel: AddressSelection) {
    setAddressSel(sel);
    setAddress(sel.formatted);
  }

  if (!open) return null;

  // A single source for both "may we advance" and "why not" — the button was
  // disabled with no explanation, twice in one wizard.
  const blockedReason = stepBlockedReason(messages, step, {
    address,
    templateId,
    clientNameMissing,
    date,
    holidayBlocked: holiday?.effect === "block",
    templatesFailed,
  });

  if (quotaExceeded !== undefined) {
    return (
      <div className="w-full">
        {ports.breadcrumb}
        <div className="mt-1"><PageHeader title={messages.new_inspection_title()} /></div>
        <div className="mt-ih-list max-w-[720px] bg-ih-bg-card rounded-xl border border-ih-border">
          <QuotaExceededPanel billingPortalUrl={quotaExceeded} cap={quotaWindow?.cap ?? 0} resetsAt={quotaWindow?.resetsAt ?? null} onClose={onClose} locale={ports.displayLocale} timeZone={ports.displayTimeZone} />
        </div>
      </div>
    );
  }

  return (
    <WizardLayout
      steps={steps}
      stepIdx={stepIdx}
      stepLabel={(id) => stepLabel(messages, id)}
      breadcrumb={ports.breadcrumb}
      footerObstacleAttr={ports.footerObstacleAttr}
      blockedReason={blockedReason}
      busy={creating}
      isLastStep={stepIdx === steps.length - 1}
      onBack={() => (stepIdx > 0 ? setStepIdx(stepIdx - 1) : onClose())}
      onNext={() => (stepIdx < steps.length - 1 ? setStepIdx(stepIdx + 1) : handleSubmit())}
      review={
        <ReviewPanel
          summary={summary}
          scheduledIso={civilToInstantISO(date, time, schedulingTz)}
          timeZone={schedulingTz}
          currentStep={step} viewerCanInspect={viewerCanInspect}
          holidayEffect={holiday?.effect ?? "none"}
          holidayName={holiday?.name ?? null}
          conflictCount={conflicts?.length ?? 0}
          dateTimeFormat={ports.dateTimeFormat}
          onJump={(target) => {
            const idx = steps.indexOf(target);
            if (idx >= 0) setStepIdx(idx);
          }}
        />
      }
    >
        <div>
          <WizardNotices
            draftOffer={draftOffer}
            onResumeDraft={resumeDraft}
            onDiscardDraft={discardDraft}
            servicesFailed={servicesFailed}
            onRetryLoad={onRetryLoad}
            retryingLoad={retryingLoad}
          />
          {step === "property" && (
            <PropertyStep
              propertyType={propertyType}
              setPropertyType={setPropertyType}
              address={address}
              setAddress={handleAddressChange}
              onAddressSelect={handleAddressSelect}
              addressLat={addressSel?.lat}
              addressLng={addressSel?.lng}
              // The picker highlights its first row and Enter takes it, so
              // `created_at DESC` was deciding which template an inspection
              // gets built from — see `template-order`. Ordered here, not in
              // the loader: the region arrives with the session context,
              // which the loader does not hold.
              templates={orderTemplatesForPicker(templates, ports.holidayRegion)}
              templateId={templateId}
              setTemplateId={setTemplateId}
              templatesFailed={templatesFailed}
              onRetryLoad={onRetryLoad}
              retryingLoad={retryingLoad}
              renderAddressField={ports.renderAddressField}
              renderAddressMap={ports.renderAddressMap}
            />
          )}

          {step === "people" && (
            <PeopleStep
              clientName={clientName}
              clientSearch={clientSearchCtl}
              selectClient={selectClient}
              clientEmail={clientEmail}
              setClientEmail={(v) => {
                setClientEmail(v);
                setPickedClientId(null);
              }}
              clientIsExistingContact={pickedClientId !== null}
              clientPhone={clientPhone}
              setClientPhone={setClientPhone}
              clientNameMissing={clientNameMissing}
              selectedAgent={selectedAgent}
              newAgentMode={newAgentMode}
              setNewAgentMode={setNewAgentMode}
              newAgentName={newAgentName}
              setNewAgentName={setNewAgentName}
              newAgentEmail={newAgentEmail}
              setNewAgentEmail={setNewAgentEmail}
              agentSearch={agentSearch}
              agentSearchCtl={agentSearchCtl}
              selectAgent={selectAgent}
              clearAgent={clearAgent}
              enableNewAgentMode={enableNewAgentMode}
            />
          )}

          {step === "services" && (
            <ServicesStep
              serviceCatalog={serviceCatalog}
              services={services}
              priceOverrides={priceOverrides}
              toggleService={toggleService}
              handlePriceOverrideChange={handlePriceOverrideChange}
            />
          )}

          {step === "confirm" && (
            <ConfirmStep
              createError={createError}
              date={date}
              setDate={setDate}
              time={time}
              setTime={setTime}
              timeZone={schedulingTz}
              conflicts={conflicts}
              holiday={holiday}
              locale={ports.displayLocale}
              renderConflictLink={ports.renderConflictLink}
              onOpenConflict={ports.onOpenConflict}
              findATime={
                ports.renderFindATime
                  ? (onPick) => ports.renderFindATime!({ date, teamMembers, onPick })
                  : undefined
              }
              showTeam={teamMembers.length > 0}
              soloMode={soloMode}
              setSoloMode={setSoloMode}
              inspectorId={inspectorId}
              setInspectorId={setInspectorId}
              teamMembers={teamMembers}
            />
          )}
        </div>
    </WizardLayout>
  );
}
