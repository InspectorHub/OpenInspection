/**
 * The inspector-portal page state: every hook, callback and derived value
 * the hub page's JSX reads, extracted from app/routes/inspector-portal.tsx.
 * The route calls this hook and passes the result to the page's cards and
 * modals. Behavior unchanged.
 */
import { useState, useEffect, useRef, useCallback } from "react";
import { useFetcher, useNavigate, useRevalidator } from "react-router";
import type { PublishReadiness } from "@core/field-ui/shared/types";
import {
  useCapability,
  useDisplayTimeZone,
  useInspectionDateTimeFormat,
} from "~/hooks/useSessionContext";
import { deriveBlockStates, isReportShipped, latestPublishedAt } from "~/lib/hub-blocks";
import { REPORT_STATUS } from "~/lib/status";
import { getEffectivePriceCents } from "../../server/lib/effective-price";
import { useActionLatch } from "@core/shared-ui";
import { useSubmitLatch } from "~/hooks/useSubmitLatch";
import { type DocumentCategory, type DocumentVisibility } from "~/components/DocumentsSection";
import { type SendAgreementPayload } from "~/components/agreements/SendAgreementModal";
import type { AgreementSignPayload } from "@core/hub-ui";
import type { OnSiteAgreement } from "~/lib/inspector-portal-actions";
import { createWebPublishReadiness } from "~/lib/field/web-publish-readiness";
import { type PublishNoticeChoice } from "~/components/inspector-portal/PublishNotice";
import { useHubPickers } from "~/hooks/useHubPickers";
import { canSendReportFor, hubAccess, mayActOnThisInspection } from "~/lib/hub-access";
import { m } from "~/paraglide/messages";
import { useModalFetcher } from "~/hooks/useModalFetcher";
import { useEnsureHuman } from "~/components/OutboundVerification";
import type { action } from "~/routes/inspector-portal";
import type { HubLoaderData } from "~/lib/inspector-portal-loader.server";
import { reportActions, shouldShowPublishGate } from "~/lib/inspector-portal-report-actions";

export function useInspectionHubPage(data: HubLoaderData) {
  const {
    hub, smsConsent, reinspectCandidates, canPublishCap, canViewCommunication, scheduleOthers, userId, documents, people, isAdmin, versions,
    serviceCatalog, visits, visitTypes, suggestedTypeIds, role, statutoryForm, settings,
  } = data;
  // The picker lists (inspectors, role profiles, referral sources) load on first
  // use of the control that needs them, not with the page.
  const pickers = useHubPickers();
  // `peopleCard` is the read-only getPeopleCard() projection (client/agents/
  // inspector — still used for the header meta line + modal default emails);
  // `people` (destructured above) is the Task 3 editable inspection_people
  // list PeopleEditor renders. Two different shapes, hence the rename here.
  const { inspection, people: peopleCard, services, tenantSlug } = hub;
  const displayTz = useDisplayTimeZone();
  const fmt = useInspectionDateTimeFormat();
  const blocks = deriveBlockStates(hub);
  // Office staff run the booking, not the inspection: the order controls stay, the inspector's own ones stand down (~/lib/hub-access).
  const viewer = { isAdmin, scheduleOthers, userId, canPublishCap, role };
  const mayAct = mayActOnThisInspection(viewer, inspection.inspectorId);
  const canSendReport = canSendReportFor(viewer, inspection.inspectorId);
  const access = hubAccess({ role, status: inspection.status, reportStatus: inspection.reportStatus, mayAct, ...hub.lifecycle });
  const { canEditOrder } = access;
  const canEditReports = useCapability("editReports");
  const navigate = useNavigate();
  const revalidator = useRevalidator();

  // Documents (unified portal section ⑦) — client-side upload/delete against the
  // authed inspector document routes (same-origin → the JWT cookie auto-sends),
  // then revalidate the loader to refresh the list.
  const [docUploading, setDocUploading] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  // Same-frame guards: `docUploading` only lands after a render, so two drops in one frame would store the file
  // twice; and a second delete of the same document answers 404, which would show a false "delete failed".
  const docUploadLatch = useActionLatch(docUploading);
  const docDeleteInFlight = useRef(new Set<string>());

  const onDocUpload = async (
    file: File,
    opts: { category: DocumentCategory; visibility: DocumentVisibility; label?: string },
  ) => {
    setDocError(null);
    setDocUploading(true);
    try {
      const qs = new URLSearchParams({
        filename: file.name,
        category: opts.category,
        visibility: opts.visibility,
        ...(opts.label ? { label: opts.label } : {}),
      });
      const res = await fetch(`/api/inspections/${inspection.id}/documents?${qs}`, {
        method: "PUT",
        headers: {
          "content-type": file.type || "application/octet-stream",
          "content-length": String(file.size),
        },
        body: file,
      });
      if (!res.ok) {
        setDocError(m.inspections_hub_doc_upload_failed());
        return;
      }
      revalidator.revalidate();
    } catch {
      setDocError(m.inspections_hub_doc_upload_failed());
    } finally {
      setDocUploading(false);
    }
  };

  const onDocDelete = async (docId: string) => {
    if (docDeleteInFlight.current.has(docId)) return;
    docDeleteInFlight.current.add(docId);
    setDocError(null);
    try {
      const res = await fetch(`/api/inspections/${inspection.id}/documents/${docId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setDocError(m.inspections_hub_doc_delete_failed());
        return;
      }
      revalidator.revalidate();
    } catch {
      setDocError(m.inspections_hub_doc_delete_failed());
    } finally {
      docDeleteInFlight.current.delete(docId);
    }
  };

  // Track L (E) — SMS consent attestation. Dedicated fetcher (never share).
  const attestSms = useFetcher<typeof action>();
  const attesting = attestSms.state !== "idle";

  // Each mutation gets its own dedicated fetcher (B-17: never share fetchers
  // between mutations) and a modal that auto-closes on success — the loader
  // revalidation then refreshes the affected block. `useModalFetcher` collapses
  // that shared open-state + fetcher + error + close-on-success pattern.
  //  - send-agreement → refreshes agreementRequests
  //  - request-payment → refreshes the invoice block
  //  - publish → flips the Report card to Published + reveals the header link
  const agreementModal = useModalFetcher<typeof action>("send-agreement");
  const paymentModal = useModalFetcher<typeof action>("request-payment");
  const publishModal = useModalFetcher<typeof action>("publish");

  // Publish pre-flight (review item 1): the hub used to show only a count of
  // blocking defects — its payload carries { ready, blockingCount }. Before
  // opening the publish dialog, ask the same readiness endpoint the editor
  // calls, on demand; when defects block (or warn), show the editor's
  // PublishGateModal with the list instead.
  const [gateReadiness, setGateReadiness] = useState<PublishReadiness | null>(null);
  const [gateOpen, setGateOpen] = useState(false);
  const handlePublishClick = useCallback(async () => {
    const readiness = await createWebPublishReadiness().check(inspection.id);
    // Rating-model scheme v11.6, §4 — the publish modal's summary-check
    // section reads this same fresh check, whether or not the gate opened:
    // a clean readiness still carries summary rows, and the modal must show
    // them. Storing null clears a stale check from an earlier click.
    setGateReadiness(readiness);
    if (shouldShowPublishGate(readiness)) {
      setGateOpen(true);
      return;
    }
    publishModal.setOpen(true);
  }, [inspection.id, publishModal]);

  // IA-65 — signer management on the inspection. The send modal serializes its
  // signer rows into the action; the pre-sign modal is keyed by envelope id
  // (which row's "Sign now" was pressed) and closes itself on success.
  const ensureHuman = useEnsureHuman();
  // Same-frame guards: a repeat would email every signer a second signing request (send-agreement) or append a
  // second `agreement.inspector_signed` row to the e-sign audit log (inspector-sign), and the modal's `busy` only
  // lands after a render.
  const agreementLatch = useActionLatch(agreementModal.busy);
  const submitSendAgreement = async (payload: SendAgreementPayload) => {
    if (!(await ensureHuman())) return;
    agreementLatch(() => agreementModal.fetcher.submit(
      {
        intent: "send-agreement",
        agreementId: payload.agreementId,
        completionPolicy: payload.completionPolicy,
        signers: JSON.stringify(payload.signers),
      },
      { method: "post" },
    ));
  };

  // On-site signing: opening loads the signing surface (which find-or-creates
  // the envelope), the modal collects the signature, and the sign intent
  // records it. Load and sign get their own fetchers, like every mutation.
  const signOnSiteModal = useModalFetcher<typeof action>("sign-agreement");
  const loadAgreementFetcher = useFetcher<typeof action>();
  const signOnSiteLatch = useActionLatch(signOnSiteModal.busy);
  const openSignOnSite = () => {
    signOnSiteModal.setOpen(true);
    loadAgreementFetcher.submit({ intent: "load-agreement" }, { method: "post" });
  };
  const loadAgreementData = loadAgreementFetcher.data as
    | { intent?: string; ok?: boolean; error?: string; agreement?: OnSiteAgreement | null }
    | undefined;
  const onSiteAgreement =
    loadAgreementData?.intent === "load-agreement" ? loadAgreementData.agreement : undefined;
  const onSiteLoadError =
    loadAgreementData?.intent === "load-agreement" && loadAgreementData.ok === false
      ? loadAgreementData.error
      : undefined;
  const submitOnSiteSignature = (payload: AgreementSignPayload) => {
    signOnSiteLatch(() =>
      signOnSiteModal.fetcher.submit(
        {
          intent: "sign-agreement",
          signerId: payload.signerId,
          signatureBase64: payload.signatureBase64,
          ...(payload.onBehalfOf ? { onBehalfOf: payload.onBehalfOf } : {}),
          ...(payload.onBehalfDisclaimer
            ? { onBehalfDisclaimer: payload.onBehalfDisclaimer }
            : {}),
        },
        { method: "post" },
      ),
    );
  };

  const [preSigningId, setPreSigningId] = useState<string | null>(null);
  const preSignModal = useModalFetcher<typeof action>("inspector-sign");
  const preSignLatch = useActionLatch(preSignModal.busy);
  const submitPreSignature = (dataUri: string) => {
    preSignLatch(() => preSignModal.fetcher.submit(
      { intent: "inspector-sign", envelopeId: preSigningId ?? "", signatureBase64: dataUri },
      { method: "post" },
    ));
  };
  useEffect(() => {
    if (preSignModal.succeeded) setPreSigningId(null);
  }, [preSignModal.succeeded]);

  // Submit / return / unpublish — dedicated fetchers (B-17: never share).
  const submitReport = useFetcher<typeof action>();
  const returnReport = useFetcher<typeof action>();
  const submittingReport = submitReport.state !== "idle";
  const returningReport = returnReport.state !== "idle";
  const latchSubmit = useSubmitLatch(submitReport.state), latchReturn = useSubmitLatch(returnReport.state);

  // Create-re-inspection modal — its own dedicated fetcher (B-17). Only
  // published baselines can re-inspect. Unlike the other modals it does NOT
  // auto-close on success: the effect below navigates to the new inspection's
  // editor instead (mirrors the app's create-then-navigate flow).
  // "Send report" modal (Spec 2 Task 7) — its own dedicated fetcher (B-17:
  // never share fetchers between mutations) and a local open flag; the modal
  // component itself derives submitting/error/auto-close from the fetcher.
  const [sendReportOpen, setSendReportOpen] = useState(false);
  // Bumped by the Send report dialog's "Add person" button; PeopleEditor opens its own dialog on each change.
  const [addPersonSignal, setAddPersonSignal] = useState(0);
  const sendReportFetcher = useFetcher<typeof action>();
  const [sendSmsOpen, setSendSmsOpen] = useState(false);
  const sendSmsFetcher = useFetcher<typeof action>();

  const reinspectModal = useModalFetcher<typeof action>("create-reinspection", { closeOnSuccess: false });
  const createReinspection = reinspectModal.fetcher;
  useEffect(() => {
    if (
      createReinspection.state === "idle" &&
      createReinspection.data?.intent === "create-reinspection" &&
      createReinspection.data.ok &&
      createReinspection.data.newId
    ) {
      const newId = createReinspection.data.newId;
      reinspectModal.setOpen(false);
      // Mirror the new-inspection wizard: a freshly created draft lands in the
      // editor so the inspector can start filling out the carried-forward items.
      navigate(`/inspections/${newId}/edit`);
    }
  }, [createReinspection.state, createReinspection.data, navigate]);

  // Shipped-to-client: gates the header "View report" link and the card body.
  const reportShipped = isReportShipped(hub);
  // A published report open for "Edit and republish": clients still read its latest version (its version count is that number).
  const primaryReport = hub.reports?.find((r) => r.kind === "primary");
  const primaryEditingAgain = reportShipped && primaryReport?.editingAgain === true;

  // When the report was last published. The Report card states this instead of
  // claiming a delivery nothing here records.
  const publishedAt = latestPublishedAt(versions);

  // Post-publish confirmation. `succeeded` is already this intent's own success
  // (`useModalFetcher` checks `data.intent === "publish" && data.ok`), so no
  // payload field has to be probed to discriminate it. PublishNotice owns the
  // dismissal.
  const publishNotice = publishModal.succeeded;

  // Item 3 — what the last publish submit chose, snapshotted by the modal at
  // submit time (see PublishReportModal.onPublishSubmit). The banner reads
  // this, not the live report state: after the publish the report is
  // published again and `primaryEditingAgain` is false.
  const [lastPublishNotice, setLastPublishNotice] = useState<PublishNoticeChoice | null>(null);

  // `publish` is the user's permission; the report's own eligibility lives in
  // canPublish, which reportShipped above reads.
  const reportActionList = reportActions({ publish: canPublishCap && access.canAct, edit: canEditReports }, inspection.reportStatus, primaryEditingAgain);

  // IA-40 — when a version already exists, the next publish increments to
  // versionNumber > 1 (an amendment), so the publish modal asks what changed.
  const nextPublishIsAmendment = versions.length > 0;

  // Incomplete content: drives the count line, the "resolve" link, and whether
  // the action row has anything to hold.
  const reportBlockersPending =
    inspection.reportStatus === REPORT_STATUS.IN_PROGRESS &&
    !hub.publishReadiness.ready &&
    hub.publishReadiness.blockingCount > 0;

  // IA-95 — the server redacts money when the caller lacks the matching money
  // capability, so ABSENCE is the signal. We deliberately do NOT ship a second
  // copy of the capability to the client to branch on: a client-side flag can
  // disagree with what the server actually sent, whereas absence cannot — it IS
  // what was sent. One source of truth, and it is the payload.
  const canSeeMoney = inspection.price !== undefined;

  // Invoice amount the SERVER will request — same money authority chain as the
  // endpoint (invoice > Σ services > inspections.price). Drives the modal amount
  // and the card's headline figure. Undefined when money is redacted.
  const invoiceAmountCents = canSeeMoney
    ? getEffectivePriceCents({
        invoiceAmountCents: hub.invoice?.amountCents ?? null,
        serviceLines: services.map((s) => ({ priceSnapshot: s.priceCents ?? 0 })),
        inspectionPriceCents: inspection.price ?? 0,
      })
    : undefined;
  // What a request would ask for: the billed total minus money already received (the
  // server's ledger figure). Undefined whenever either side is redacted.
  const requestableCents =
    invoiceAmountCents !== undefined && typeof hub.receivedCents === "number"
      ? Math.max(0, invoiceAmountCents - hub.receivedCents)
      : undefined;
  const invoicePaid = hub.invoice?.status === "paid";
  // "sent" and "partial" both mean the request has gone out — show resend + link.
  const invoiceSent = hub.invoice?.status === "sent" || hub.invoice?.status === "partial";

  return {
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
    versions,
    reinspectCandidates,
    pickers,
    inspection,
    peopleCard,
    services,
    tenantSlug,
    displayTz,
    fmt,
    blocks,
    canSendReport,
    access,
    canEditOrder,
    canEditReports,
    navigate,
    docUploading,
    docError,
    docUploadLatch,
    onDocUpload,
    onDocDelete,
    attestSms,
    attesting,
    agreementModal,
    paymentModal,
    publishModal,
    gateReadiness,
    gateOpen,
    setGateOpen,
    handlePublishClick,
    submitSendAgreement,
    setPreSigningId,
    preSigningId,
    preSignModal,
    submitPreSignature,
    signOnSiteModal,
    openSignOnSite,
    onSiteAgreement,
    onSiteLoadError,
    onSiteLoading: loadAgreementFetcher.state !== "idle",
    submitOnSiteSignature,
    submitReport,
    returnReport,
    submittingReport,
    returningReport,
    latchSubmit,
    latchReturn,
    setSendReportOpen,
    sendReportOpen,
    addPersonSignal,
    setAddPersonSignal,
    sendReportFetcher,
    setSendSmsOpen,
    sendSmsOpen,
    sendSmsFetcher,
    reinspectModal,
    reportShipped,
    primaryReport,
    primaryEditingAgain,
    publishedAt,
    publishNotice,
    lastPublishNotice,
    setLastPublishNotice,
    reportActionList,
    nextPublishIsAmendment,
    reportBlockersPending,
    canSeeMoney,
    invoiceAmountCents,
    requestableCents,
    invoicePaid,
    invoiceSent,
  };
}

/** Everything the hub page and its cards/modals read from the page state. */
export type HubPageState = ReturnType<typeof useInspectionHubPage>;
