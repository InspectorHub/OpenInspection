/**
 * The hub page's modals (agreement, pre-sign, payment, publish, gate,
 * send-report, send-sms, create-reinspection), extracted from
 * app/routes/inspector-portal.tsx. Takes the page state as a single prop.
 * Behavior unchanged.
 */
import { PublishGateModal } from "@core/field-ui/components/editor/PublishGateModal";
import { formatCents } from "~/lib/hub-blocks";
import { editorJumpHref } from "~/lib/editor-jump-href";
import { INSPECTION_STATUS } from "~/lib/status";
import { Modal } from "@core/shared-ui";
import { SendAgreementModal } from "~/components/agreements/SendAgreementModal";
import { SignaturePad } from "@core/field-ui/components/SignaturePad";
import { RequestPaymentModal } from "~/components/inspector-portal/RequestPaymentModal";
import { PublishReportModal } from "~/components/inspector-portal/PublishReportModal";
import { CreateReinspectionModal } from "~/components/inspector-portal/CreateReinspectionModal";
import { SendReportModal } from "~/components/inspection/SendReportModal";
import { SendSmsModal } from "~/components/inspection/SendSmsModal";
import { COURTESY_TRANSLATION_LOCALE } from "~/lib/courtesy-locale";
import { AgreementSignModal, HubUiProvider } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";
import { SanitizedHtml } from "~/components/SanitizedHtml";
import { AgreementLanguageDisclosure } from "~/components/agreements/AgreementLanguageDisclosure";
import { m } from "~/paraglide/messages";
import type { HubPageState } from "~/hooks/useInspectionHubPage";

export function HubModals({ page }: { page: HubPageState }) {
  const {
    hub,
    reinspectCandidates,
    people,
    inspection,
    peopleCard,
    navigate,
    agreementModal,
    paymentModal,
    publishModal,
    handlePublishClick,
    gateReadiness,
    gateOpen,
    setGateOpen,
    submitSendAgreement,
    preSigningId,
    setPreSigningId,
    preSignModal,
    submitPreSignature,
    signOnSiteModal,
    onSiteAgreement,
    onSiteLoadError,
    onSiteLoading,
    submitOnSiteSignature,
    sendReportOpen,
    setSendReportOpen,
    setAddPersonSignal,
    sendReportFetcher,
    sendSmsOpen,
    setSendSmsOpen,
    sendSmsFetcher,
    reinspectModal,
    primaryEditingAgain,
    setLastPublishNotice,
    nextPublishIsAmendment,
    invoiceAmountCents,
    requestableCents,
    invoiceSent,
    statutoryForm,
  } = page;

  return (
    <>
      {/* Send-agreement modal — the shared multi-signer modal (IA-65). Seeded
          with the inspection's primary client so the single-signer case stays
          one click, but a co-client or agent can be added without leaving. */}
      <SendAgreementModal
        open={agreementModal.open}
        templates={hub.agreements}
        initialSigners={
          peopleCard.client?.email
            ? [{ name: peopleCard.client.name || peopleCard.client.email, email: peopleCard.client.email, role: "client" }]
            : undefined
        }
        busy={agreementModal.busy}
        onSend={submitSendAgreement}
        onClose={() => agreementModal.setOpen(false)}
      />
      {agreementModal.error && (
        <p className="text-[12px] font-medium text-ih-bad-fg">{agreementModal.error}</p>
      )}

      {/* Inspector pre-sign — the envelope-level signature an inspector applies
          before the client sees it. Moved off the Library page with the rest of
          signer management (IA-65). */}
      <Modal
        open={!!preSigningId}
        onClose={() => setPreSigningId(null)}
        title={m.library_agreements_sign_title()}
      >
        <p className="text-sm text-ih-fg-3 mb-4">{m.library_agreements_sign_desc()}</p>
        <SignaturePad
          onSubmit={submitPreSignature}
          onCancel={() => setPreSigningId(null)}
          label={m.library_agreements_save_signature()}
        />
        {preSignModal.error && <p className="text-sm text-ih-bad-fg mt-3">{preSignModal.error}</p>}
      </Modal>

      {/* On-site signing — hand the device to the signer. The surface is
          loaded on open (find-or-create envelope); until it arrives, and
          when there is no template to sign, the modal says so plainly. */}
      {signOnSiteModal.open &&
        (onSiteAgreement ? (
          <HubUiProvider messages={hubMessages}>
            <AgreementSignModal
              open
              agreementName={onSiteAgreement.name}
              signers={onSiteAgreement.signers}
              content={
                <SanitizedHtml
                  className="ih-agreement-prose max-w-none text-ih-fg-3 leading-relaxed"
                  html={onSiteAgreement.content}
                />
              }
              disclosure={<AgreementLanguageDisclosure className="rounded-lg" />}
              submitting={signOnSiteModal.busy}
              error={signOnSiteModal.error ?? null}
              onSign={submitOnSiteSignature}
              onClose={() => signOnSiteModal.setOpen(false)}
            />
          </HubUiProvider>
        ) : (
          <Modal
            open
            onClose={() => signOnSiteModal.setOpen(false)}
            title={m.agreement_sign_on_site_title()}
          >
            <p className="text-sm text-ih-fg-3">
              {onSiteLoading
                ? m.common_loading()
                : onSiteAgreement === null
                  ? m.agreement_sign_no_template()
                  : (onSiteLoadError ?? m.agreement_sign_load_failed())}
            </p>
          </Modal>
        ))}

      {/* Request-payment modal — shared Modal primitive (no window.confirm) */}
      <RequestPaymentModal
        open={paymentModal.open}
        recipientEmail={peopleCard.client?.email ?? ""}
        amountLabel={formatCents(requestableCents ?? invoiceAmountCents, { currency: hub.invoice?.currency })}
        resend={invoiceSent}
        fetcher={paymentModal.fetcher}
        submitting={paymentModal.busy}
        error={paymentModal.error}
        onClose={() => paymentModal.setOpen(false)}
      />

      {/* Publish modal — shared Modal primitive (no window.confirm) */}
      <PublishReportModal
        open={publishModal.open}
        isAmendment={nextPublishIsAmendment}
        noticeChoice={primaryEditingAgain}
        courtesyTranslationEnabled={inspection.courtesyTranslationEnabled ?? false}
        courtesyTranslationLocale={COURTESY_TRANSLATION_LOCALE}
        clientPrefersTranslation={inspection.clientLocale === COURTESY_TRANSLATION_LOCALE}
        autoSign={inspection.autoSignOnPublish ?? false}
        orderCompleted={inspection.status === INSPECTION_STATUS.COMPLETED}
        blockingCount={hub.publishReadiness.blockingCount}
        paymentRequired={inspection.paymentRequired}
        agreementRequired={inspection.agreementRequired}
        fetcher={publishModal.fetcher}
        submitting={publishModal.busy}
        error={publishModal.error}
        onClose={() => publishModal.setOpen(false)}
        onPublishSubmit={setLastPublishNotice}
        // #496 — the unresolved count is a way back to the list, not a dead
        // number: re-running the readiness check re-opens the gate modal
        // with the tappable rows when anything still blocks.
        onShowBlockers={() => {
          publishModal.setOpen(false);
          void handlePublishClick();
        }}
        // Rating-model scheme v11.6, §4 — the summary-check section, from
        // the same fresh readiness check the Publish button just ran. The
        // jump leaves the Hub for the editor at that item; the modal closes
        // with the route, and re-entering publish re-runs the check, so a
        // fixed item has dropped out of the list.
        summaryCheck={gateReadiness?.summaryCheck ?? null}
        recallCheck={gateReadiness?.recallCheck ?? null}
        summaryNc={statutoryForm.available}
        onJumpToSummaryItem={(row) => navigate(editorJumpHref(inspection.id, { sectionId: row.sectionId, itemId: row.itemId }))}
      />

      {/* Publish pre-flight gate — the defect list the hub used to show only
          as a count, in the editor's own PublishGateModal. onJump navigates
          into the editor AT the defect (#496): its section/item, with the
          missing field focused. onProceed is
          the IA-7 warning path ("Publish anyway") — it opens the publish
          dialog with the soft gaps acknowledged. */}
      <PublishGateModal
        open={gateOpen}
        readiness={gateReadiness}
        onClose={() => setGateOpen(false)}
        onProceed={() => {
          setGateOpen(false);
          publishModal.setOpen(true);
        }}
        onJump={(b) => {
          setGateOpen(false);
          navigate(editorJumpHref(inspection.id, {
            sectionId: b.sectionId,
            itemId: b.itemId,
            defectId: b.cannedId,
            field: b.missing[0],
          }));
        }}
        onJumpToSummaryItem={(row) => {
          setGateOpen(false);
          navigate(editorJumpHref(inspection.id, { sectionId: row.sectionId, itemId: row.itemId }));
        }}
      />

      {/* Send-report modal — shared Modal primitive (no window.confirm). Only
          mounted while open (SendReportModal always renders its Modal as
          open — see its own doc comment). */}
      {sendReportOpen && (
        <SendReportModal
          people={people}
          fetcher={sendReportFetcher}
          onClose={() => setSendReportOpen(false)}
          onAddPerson={() => {
            setSendReportOpen(false);
            setAddPersonSignal((n) => n + 1);
          }}
          // #505 — the double-notify warning: the dialog loads the Outbox
          // delivery rows and warns when the automation already reached (or
          // queued) a ticked person for this version (publishedAt is
          // seconds; the warning bounds on epoch-ms).
          inspectionId={inspection.id}
          publishedAtMs={page.publishedAt != null ? page.publishedAt * 1000 : null}
        />
      )}

      {sendSmsOpen && (
        <SendSmsModal
          people={people}
          fetcher={sendSmsFetcher}
          onClose={() => setSendSmsOpen(false)}
        />
      )}

      {/* Create-re-inspection modal — shared Modal primitive (no window.confirm) */}
      <CreateReinspectionModal
        open={reinspectModal.open}
        candidates={reinspectCandidates}
        fetcher={reinspectModal.fetcher}
        submitting={reinspectModal.busy}
        error={reinspectModal.error}
        onClose={() => reinspectModal.setOpen(false)}
      />
    </>
  );
}
