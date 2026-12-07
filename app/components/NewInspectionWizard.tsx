import { useEffect, useMemo, useState } from "react";
import { useGuardedSubmit } from "~/hooks/useGuardedSubmit";
import { buildWizardSteps, stepBlockedReason, type WizardStepId } from "~/lib/wizard-steps";
import { summariseNewInspection } from "~/lib/wizard-review";
import { orderTemplatesForPicker } from "~/lib/template-order";
import { buildWizardCreatePayload, INSPECTION_PROPERTY_TYPES } from "~/lib/wizard-submit";
import { PropertyStep } from "./new-inspection/PropertyStep";
import { PeopleStep } from "./new-inspection/PeopleStep";
import { ServicesStep } from "./new-inspection/ServicesStep";
import { ConfirmStep } from "./new-inspection/ConfirmStep";
import { ReviewPanel } from "./new-inspection/ReviewPanel";
import { WizardLayout } from "./new-inspection/WizardLayout";
import { Breadcrumb } from "./Breadcrumb";
import { stepLabel, type WizardTemplate, type WizardService, type WizardTeamMember } from "./new-inspection/wizard-types";
import { useWizardPeople } from "./new-inspection/useWizardPeople";
import { useWizardSchedule } from "./new-inspection/useWizardSchedule";
import { useWizardServices } from "./new-inspection/useWizardServices";

import { PageHeader } from "@core/shared-ui";
import { civilToInstantISO } from "~/lib/civil-time";
import { useSchedulingTimeZone, useSessionContext, useViewerCanInspect } from "~/hooks/useSessionContext";
import { QuotaExceededPanel } from "./new-inspection/QuotaExceededPanel";
import type { AddressSelection } from "~/routes/resources/places";
import { m } from "~/paraglide/messages";
// Re-exported so existing import sites keep working: the wizard’s shared types
// live in ./new-inspection/wizard-types.ts with the step label.
export type { WizardTemplate, WizardService, WizardTeamMember, AgentResult, ClientResult } from "./new-inspection/wizard-types";



/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

export function NewInspectionWizard({
  open,
  onClose,
  templates = [],
  services: serviceCatalog = [],
  teamMembers = [],
  quotaExceededAtOpen,
  quotaAllowance,
  initialDate,
}: {
  open: boolean;
  onClose: () => void;
  templates?: WizardTemplate[];
  services?: WizardService[];
  /** B-21 — when empty (solo workspace) the Team step is skipped entirely. */
  teamMembers?: WizardTeamMember[];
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
}) {
  // portal #105 — the create submit is guarded, not bare: one in-flight submit
  // at a time, carrying an idempotency key the server dedupes on. A tenant
  // created three byte-identical inspections seconds apart because Create was a
  // plain `fetcher.submit` behind a button that stayed live.
  const { fetcher, submit: submitCreate, busy: creating } = useGuardedSubmit();
  // The zone the Schedule step names, the zone the typed time is read in, and
  // the zone "today" is counted in — one value, never UTC by default, which had
  // this step scheduling 9:00 AM UTC while the home checklist still asked for one.
  const schedulingTz = useSchedulingTimeZone();
  const sessionCtx = useSessionContext(), viewerCanInspect = useViewerCanInspect();
  const {
    agentSearch, agentSearchCtl, clientName, pickedClientId, setPickedClientId,
    clientSearchCtl, clientEmail, setClientEmail, clientPhone, setClientPhone,
    selectedAgent, newAgentMode, setNewAgentMode, newAgentName, setNewAgentName,
    newAgentEmail, setNewAgentEmail, selectClient, selectAgent, clearAgent,
    enableNewAgentMode, clientNameMissing, resetPeople,
  } = useWizardPeople();
  const {
    date, setDate, time, setTime, soloMode, setSoloMode, inspectorId,
    setInspectorId, conflictFetcher, holidayFetcher, resetSchedule,
  } = useWizardSchedule(schedulingTz, initialDate);
  const {
    services, priceOverrides, toggleService, handlePriceOverrideChange, resetServices,
  } = useWizardServices();
  const [stepIdx, setStepIdx] = useState(0);
  const [propertyType, setPropertyType] = useState<string>(INSPECTION_PROPERTY_TYPES[0]);
  const [address, setAddress] = useState("");
  // #198 — structured, geocoded address captured when the inspector picks a
  // Places suggestion. Cleared when they edit the text back to free-form, so we
  // never persist stale coordinates against a hand-typed address.
  const [addressSel, setAddressSel] = useState<AddressSelection | null>(null);
  const [templateId, setTemplateId] = useState("");
  // Free-tier usage quotas — when the create POST comes back 402
  // QUOTA_EXHAUSTED, the wizard stays open and shows an upgrade panel instead
  // of silently closing. `undefined` = not exceeded; `null` = exceeded with no
  // configured billing portal (CTA hidden); a string is the billingPortalUrl.
  const [quotaExceeded, setQuotaExceeded] = useState<string | null | undefined>(undefined);
  const [quotaWindow, setQuotaWindow] = useState(quotaAllowance);
  // #482 — a failed create (any non-quota rejection) keeps the wizard open
  // and shows the server's message on the Confirm step instead of closing
  // and discarding the filled form. `null` = no failure recorded.
  const [createError, setCreateError] = useState<string | null>(null);

  const hasServiceCatalog = serviceCatalog.length > 0;

  // B-21 — steps with nothing to decide are skipped instead of rendered as
  // empty placeholders ("No services configured" + a mandatory Next click).
  // Batch D — Schedule and Team merged into `confirm`, which also reviews.
  const steps = useMemo(() => buildWizardSteps({ hasServiceCatalog }), [hasServiceCatalog]);
  const step: WizardStepId = steps[Math.min(stepIdx, steps.length - 1)];

  // The picker highlights its first row and Enter takes it, so `created_at DESC`
  // was deciding which template an inspection gets built from — see
  // `template-order`. Ordered here, not in the loader: the region arrives with
  // the session context, which the loader does not hold.
  const orderedTemplates = useMemo(
    () => orderTemplatesForPicker(templates, sessionCtx?.branding?.holidayRegion ?? null),
    [templates, sessionCtx],
  );

  // What the final step states back before Create is pressed.
  const summary = useMemo(
    () =>
      summariseNewInspection({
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
        selfName: viewerCanInspect ? sessionCtx?.user.name ?? null : null,
      }),
    [address, templates, templateId, clientName, clientEmail, clientPhone, selectedAgent,
      newAgentName, serviceCatalog, services, priceOverrides, soloMode, inspectorId, teamMembers,
      sessionCtx],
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
      setQuotaExceeded(undefined);
      setCreateError(null);
      return;
    }
    // At-open quota gate — seed quotaExceeded from the caller-supplied prop
    // every time the modal opens, so a tenant already at cap sees the
    // upgrade panel immediately instead of the property step. Deliberately
    // NOT keyed on quotaExceededAtOpen (only on `open`): re-evaluating on
    // every parent re-render while the modal is already open would let a
    // background loader revalidation stomp on a 402 that just set
    // quotaExceeded to a different value via the submit-fetcher effect below.
    setQuotaExceeded(quotaExceededAtOpen);
    setQuotaWindow(quotaAllowance);
  }, [open]);

  // Watch the create-submit fetcher for a QUOTA_EXHAUSTED (402) rejection.
  // A successful create returns a redirect from the action, which React
  // Router follows directly — fetcher.data never populates on that path, so
  // this effect only ever fires for a completed (non-redirect) response:
  // either the free-tier cap panel below, or a failed create (#482) that
  // keeps the wizard open and shows the server's message on the Confirm
  // step instead of closing and discarding the filled form.
  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    const data = fetcher.data as {
      intent?: string;
      ok?: boolean;
      error?: { code?: string; message?: string; details?: { billingPortalUrl?: string | null; cap?: number; resetsAt?: string } };
    };
    if (data.intent !== "create") return;
    if (data.ok === false && data.error?.code === "QUOTA_EXHAUSTED") {
      setQuotaExceeded(data.error.details?.billingPortalUrl ?? null);
      setQuotaWindow({ cap: data.error.details?.cap ?? 0, resetsAt: data.error.details?.resetsAt ?? null });
      return;
    }
    if (data.ok === false) {
      setCreateError(data.error?.message ?? m.new_inspection_create_failed());
      return;
    }
    onClose();
  // onClose is re-created every render (inline arrow at the call site) but is
  // always functionally equivalent (`() => setWizardOpen(false)`, and setState
  // setters are referentially stable) — intentionally omitted to avoid
  // re-running this effect on every parent render, mirroring the
  // conflictFetcher effect above.
  }, [fetcher.state, fetcher.data]);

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
  const blockedReason = stepBlockedReason(step, {
    address,
    templateId,
    clientNameMissing,
    serviceCount: services.size,
    date,
    holidayBlocked: holidayFetcher.data?.effect === "block",
  });

  function handleSubmit() {
    // A retry starts clean — a stale failure message must not linger while
    // the new submit is in flight (#482).
    setCreateError(null);
    // Returns false and does nothing if a create is already in flight — the
    // button below is disabled too, but that only takes effect on the NEXT
    // render, which a double click beats.
    submitCreate(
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
      { method: "post", action: "/inspections" },
    );
    // Closing happens once the fetcher settles (see the effect above) — a
    // QUOTA_EXHAUSTED rejection keeps the wizard open to show the upgrade
    // panel instead of closing immediately on submit.
  }

  if (quotaExceeded !== undefined) {
    return (
      <div className="w-full">
        <Breadcrumb items={[{ label: m.nav_item_inspections(), href: "/inspections" }, { label: m.new_inspection_title() }]} />
        <div className="mt-1"><PageHeader title={m.new_inspection_title()} /></div>
        <div className="mt-ih-list max-w-[720px] bg-ih-bg-card rounded-xl border border-ih-border">
          <QuotaExceededPanel billingPortalUrl={quotaExceeded} cap={quotaWindow?.cap ?? 0} resetsAt={quotaWindow?.resetsAt ?? null} onClose={onClose} />
        </div>
      </div>
    );
  }

  return (
    <WizardLayout
      steps={steps}
      stepIdx={stepIdx}
      stepLabel={stepLabel}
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
          onJump={(target) => {
            const idx = steps.indexOf(target);
            if (idx >= 0) setStepIdx(idx);
          }}
        />
      }
    >
        <div>
          {step === "property" && (
            <PropertyStep
              propertyType={propertyType}
              setPropertyType={setPropertyType}
              address={address}
              setAddress={handleAddressChange}
              onAddressSelect={handleAddressSelect}
              addressLat={addressSel?.lat}
              addressLng={addressSel?.lng}
              templates={orderedTemplates}
              templateId={templateId}
              setTemplateId={setTemplateId}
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
              conflictFetcher={conflictFetcher}
              holidayFetcher={holidayFetcher}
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
