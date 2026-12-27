import { useEffect, useRef, useState } from "react";
import { Modal, Button, Banner, buttonClasses, useActionLatch, Checkbox, Textarea } from "@core/shared-ui";
import { m } from "../../i18n";
import { formatShapedDateTime } from "../../shared/format-date";
import { INSPECTION_STATUS_COMPLETED } from "../../shared/inspection-status";
import { useFieldDataSource } from "../../context";
import type { PublishExtras } from "../../hooks/usePublishFlow";

export interface PublishModalProps {
 open: boolean;
 /** Names this inspection's detail page in the receipt, through `urls.editorPath`. */
 inspectionId: string;
 progress: { rated: number; total: number; pct: number };
 status: string;
 publishError: string | null;
 /**
  * #50 — the pre-flight readiness check could not be made (offline, blocked, host has none).
  * Publishing still proceeds, but the skip must be visible in the dialog rather than silent.
  */
 readinessUnavailable?: boolean;
 /**
  * #51 — host route to the work list's "Needs attention" bucket for stuck uploads, offered
  * only when a publish was refused. Absent hides the shortcut.
  */
 onViewWaitingUploads?: () => void;
 isSubmitting: boolean;
 onClose: () => void;
 /**
  * The instant a new company's cooling window closes, when the editor data has
  * one (`EditorData.outboundCoolingWindow`). Null or absent shows no notice.
  */
 coolingUnlockAtMs?: number | null;
 /**
  * Publish the report. `markComplete` also closes the order axis first, and
  * `extras` carries the fields collected below — the owning route must send them
  * with the publish, not beside it.
  */
 onPublish: (markComplete: boolean, extras: PublishExtras) => void;
 /**
  * Whether the next publish creates version > 1 — i.e. this is a REVISION.
  *
  * Decides whether the dialog asks what changed. The endpoint has accepted a
  * per-publish revision reason all along (`summary`, max 500, stored on the new
  * `report_versions` row and surfaced as the amendment trail's reason and in the
  * amendment email), and this dialog offered no way to type one — so every
  * revision ever published from the editor recorded `null`, and the amendment
  * email's "what changed" line was blank by construction.
  *
  * ── THE NOTIFY CHOICE IS FOR REVISIONS ONLY ─────────────────────────────────
  * F79 removed the old `notifyClient` / `notifyAgent` switches because the endpoint ignored them while the audit row
  * recorded them. One choice is back and it is honoured: on a REVISION the inspector decides here whether the client is
  * told that the report was updated (unchecked by default, so a revision tells nobody unless asked). A first publish has
  * no such box: the workspace's own report-published rules decide, as before. There is no agent switch.
  */
 isAmendment: boolean;
 /**
  * Whether the server will honour the notice choice for this publish: the report was reopened with "Edit and republish"
  * (in progress, published once). Separate from `isAmendment`, which only decides whether the dialog asks what changed:
  * a republish after a retract has earlier versions but is a fresh delivery the automation rules decide, so it offers no
  * choice and the dialog says nothing about notices beyond the first-publish sentence.
  */
 noticeChoice?: boolean;
 /** Set when the server answered the last publish as unchanged: the version still current. The receipt says nothing was published. */
 unchangedSinceVersion?: number | null;
 /**
  * The host's report-view address for this inspection (the same channel the
  * editor header's preview uses), offered as "View report" on the receipt.
  * Null or absent hides it unless `publishedReportUrl` supplies an address.
  */
 reportViewHref?: string | null;
 /**
  * The report address the publish endpoint answered with, carried through
  * every layer instead of dropped. The receipt's fallback "View report"
  * target when the host gave no report-view address.
  */
 publishedReportUrl?: string | null;
 /**
  * Whether this viewer may send the report from the inspection page. The
  * receipt's primary "Send report" link appears only when they may — a
  * control the next page would refuse is a dead end. Absent hides it.
  */
 canSendReport?: boolean;
 /** Whether to auto-sign the report on publish. */
 autoSign: boolean;
 /** Handler for the auto-sign checkbox. */
 onAutoSignToggle: (checked: boolean) => void;
 /**
  * #506 — whether this workspace may PRODUCE a courtesy translation (#23).
  * The opt-in renders only when it may, same power the hub modal has.
  * Offering a control the server would refuse is the "a page must never offer
  * an action the API refuses" rule, and here the refusal costs a publish's
  * worth of confusion.
  */
 courtesyTranslationEnabled?: boolean;
 /** The locale a translation would be produced in, e.g. `es-419`. */
 courtesyTranslationLocale?: string;
 /**
  * True when the client's own preferred language is the one a translation
  * would be produced in. A NUDGE and nothing more: it never pre-ticks the
  * box, because producing a translation spends money.
  */
 clientPrefersTranslation?: boolean;
}

export function PublishModal({ open, inspectionId, progress, status, publishError, readinessUnavailable = false, onViewWaitingUploads, isSubmitting, onClose, onPublish, autoSign, onAutoSignToggle, isAmendment, noticeChoice = false, unchangedSinceVersion = null, reportViewHref = null, publishedReportUrl = null, canSendReport = false, coolingUnlockAtMs, courtesyTranslationEnabled = false, courtesyTranslationLocale = "es-419", clientPrefersTranslation = false }: PublishModalProps) {
 // The order lifecycle does not gate publishing (report and order axes are
 // independent). When the on-site work is not yet marked complete, offer an
 // advisory choice — do both, or just publish — but never block.
 const notCompleted = status !== INSPECTION_STATUS_COMPLETED;
 // The outbound cooling window holds client email for a company's
 // first 24 hours. Said HERE, on the button that sets the expectation, because
 // the account-wide banner answers a different question: it says the window
 // exists, not that THIS publish is about to land in it. Publishing itself is
 // unaffected — the report goes live, and the person is asked to confirm they are
 // a person before the client email goes out; the wording never promises a loss.
 //
 // Same `unlockAtMs` the banner reads, so the two cannot name different times;
 // it is non-null only while the window is open, and the server decides that
 // (see resolveCoolingWindowForSession) — no clock arithmetic here.
 const { session, urls } = useFieldDataSource();
 const unlockAtMs = coolingUnlockAtMs ?? null;
 // The viewer's own zone and clock, as the workspace chrome shows them.
 const { timeZone: sessionZone, locale, dateFormat, timeFormat } = session();
 const timeZone = sessionZone ?? "UTC";
 const dtFormat = { locale, dateFormat, timeFormat };

 /* ---------------------------------------------------------------- */
 /* The receipt (the publish that told nobody anything)              */
 /* ---------------------------------------------------------------- */
 /**
  * Publishing used to produce NO acknowledgement of any kind: the status pill
  * changed, this dialog vanished, and the Publish button sat there still
  * clickable. The most consequential moment in the product said nothing about
  * what it had done — so an inspector who believed Publish had delivered the
  * report to their client had nothing to correct them.
  *
  * Success is read off the owning route's own contract rather than a new prop:
  * it closes this dialog ONLY when the publish succeeded, and keeps it open with
  * `publishError` set when it did not. So "was submitting, then closed, with no
  * error" is exactly the success signal that route already computes.
  */
 /**
  * The revision reason, for a re-publish. Trimmed and omitted when empty, so a
  * blank box records NULL (the endpoint's own default) instead of an empty
  * string that would render as a reason nobody wrote.
  */
 const [summary, setSummary] = useState("");
 // Unchecked every time the dialog opens: telling a client is a decision made for THIS revision.
 const [notifyClient, setNotifyClient] = useState(false);
 // #506 — unchecked every time the dialog opens, for the same reason the
 // notify box is: producing a translation spends money, and a default that
 // spends it is a decision the product made on somebody's behalf.
 const [translate, setTranslate] = useState(false);
 // Marking the on-site work complete is the usual end of a job, so the box
 // starts ticked every time the dialog opens; unticking publishes without it.
 // The hub's publish dialog makes the same default.
 const [markComplete, setMarkComplete] = useState(true);
 const extras = (): PublishExtras => ({
  ...(isAmendment && summary.trim() ? { summary: summary.trim() } : {}),
  ...(noticeChoice && notifyClient ? { notifyClient: true } : {}),
  ...(courtesyTranslationEnabled && translate ? { translateTo: courtesyTranslationLocale } : {}),
 });
 /**
  * What THIS submission was, held in state so the receipt cannot lag: the order reads as published straight after a
  * first publish, so the live props no longer say what was submitted. `null` until something is submitted.
  */
 const [submitted, setSubmitted] = useState<{ choice: boolean; notify: boolean } | null>(null);
 useEffect(() => { if (!open) { setNotifyClient(false); setTranslate(false); } else { setMarkComplete(true); } }, [open]);
 const [receiptOpen, setReceiptOpen] = useState(false);
 // Two clicks in one frame both run before `isSubmitting` has rendered. The caller can also decline
 // before it submits (the human check is dismissed), which never raises `isSubmitting`, so the latch
 // reopens one macrotask later instead of waiting for a `isSubmitting` change.
 const latch = useActionLatch(isSubmitting);
 const publish = (markComplete: boolean) => latch(() => { setSubmitted({ choice: noticeChoice, notify: noticeChoice && notifyClient }); onPublish(markComplete, extras()); });
 /** Set while a publish is in flight, so a plain Cancel shows no receipt. */
 const submitSeen = useRef(false);
 /**
  * Address of this inspection's detail page, which is where Send report lives.
  *
  * Derived from the host's editor path (`/inspections/:id/edit`) and read inside the
  * effect. Null when the path is not that shape: the receipt then states the next
  * step rather than offering a button that would go somewhere wrong.
  */
 const [inspectionHref, setInspectionHref] = useState<string | null>(null);
 useEffect(() => {
  if (isSubmitting) submitSeen.current = true;
 }, [isSubmitting]);
 // A refused publish is not a publish. The dialog stays open with the reason, and a later Cancel clears that
 // reason and closes it: without this reset that close read as "submitted, closed, no error" and showed a receipt.
 useEffect(() => {
  if (publishError) submitSeen.current = false;
 }, [publishError]);
 useEffect(() => {
  if (open || !submitSeen.current) return;
  submitSeen.current = false;
  if (publishError) return;
  const path = urls.editorPath(inspectionId);
  setInspectionHref(/\/edit\/?$/.test(path) ? path.replace(/\/edit\/?$/, "") : null);
  // The reason described THIS revision. The dialog stays mounted, so leaving it
  // behind would pre-fill the next revision with the previous one's sentence —
  // visible in the box, but the kind of thing an inspector submits unread.
  setSummary("");
  setReceiptOpen(true);
 }, [open, publishError, urls, inspectionId]);

 return (
 <>
 <Modal
 open={open}
 onClose={onClose}
 // The amendment summary is typed into this dialog. A tap outside the panel — especially when the iOS keyboard
 // shifts the sheet — must not discard it: Close, Cancel and Escape remain the explicit ways out.
 closeOnBackdropClick={false}
 title={m.editor_publish_title()}
 footer={
 <>
 {notCompleted && (
 <div className="mr-auto flex items-center">
 <Checkbox
 label={m.editor_publish_mark_complete()}
 checked={markComplete}
 onChange={(e) => setMarkComplete(e.target.checked)}
 />
 </div>
 )}
 <Button variant="ghost" onClick={onClose}>{m.common_cancel()}</Button>
 <Button
 variant="primary"
 pending={isSubmitting}
 onClick={() => publish(notCompleted && markComplete)}
 >{isSubmitting ? m.hub_publish_pending() : m.hub_publish_submit()}</Button>
 </>
 }
 >
 <p className="text-[13px] text-ih-fg-3">
 {/* WHAT PUBLISHING ACTUALLY DOES. This used to read "Publishing will
     finalize this inspection and make the report available to clients",
     which names a delivery that does not happen here: publishing flips the
     report to published, writes a version row and FIRES THE AUTOMATIONS —
     which enqueue `automation_logs` rows the five-minute `automation-flush`
     cron delivers later. No link is minted and no mail leaves the building
     in this request, so an inspector who read that sentence and stopped had
     a client with nothing. Both sentences are needed: the first says what
     was achieved, the second says what was not. */}
 {m.report_publish_body_finalize()}{" "}
 <span className="block mt-2">{noticeChoice ? m.report_publish_body_delivery_amendment() : m.report_publish_body_delivery()}</span>
 {progress.pct < 100 && (
 <span className="block mt-2 text-ih-watch font-medium">
 {m.editor_publish_warning({ rated: progress.rated, total: progress.total, pct: progress.pct })}
 </span>
 )}
 </p>
 {/* No weight class here, and that is not an oversight: Banner hardcodes
  `font-semibold` in its base, so a `font-medium` passed through
  `className` loses the tie on stylesheet order and silently does
  nothing — while `text-[12px]` on the same string DOES win, because
  Tailwind v4 sorts arbitrary values after the named scale. One
  override landing and the other not, from one attribute, is not
  something a reader can see. The notice is kept SHORT instead, so
  semibold does not out-shout the rating warning above it. */}
 {unlockAtMs !== null && (
 <Banner tone="info" className="mt-3 text-[12px]">
 {m.editor_publish_cooling_notice({
 unlockAt: formatShapedDateTime(unlockAtMs, timeZone, dtFormat),
 })}
 </Banner>
 )}
 {/* #50 — the readiness check was unavailable. Publishing is still allowed (a flaky
     check must not block the UX), but hiding that the check never ran is the bug. */}
 {readinessUnavailable && (
 <Banner tone="warn" className="mt-3 text-[12px]">
 {m.editor_publish_readiness_unavailable()}
 </Banner>
 )}
 {publishError && (
 <div role="alert" className="mt-4 p-3 rounded-lg bg-ih-bad/10 border border-ih-bad/30 text-[12px] text-ih-bad font-medium">
 {publishError}
 {/* #51 — the refusal says the work list is where stuck photos are retried, so offer
     that route here. No "publish anyway": this guard exists to stop silent omission. */}
 {onViewWaitingUploads && (
 <button type="button" className="mt-2 underline underline-offset-2 hover:no-underline" onClick={() => { onClose(); onViewWaitingUploads(); }}>
 {m.editor_publish_view_waiting_uploads()}
 </button>
 )}
 </div>
 )}
 {isAmendment && (
  <div className="mt-4">
   {/* The hub's own publish dialog asks this in these exact words; reusing its
       keys is what keeps the two from asking differently-worded versions of one
       question about the same row. The shared Textarea is what keeps the two
       from RENDERING it differently: same label, same radius. */}
   <Textarea
    label={m.inspections_hub_publish_summary_label()}
    value={summary}
    onChange={(e) => setSummary(e.target.value)}
    rows={3}
    maxLength={500}
    placeholder={m.inspections_hub_publish_summary_ph()}
   />
  </div>
 )}
 {noticeChoice && (
  <div className="mt-4">
   <Checkbox
    label={m.editor_publish_notify_client()}
    checked={notifyClient}
    onChange={(e) => setNotifyClient(e.target.checked)}
   />
  </div>
 )}
 <div className="mt-4">
  <Checkbox
   label={m.editor_publish_autosign()}
   checked={autoSign}
   onChange={(e) => onAutoSignToggle(e.target.checked)}
  />
 </div>
 {/* #506 — the per-publish opt-in, same power the hub modal has. DEFAULT OFF,
     and a checkbox rather than a default because producing a translation spends
     money and the decision stays with whoever incurs it. */}
 {courtesyTranslationEnabled && (
  <div className="mt-4">
   <Checkbox
    label={m.courtesy_translation_publish_optin()}
    checked={translate}
    onChange={(e) => setTranslate(e.target.checked)}
   />
   {/* The nudge. A fact about the recipient, stated once, next to the control
       it is relevant to — never a pre-ticked box. */}
   {clientPrefersTranslation && (
    <p className="text-[12px] text-ih-fg-3 mt-1 ml-6">{m.courtesy_translation_publish_nudge()}</p>
   )}
  </div>
 )}
 </Modal>
 <Modal
 open={receiptOpen}
 onClose={() => setReceiptOpen(false)}
 title={unchangedSinceVersion !== null ? m.report_publish_receipt_title_unchanged() : m.report_publish_receipt_title()}
 footer={
  <>
  <Button variant="ghost" onClick={() => setReceiptOpen(false)}>{m.common_close()}</Button>
  {(reportViewHref ?? publishedReportUrl) && (
   /* Real anchors, not Buttons with onClicks: both next steps are
      navigations, and they should middle-click and open in a new tab like
      every other link (see buttonClasses in shared-ui). View opens beside
      the receipt; Send replaces the editor with the inspection page, whose
      send dialog opens itself from `?send=1` — where the automation
      double-send warning already lives. */
   <a className={buttonClasses({ variant: "secondary", size: "md" })} href={reportViewHref ?? publishedReportUrl ?? undefined} target="_blank" rel="noreferrer">
   {m.inspections_hub_action_view_report()}
   </a>
  )}
  {inspectionHref && canSendReport && (
   <a className={buttonClasses({ variant: "primary", size: "md" })} href={`${inspectionHref}?send=1`}>
   {m.inspections_hub_report_send()}
   </a>
  )}
  </>
 }
 >
 {/* An unchanged publish published nothing, so "final, new version recorded" would contradict it; its own sentence below says all there is to say. */}
 {unchangedSinceVersion === null && <p className="text-[13px] text-ih-fg-2">{m.report_publish_receipt_nothing_sent()}</p>}
 {/* What was sent, in the receipt's own words. A first publish repeats the SAME sentence the dialog showed before
     publishing, so promise and receipt agree word for word. A revision cannot: its dialog points at a box that is gone
     here, so the receipt states which way the submitted choice went. */}
 <p className={unchangedSinceVersion !== null ? "text-[13px] text-ih-fg-2" : "mt-2 text-[13px] text-ih-fg-3"}>
 {unchangedSinceVersion !== null ? m.report_publish_receipt_unchanged({ version: unchangedSinceVersion }) : !submitted?.choice ? m.report_publish_body_delivery() : submitted.notify ? m.report_publish_receipt_amendment_notified() : m.report_publish_receipt_amendment_not_notified()}
 </p>
 </Modal>
 </>
 );
}
