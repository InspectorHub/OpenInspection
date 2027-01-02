import { useEffect, useState } from "react";
import { Link, type useFetcher } from "react-router";
import { useHumanGatedSubmit } from "~/components/OutboundVerification";
import { Modal, Button, Checkbox, Textarea } from "@core/shared-ui";
import { SummaryChecklist } from "@core/field-ui/components/editor/SummaryChecklist";
import { RecallCheckSection } from "@core/field-ui/components/editor/PublishGateModal";
import type { PublishReadiness } from "@core/field-ui/shared/types";
import type { SummaryCheckResult, SummaryCheckRow } from "@core/field-ui/shared/summary-check";
import type { action } from "~/routes/inspector-portal";
import { m } from "~/paraglide/messages";

/* ------------------------------------------------------------------ */
/*  Publish-report modal                                              */
/* ------------------------------------------------------------------ */

const FORM_ID = "ih-publish-report-form";

export function PublishReportModal({
  open,
  isAmendment,
  noticeChoice = false,
  courtesyTranslationEnabled,
  courtesyTranslationLocale,
  clientPrefersTranslation,
  autoSign,
  orderCompleted,
  blockingCount,
  summaryCheck,
  summaryNc,
  recallCheck,
  onJumpToSummaryItem,
  paymentRequired = false,
  agreementRequired = false,
  fetcher,
  submitting,
  error,
  onClose,
  onPublishSubmit,
  onShowBlockers,
}: {
  open: boolean;
  /** IA-40 — this publish creates versionNumber > 1; ask what changed. */
  isAmendment: boolean;
  /**
   * #484 — whether the server will honour the notice choice for this publish:
   * the report was reopened with "Edit and republish" (in progress, published
   * once). Separate from `isAmendment`, which only decides whether the dialog
   * asks what changed: a republish after a retract has earlier versions but is
   * a fresh delivery the automation rules decide, so it offers no choice. Same
   * name and meaning as the editor's PublishModal prop.
   */
  noticeChoice?: boolean;
  /**
   * #23 — whether this workspace may PRODUCE a courtesy translation.
   *
   * The opt-in renders only when it may. Offering a control that the server
   * would refuse is the "a page must never offer an action the API refuses"
   * rule, and here the refusal costs a publish's worth of confusion.
   */
  courtesyTranslationEnabled: boolean;
  /** The locale a translation would be produced in, e.g. `es-419`. */
  courtesyTranslationLocale: string;
  /**
   * True when the client's own preferred language is the one a translation
   * would be produced in.
   *
   * A NUDGE and nothing more. It never pre-ticks the box: producing a
   * translation spends money, and a default that spends it is a decision the
   * product made on somebody's behalf.
   */
  clientPrefersTranslation: boolean;
  /**
   * #506 — whether the inspector signature is auto-applied on publish, the
   * stored flag the box defaults from. Same choice the editor's PublishModal
   * offers, in the same words (`editor_publish_autosign`); the action PATCHes
   * it before publishing, so ticking here signs THIS publish.
   */
  autoSign: boolean;
  /**
   * Whether the on-site work is already marked complete. When it is not,
   * the footer offers a default-ticked "Mark complete" box beside Cancel
   * and "Publish report", mirroring the editor modal's footer.
   */
  orderCompleted: boolean;
  /**
   * How many items the report-status gate still counts as unresolved.
   *
   * SHOWN, NEVER ENFORCED. The hub card beside the Publish button already
   * counted these, but the modal that performs the publish said nothing about
   * them — so the last screen before an outward-facing act was the one screen
   * with the least information, while publishing from the editor showed a list.
   *
   * It does not disable the submit. A completeness check is a reminder, not a
   * precondition: an inspector may have good reason to publish with an item
   * left open, so the count informs and the decision stays theirs.
   *
   * A count and not a list because the list lives one step earlier: the
   * Publish button runs the readiness endpoint on demand and shows the
   * editor's PublishGateModal with the defects before this modal ever opens.
   *
   * The summary check is the deliberate exception (rating-model scheme
   * v11.6, §4): the same fresh readiness check carries its rows, so this
   * modal lists them in `summaryCheck` below, with a jump to the editor
   * for each row. The defect list stays one step earlier; the summary
   * list is here because the Hub is where the publisher decides.
   */
  blockingCount: number;
  /**
   * Rating-model scheme v11.6, §4 — the summary check, from the same fresh
   * readiness check the Publish button ran (see HubModals): defect-rated
   * items with no included driving defect comment (pending) and ignored
   * ones. Null when the check could not be made — the section hides, and
   * publishing proceeds exactly as before. Shown, never enforced: the list
   * informs and the decision stays the publisher's.
   */
  summaryCheck?: SummaryCheckResult | null;
  /**
   * Rating-model scheme v11.6, §4 — NC inspections (the Hub loader's
   * statutory determination) render the summary section in warning style
   * with the statute citation; the list still never blocks publishing.
   */
  summaryNc?: boolean;
  /**
   * Equipment recall readiness from the same fresh check: unchecked
   * equipment and duplicate serials. The gate modal prompts first; this
   * section keeps the prompt in front of the publisher who chose
   * "Publish anyway", exactly as the summary section does. Shown, never
   * enforced.
   */
  recallCheck?: PublishReadiness["recallCheck"] | null;
  /**
   * Rating-model scheme v11.6, §4 — jump from a summary-check row to its
   * item in the editor. The modal closes with the route; re-entering
   * publish re-runs the readiness check, so a fixed item has dropped out
   * of the list.
   */
  onJumpToSummaryItem?: (row: SummaryCheckRow) => void;
  /**
   * #497 — the ACTUAL delivery-gate state from the inspection row, shown
   * here so the publisher sees what will really hold the report. The
   * signature/payment checkboxes that used to sit here posted
   * requireSignature/requirePayment, which the publish endpoint accepts
   * but never uses — ticking them changed nothing. The gates are set by
   * GateToggle on the hub cards (payment on the Invoice card, agreement
   * with the agreements); this box only STATES them, with a link to the
   * control that actually writes each one. Clicking a link closes the
   * modal and jumps to that gate.
   */
  paymentRequired?: boolean;
  agreementRequired?: boolean;
  fetcher: ReturnType<typeof useFetcher<typeof action>>;
  submitting: boolean;
  error: string | undefined;
  onClose: () => void;
  /**
   * Item 3 — what this submit is, reported while the form still knows. The
   * banner cannot recover it after the publish: the loader revalidates and
   * the report is no longer "editing again", so `noticeChoice` is false by
   * the time the confirmation renders. The human gate re-fires the submit
   * via requestSubmit, so this runs twice with the same values; the second
   * run is the real one.
   */
  onPublishSubmit?: (choice: { offered: boolean; notified: boolean }) => void;
  /**
   * #496 — where the unresolved count goes. Omitting it leaves the count a
   * plain sentence; the hub passes a re-run of the readiness check, which
   * re-opens the gate modal with the tappable defect list when anything
   * still blocks.
   */
  onShowBlockers?: () => void;
}) {
  const gatedSubmit = useHumanGatedSubmit();
  // #506 — which footer button submitted this form. React STATE, not the
  // submitter's name/value: the human gate re-fires the submit with a bare
  // requestSubmit(), so a submitter value would be lost on the real submit.
  // State is safe where an imperative write was not: a click is a discrete
  // event, so React flushes the update synchronously before the browser's
  // default submit action runs — and the gate's macrotask before the re-fire
  // leaves further margin. (A ref + onClick write was tried first and the
  // probe showed the value never moved: the write raced the submit.)
  // Marking the on-site work complete is the usual end of a job, so the box
  // starts ticked every time the dialog opens; unticking publishes without
  // it. The editor's publish dialog makes the same default.
  const [markComplete, setMarkComplete] = useState(true);
  useEffect(() => { if (open) setMarkComplete(true); }, [open]);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={m.hub_publish_title()}
      footer={
        <>
          {!orderCompleted && (
            <div className="mr-auto flex items-center">
              <Checkbox
                label={m.editor_publish_mark_complete()}
                checked={markComplete}
                onChange={(e) => setMarkComplete(e.target.checked)}
              />
            </div>
          )}
          <Button variant="ghost" onClick={onClose}>
            {m.common_cancel()}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={FORM_ID}
            pending={submitting}
          >
            {submitting ? m.hub_publish_pending() : m.hub_publish_submit()}
          </Button>
        </>
      }
    >
      <fetcher.Form
        id={FORM_ID}
        method="post"
        className="space-y-3"
        onSubmit={(e) => {
          onPublishSubmit?.({
            offered: noticeChoice,
            notified: new FormData(e.currentTarget).get("notifyClient") === "on",
          });
          // `gatedSubmit` returns a promise (the human gate is async); the
          // form's own submit already happened — nothing awaits it here.
          void gatedSubmit(e);
        }}
      >
        <input type="hidden" name="intent" value="publish" />
        <input type="hidden" name="markComplete" value={!orderCompleted && markComplete ? "true" : "false"} />
        {blockingCount > 0 && (onShowBlockers ? (
          <button
            type="button"
            onClick={onShowBlockers}
            className="w-full text-left rounded-md border border-ih-watch bg-ih-watch-bg px-3 py-2 text-[12px] text-ih-watch-fg hover:underline"
          >
            {m.hub_publish_unresolved({ count: blockingCount })}
          </button>
        ) : (
          <p className="rounded-md border border-ih-watch bg-ih-watch-bg px-3 py-2 text-[12px] text-ih-watch-fg">
            {m.hub_publish_unresolved({ count: blockingCount })}
          </p>
        ))}
        {/* Rating-model scheme v11.6, §4 — the summary check: the same
            shared checklist the editor's gate modal renders, so the two
            lists cannot drift. Pending rows first, ignored behind the
            expandable row; a row's button leaves for the editor. */}
        {summaryCheck && (summaryCheck.pending.length > 0 || summaryCheck.ignored.length > 0) && onJumpToSummaryItem && (
          <div className="overflow-hidden rounded-md border border-ih-border">
            <SummaryChecklist
              summary={summaryCheck}
              nc={summaryNc}
              onJump={onJumpToSummaryItem}
              testIdPrefix="hub-publish-summary"
            />
          </div>
        )}
        {recallCheck && (recallCheck.unchecked.length > 0 || recallCheck.duplicateSerials.length > 0) && (
          <div className="overflow-hidden rounded-ih-card border border-ih-border">
            <RecallCheckSection recall={recallCheck} />
          </div>
        )}
        {/* #497 — the actual gate state, stated not toggled. */}
        <div
          data-testid="publish-gate-state"
          className="rounded-md border border-ih-border bg-ih-bg-muted px-3 py-2 text-[12px] text-ih-fg-2 space-y-1"
        >
          <p className="text-[11px] font-bold uppercase tracking-wider text-ih-fg-3">
            {m.hub_publish_gate_heading()}
          </p>
          {paymentRequired && (
            <p>
              {m.hub_publish_gate_held_payment()}{" "}
              <a href="#hub-gate-payment" onClick={onClose} className="font-bold text-ih-primary hover:underline">
                {m.hub_publish_gate_change_payment()}
              </a>
            </p>
          )}
          {agreementRequired && (
            <p>
              {m.hub_publish_gate_held_agreement()}{" "}
              <a href="#hub-gate-agreement" onClick={onClose} className="font-bold text-ih-primary hover:underline">
                {m.hub_publish_gate_change_agreement()}
              </a>
            </p>
          )}
          {!paymentRequired && !agreementRequired && <p>{m.hub_publish_gate_none()}</p>}
        </div>
        {/* No theme picker — rides the editor's effective default (server
            'modern'); the action sends theme:"modern" explicitly. */}

        {/* F79 — this STATES who will be told, where two switches used to ask.
            `notifyClient` / `notifyAgent` were posted, accepted, and read by
            nothing: delivery is the workspace's `report.published` automation
            rules' decision, and the publish audit row recorded the flag as given,
            so a publish ticked "notify nobody" was written down as one that
            notified nobody while every rule fired anyway.
            Dropping the switches silently would leave the question they asked
            unanswered, so the answer — and the address that decides it — is said
            plainly instead. Sentence, not a disabled control: there is nothing
            here to operate.
            #484 — one choice is back, for revisions only: the server now
            honours `notifyClient` on an amendment (it decides whether the
            `report.amended` rules fire at all), so a revision offers the same
            unchecked-by-default box the editor's PublishModal does. A first
            publish, and a republish after a retract, keep the sentence above:
            the rules decide, and there is no box to tick. */}
        {/* The same two lines the editor's publish dialog shows: what
            publishing achieves, and that it emails nothing by itself. */}
        <p className="text-[13px] text-ih-fg-3" data-testid={noticeChoice ? undefined : "publish-notify-automation"}>
          {m.report_publish_body_finalize()}
          <span className="block mt-2">
            {noticeChoice ? m.report_publish_body_delivery_amendment() : m.report_publish_body_delivery()}{" "}
            {!noticeChoice && (
              <Link to="/settings/automations" className="font-bold text-ih-primary hover:underline">
                {m.hub_publish_notify_automation_link()}
              </Link>
            )}
          </span>
        </p>
        {noticeChoice && (
          <Checkbox
            name="notifyClient"
            label={m.editor_publish_notify_client()}
            defaultChecked={false}
          />
        )}

        {/* #506 — the signature/payment gate checkboxes are GONE. They posted
            requireSignature/requirePayment, which the publish endpoint accepts
            but never uses (the validation schema says so outright), so ticking
            them changed nothing about what the client must do before viewing
            — a dead control in the F79 shape. The gates are set by GateToggle
            on the hub card beside the Publish button, which is the control
            that actually writes them, with its own permission rule. */}
        <Checkbox
          name="autoSignOnPublish"
          label={m.editor_publish_autosign()}
          defaultChecked={autoSign}
        />

        {/* #23 — the per-publish opt-in. DEFAULT OFF, and it is a checkbox
            rather than a default because producing a translation spends money
            and the decision stays with whoever incurs it. The value posted is
            the LOCALE, so the server is told what was asked for rather than
            having to guess from a boolean. */}
        {courtesyTranslationEnabled && (
          <div>
            <Checkbox
              name="translateTo"
              value={courtesyTranslationLocale}
              label={m.courtesy_translation_publish_optin()}
              defaultChecked={false}
            />
            {/* The nudge. A fact about the recipient, stated once, next to the
                control it is relevant to — never a pre-ticked box. */}
            {clientPrefersTranslation && (
              <p className="text-[12px] text-ih-fg-3 mt-1 ml-6" data-testid="courtesy-translation-nudge">
                {m.courtesy_translation_publish_nudge()}
              </p>
            )}
          </div>
        )}

        {isAmendment && (
          <Textarea
            label={m.inspections_hub_publish_summary_label()}
            name="summary"
            rows={3}
            maxLength={500}
            placeholder={m.inspections_hub_publish_summary_ph()}
          />
        )}

        {error && <p className="text-[12px] font-medium text-ih-bad-fg">{error}</p>}
      </fetcher.Form>
    </Modal>
  );
}
