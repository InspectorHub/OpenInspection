import { useLoaderData, Link, useRouteError } from "react-router";
import type { ShouldRevalidateFunctionArgs } from "react-router";
import type { Route } from "./+types/inspector-portal";
import { formatInspectionDateTime } from "@core/field-ui/shared/format-date";
import { deleteFacts } from "~/lib/hub-blocks";
import { humanizeStatus, statusTone } from "~/lib/status";
import { Breadcrumb } from "~/components/Breadcrumb";
import { PageHeader, Card, Pill } from "@core/shared-ui";
import DocumentsSection from "~/components/DocumentsSection";
import { BlockHeading } from "~/components/inspector-portal/BlockHeading";
import { ClientSmsConsent } from "~/components/inspector-portal/ClientSmsConsent";
import { LifecycleCard } from "~/components/inspector-portal/LifecycleCard";
import { DeleteInspectionBlock } from "~/components/inspector-portal/DeleteInspectionBlock";
import { SigningRequests } from "~/components/inspector-portal/SigningRequests";
import { StatutoryDeliverable } from "~/components/statutory/StatutoryDeliverable";
import { PublishNotice } from "~/components/inspector-portal/PublishNotice";
import { PeopleEditor } from "~/components/inspection/PeopleEditor";
import { RouteErrorNotice } from "~/components/RouteErrorNotice";
import { useCreatedToast } from "~/hooks/useCreatedToast";
import { InspectionSettingsCard } from "~/components/inspector-portal/InspectionSettingsCard";
import { ScheduleCard } from "~/components/inspector-portal/ScheduleCard";
import { ServicesCard } from "~/components/inspector-portal/ServicesCard";
import { ReportsCard } from "~/components/inspector-portal/ReportsCard";
import { VisitsCard } from "~/components/inspector-portal/VisitsCard";
import { OrderDetailsCard } from "~/components/inspector-portal/OrderDetailsCard";
import { InvoiceCard } from "~/components/inspector-portal/InvoiceCard";
import { GateToggle } from "~/components/inspector-portal/GateToggle";
import { CommunicationSection } from "~/components/inspector-portal/CommunicationSection";
import { m } from "~/paraglide/messages";
import { loadHubData } from "~/lib/inspector-portal-loader.server";
import { handleHubAction } from "~/lib/inspector-portal-action.server";
import { useInspectionHubPage } from "~/hooks/useInspectionHubPage";
import { HubReportCard } from "~/components/inspector-portal/HubReportCard";
import { HubModals } from "~/components/inspector-portal/HubModals";

export function meta() {
  return [{ title: m.inspections_hub_meta_title() }];
}

export async function loader({ request, params, context }: Route.LoaderArgs) {
  return loadHubData({ request, params, context });
}

/*  Action — intent dispatch (mirrors dashboard.tsx)                   */
/* ------------------------------------------------------------------ */

/** After a delete that worked this page's loader would answer "not found" and replace the page with an error; everything else refreshes as usual. */
export function shouldRevalidate({ formData, actionResult, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  const deleted = formData?.get("intent") === "delete" && (actionResult as { ok?: boolean } | undefined)?.ok === true;
  return deleted ? false : defaultShouldRevalidate;
}

export async function action({ request, params, context }: Route.ActionArgs) {
  return handleHubAction({ request, params, context });
}

export { reportActions, shouldShowPublishGate } from "~/lib/inspector-portal-report-actions";

export default function InspectionHubPage() {
  // #513 — toast once when landing here straight after creating the booking.
  useCreatedToast();
  const data = useLoaderData<typeof loader>();
  const page = useInspectionHubPage(data);
  const {
    hub,
    smsConsent,
    canViewCommunication,
    documents,
    people,
    isAdmin,
    serviceCatalog,
    visits,
    visitTypes,
    suggestedTypeIds,
    role,
    statutoryForm,
    settings,
    pickers,
    inspection,
    peopleCard,
    services,
    tenantSlug,
    displayTz,
    fmt,
    blocks,
    access,
    canEditOrder,
    canEditReports,
    docUploading,
    docError,
    docUploadLatch,
    onDocUpload,
    onDocDelete,
    attestSms,
    attesting,
    agreementModal,
    paymentModal,
    setPreSigningId,
    openSignOnSite,
    addPersonSignal,
    reportShipped,
    publishNotice,
    lastPublishNotice,
    canSeeMoney,
    invoiceAmountCents,
    requestableCents,
    invoicePaid,
    invoiceSent,
  } = page;

  return (
    // The page shell (width, gutters) belongs to the auth layout this route now
    // renders inside — it was duplicated here, verbatim, from the days when the
    // hub stood outside it without the workspace nav.
    <div className="space-y-ih-list">
      {/* Breadcrumb — Inspections > this inspection */}
      <Breadcrumb
        items={[
          { label: m.inspections_hub_breadcrumb_inspections(), href: "/inspections" },
          { label: inspection.propertyAddress || m.inspections_hub_untitled() },
        ]}
      />

      {/* PageHeader — status pill in meta, address title, date + inspector meta */}
      <PageHeader
        title={inspection.propertyAddress || m.inspections_hub_untitled()}
        meta={
          <span className="flex items-center gap-2 flex-wrap">
            <Pill tone={statusTone(inspection.status)}>
              {humanizeStatus(inspection.status)}
            </Pill>
            <span className="text-ih-fg-3">
              {formatInspectionDateTime(inspection.date, undefined, displayTz, fmt)}
            </span>
            {peopleCard.inspector?.name && (
              <span className="text-ih-fg-3">&middot; {peopleCard.inspector.name}</span>
            )}
          </span>
        }
        actions={
          <>
            {/* The theme control that used to sit here was standing in for the
                sidebar's user menu, which this page did not have. It does now. */}
            {canEditReports && (
              <Link
                to={`/inspections/${inspection.id}/edit`}
                className="inline-flex items-center justify-center font-bold rounded-md transition-all h-9 px-4 text-[13px] gap-2 bg-ih-primary text-ih-fg-inverse hover:bg-ih-primary-600"
              >
                {m.inspections_hub_action_open_editor()}
              </Link>
            )}
            {reportShipped && (
              <Link
                to={`/report-view/${tenantSlug}/${inspection.id}`}
                className="inline-flex items-center justify-center font-bold rounded-md transition-all h-9 px-4 text-[13px] gap-2 bg-ih-bg-card border border-ih-border text-ih-fg-2 hover:bg-ih-bg-muted"
              >
                {m.inspections_hub_action_view_report()}
              </Link>
            )}
          </>
        }
      />

      <PublishNotice show={publishNotice} notice={lastPublishNotice} />

      {/* Six blocks — responsive 2-col grid (1-col on mobile).
          `items-start`: grid rows stretch their items to equal height by
          default, so a three-line Schedule card was inflated to match whatever
          sat beside it and rendered as mostly blank. Cards size to their own
          content; the columns no longer have to agree. */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
        {/* Cards follow the job, not the schema: everything you settle BEFORE
            the visit, then the visit, then what happens after it. The old order
            interleaved them (status before services and agreement; invoice
            before the report it bills for), so the page had no through-line to
            read down.

            1. Schedule — when and who. Editable here: both facts describe the
            order, and the card that showed them used to send you into the
            report editor to change them. ------------------------------ */}
        <ScheduleCard
          inspectionId={inspection.id}
          date={inspection.date}
          inspectorId={inspection.inspectorId}
          inspectorName={peopleCard.inspector?.name ?? peopleCard.inspector?.email ?? null}
          members={pickers.members.data}
          membersStatus={pickers.members.status}
          onRequestMembers={pickers.request}
          onRetryMembers={pickers.retry}
          displayTz={displayTz}
          canEdit={access.canChangeSchedule}
        />

        {/* 2. People — who. Editable (Plan 1B Task 5): PeopleEditor sources rows
            from inspection_people (the `people` loader array) grouped by role
            kind, replacing the old read-only client/agents/inspector text
            block. Client SMS consent (Track L (E)) stays a small addendum
            underneath, keyed off the same primary-client projection
            (getPeopleCard) the rest of the page already uses. */}
        <div className="space-y-4">
          <PeopleEditor
            people={people}
            roleProfiles={pickers.roleProfiles.data}
            roleList={{ status: pickers.roleProfiles.status, onRequest: pickers.request, onRetry: pickers.retry }}
            isAdmin={isAdmin}
            openAddSignal={addPersonSignal}
          />
          {peopleCard.client && (
            <Card className="p-4" id="client-sms-consent">
              <ClientSmsConsent
                consent={smsConsent}
                fetcher={attestSms}
                attesting={attesting}
              />
            </Card>
          )}
        </div>

        {/* 3. Services — what was sold. IA-87: the lines are editable now;
            until this card had verbs, an inspection created without services
            could never be made billable from anywhere but the report editor's
            price box. ------------------------------------------------- */}
        <ServicesCard services={services} catalog={serviceCatalog} canManage={isAdmin} />

        {/* 3a. Visits — the job as it actually happens. A radon test is a
            drop-off and a pickup two days apart; until this card existed the
            second half of the job was in the inspector's head and nowhere
            else. Sits beside Services on purpose: the visits ARE what the
            services committed the company to turning up for. -------- */}
        <VisitsCard
          visits={visits}
          visitTypes={visitTypes}
          suggestedTypeIds={suggestedTypeIds}
          role={role}
          formatDate={(iso) => formatInspectionDateTime(iso, undefined, displayTz, fmt)}
        />

        {/* 3b. Reports — what gets DELIVERED. The order-wide report pill above
            answers "is the report out"; with several deliverables on one order
            that question no longer has one answer. ------------------- */}
        <ReportsCard
          reports={hub.reports ?? []}
          canManage={isAdmin}
          translationEnabled={inspection.courtesyTranslationEnabled ?? false}
          formatDate={(iso) => formatInspectionDateTime(iso, undefined, displayTz, fmt)}
        />

        {/* 4. Signing requests — the paperwork the visit needs -------- */}
        <Card className="p-5">
          <BlockHeading title={m.inspections_hub_block_agreement()} pill={blocks.agreement} />
          <SigningRequests
            requests={hub.agreementRequests}
            canManageSigners={isAdmin}
            displayTz={displayTz}
            onSend={() => agreementModal.setOpen(true)}
            canSend={access.canAct}
            onPreSign={setPreSigningId}
            onSignOnSite={openSignOnSite}
          />
          {/* The gate that decides whether a signature is required at all. It
              was a checkbox in the report editor's settings sheet; it belongs
              with the agreements it gates. */}
          <GateToggle
            field="agreementRequired"
            checked={inspection.agreementRequired}
            label={m.inspections_hub_gate_agreement()}
            testId="hub-gate-agreement"
            canEdit={canEditOrder && (access.canTurnGateOff || !inspection.agreementRequired)}
          />
        </Card>

        {/* 5. Inspection status — the visit itself. Independent of report
            publishing. */}
        <LifecycleCard status={inspection.status} inspectionId={inspection.id} canComplete={access.canEditInspection} canCancel={access.canCancel} canRestore={access.canRestore} />

        {/* 5b. Communication — what has been said, and what we sent. The
            client already had a Messages tab; this is the inspector's first
            surface for the same conversation (IA-105), plus the Outbox that
            answers "did the agent get the report" without opening email.
            Gated on the SERVER's viewCommunication bit (§7.5 item 1): the
            payload endpoint 403s a withdrawn viewer, so rendering the card
            would only produce a section whose every expand errors. */}
        {canViewCommunication && (
          <CommunicationSection
            inspectionId={inspection.id}
            counts={hub.communication ?? { delivered: 0, needsAttention: 0, unread: 0, rulesActive: 0 }}
            reportPublished={reportShipped}
            threadOptions={people.map((p) => ({ contactId: p.contactId, name: p.name, roleLabel: p.roleLabel ?? null }))}
            onGetConsent={() => document.getElementById("client-sms-consent")?.scrollIntoView({ behavior: "smooth", block: "center" })}
          />
        )}
        <HubReportCard page={page} />
        {/* #529 — the report settings (template, required defect fields, appearance profile, cover photo)
            moved here from the report editor's settings sheet; the editor no longer has a settings entry. */}
        <InspectionSettingsCard inspectionId={inspection.id} initialSettings={settings} canEdit={canEditReports} />
        {/* 7. Invoice — getting paid for it. IA-87 ②: the amount was display
            only; the base price is editable here when nothing outranks it. */}
        <InvoiceCard
          pill={blocks.invoice}
          amountCents={invoiceAmountCents}
          currency={hub.invoice?.currency}
          paid={invoicePaid}
          sent={invoiceSent}
          payUrl={hub.invoice?.payUrl}
          payUrlUnavailable={hub.invoice?.payUrlUnavailable}
          hasServiceLines={services.length > 0}
          paymentRequired={inspection.paymentRequired}
          basePriceCents={inspection.price}
          canManagePrice={isAdmin && canSeeMoney}
          canEditGate={canEditOrder && (access.canTurnGateOff || !inspection.paymentRequired)}
          canRequestPayment={access.canAct}
          heldDeposit={hub.heldDeposit}
          requestableCents={requestableCents}
          formatDate={(iso) => formatInspectionDateTime(iso, undefined, displayTz, fmt)}
          onRequestPayment={() => paymentModal.setOpen(true)}
        />

        {/* 8. Order details — the back-office facts. Last on purpose: nobody
            opens the hub to read a referral source. --------------------- */}
        <OrderDetailsCard
          closingDate={inspection.closingDate}
          referenceNumber={inspection.referenceNumber}
          referralSource={inspection.referralSource}
          referralSources={pickers.referralSources.data}
          onRequestSources={pickers.request}
          referredByContactId={inspection.referredByContactId ?? null}
          referredByName={inspection.referredByName ?? null}
          canEdit={canEditOrder}
        />

      </div>

      {/* The statutory form, if this inspection produces one and the deployment
          publishes that revision. Absent is the ordinary case: a deployment
          shipping no forms answers `available:false` for every inspection, so
          the control does not render rather than rendering and then failing.
          It brings its own Card, and is deliberately NOT folded into
          DocumentsSection below — see the component for why. */}
      {statutoryForm.available && statutoryForm.notice ? (
        <StatutoryDeliverable
          formTitle={statutoryForm.formTitle ?? ""}
          revision={statutoryForm.revision ?? ""}
          effectiveDate={statutoryForm.effectiveDate ?? ""}
          notice={statutoryForm.notice}
          href={`/api/inspections/${inspection.id}/statutory-form.pdf`}
        />
      ) : null}

      {/* Documents — shared section (unified portal ⑦). Renders regardless of
          report status (uploads are pre/intra-inspection). Inspector can upload
          with a visibility toggle and delete any document. */}
      <DocumentsSection
        items={documents}
        canUpload
        showVisibilityToggle
        allowDeleteAny
        downloadHref={(docId) => `/api/inspections/${inspection.id}/documents/${docId}`}
        onUpload={(file, opts) => docUploadLatch(() => { void onDocUpload(file, opts); })}
        onDelete={onDocDelete}
        uploading={docUploading}
        error={docError}
      />

      {/* The last thing on the page, apart from everything above: erasing the
          inspection is not a step in its life. Cancelling is the one with a way back. */}
      <DeleteInspectionBlock
        inspectionId={inspection.id}
        canCancelInstead={access.canCancel}
        facts={deleteFacts(hub, hub.lifecycle.moneyCollected)}
        mayDelete={hub.lifecycle.mayDelete}
      />
      <HubModals page={page} />
    </div>
  );
}


/** Shared block heading: a label plus an optional derived status pill. */
/* ------------------------------------------------------------------ */
/*  Error boundary                                                     */
/* ------------------------------------------------------------------ */

/**
 * Surfaces a missing/forbidden inspection (404/403) or an unexpected render
 * error as an actionable message with a route back, instead of a blank page.
 */
export function ErrorBoundary() {
  return (
    <RouteErrorNotice
      error={useRouteError()}
      messages={{ notFound: m.inspections_hub_eb_not_found(), forbidden: m.inspections_hub_eb_forbidden(), generic: m.inspections_hub_eb_generic() }}
      back={{ to: "/inspections", label: m.inspections_hub_eb_back() }}
    />
  );
}
