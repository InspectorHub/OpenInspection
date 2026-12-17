import { useEffect, useRef, useState } from "react";
import { keepNotReached } from "./send-delivery";
import { automationWarningsForSelected, type AutomationDeliveryWarning } from "./automation-warning";
import { useSettledAfterShown } from "./useSettledAfterShown";
import { SendDeliveryResult, DeliveryAnnouncement } from "./SendDeliveryResult";
import { SendReportAdHoc } from "./SendReportAdHoc";
import { Modal, Button, Checkbox } from "@inspectorhub/shared-ui";
import { useHubMessages, type HubMessages } from "./messages";
import {
  ROLE_KINDS,
  type AdHocRecipient,
  type AdHocRole,
  type DeliveryOutcome,
  type DeliveryRow,
  type HubPerson,
  type SendRecipient,
} from "./types";

const FORM_ID = "ih-send-report-form";

/**
 * Whose box is ticked when the dialog opens.
 *
 * The client and the agents on the inspection ARE the report's addressees — they
 * were entered on this job for that reason, and opening the dialog with nobody
 * selected made the product ask a question it already had the answer to: the
 * inspector had to re-nominate, by hand, the two people whose email addresses
 * they had typed in themselves. Worse, the submit button is disabled until
 * something is ticked, so the one-gesture case ("send it to the people on this
 * job") was the one that needed the most clicks.
 *
 * `other` is deliberately NOT pre-ticked. It is the bucket for an attorney, a
 * contractor, a transaction coordinator — people on the order who are not
 * automatically addressees of the whole report. The two mistakes are not
 * symmetrical: a missing tick costs one click, and a wrong one discloses a
 * document to somebody and cannot be taken back.
 */
// eslint-disable-next-line no-restricted-syntax -- the contact-party kind axis, not an RBAC role; the package cannot import server/lib/auth/roles.ts
const PRECHECKED_KINDS: ReadonlySet<HubPerson["kind"]> = new Set(["client", "agent"]);

function groupLabel(messages: HubMessages, kind: HubPerson["kind"]): string {
  switch (kind) {
    case "client":
      return messages.inspections_hub_people_client();
    // eslint-disable-next-line no-restricted-syntax -- the contact-party kind axis, not an RBAC role; the package cannot import server/lib/auth/roles.ts
    case "agent":
      return messages.inspections_hub_people_agents();
    case "other":
      return messages.inspections_hub_people_other();
  }
}

/**
 * "Send report" modal. Lets the user pick people already on the inspection
 * (grouped by role), then hands the picks to the host's `onSend` port, which
 * posts them to the send endpoint that mints each recipient their own
 * role-keyed tokenized report link + PDF.
 *
 * All role `kind`s receive reports today (no `receivesReport:false` kind
 * exists yet), so every person WITH an email is selectable — a person with
 * no email is shown disabled with a hint, since the endpoint would skip them
 * anyway. If a future role profile kind sets `receivesReport:false`, this
 * list should filter people on that capability before rendering them as
 * selectable once it grows that flag.
 */
export function SendReportModal({
  people,
  submitting,
  error,
  delivery,
  onSend,
  onDeliveryBack,
  onClose,
  onAddPerson,
  adHocRoles,
  loadAutomationDeliveries,
  publishedAtMs,
}: {
  people: HubPerson[];
  /** A send is in flight (the host's mutation state). */
  submitting: boolean;
  /** The last send's error, when it failed without a delivery outcome. */
  error?: string;
  /** Who the last send reached and who it did not; null while composing. */
  delivery: DeliveryOutcome | null;
  /**
   * Post the chosen recipients. The host owns the mutation (and any human
   * check in front of it); resolving means the send was handed off, and the
   * outcome comes back through `delivery` / `error`.
   */
  onSend: (recipients: SendRecipient[]) => void | Promise<void>;
  /** Leave the delivery result and return to the form. */
  onDeliveryBack: () => void;
  onClose: () => void;
  /** Close this dialog and open the page's add-person dialog. */
  onAddPerson?: () => void;
  /** The roles an ad-hoc recipient can be sent as. */
  adHocRoles: AdHocRole[];
  /**
   * Loads the Outbox delivery rows for the double-notify warning: the dialog
   * warns when the automation already reached (or queued) a ticked person for
   * this version. Omitted, the warning is off and the dialog behaves as
   * before. A failed load warns about nothing: a missing warning is a missed
   * warning, never a blocked send — the send itself stays the inspector's.
   */
  loadAutomationDeliveries?: () => Promise<DeliveryRow[]>;
  /** Latest publish time, epoch-ms — the "this version" bound for the warning. */
  publishedAtMs?: number | null;
}) {
  const messages = useHubMessages();
  // Computed in a lazy initializer, which holds only because this component is
  // MOUNTED per open (`{sendReportOpen && <SendReportModal …>}`) — so every
  // opening re-reads the current people. If it is ever kept mounted behind an
  // `open` prop, this has to become an effect keyed on the dialog opening, or the
  // ticks freeze at whoever was on the inspection the first time the page
  // rendered. A person with no email is never pre-ticked: the endpoint would skip
  // them and the row is rendered disabled.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(people.filter((p) => p.email && PRECHECKED_KINDS.has(p.kind)).map((p) => p.id)),
  );

  // #512 — ad-hoc recipients, in <SendReportAdHoc>: free-typed emails for
  // someone not on the inspection (an attorney or coordinator). Confirmed
  // rows join the posted recipients; nothing is added to the People card.
  // The confirmed list lives here (the Back button drops reached ones, the
  // result rows read it); the draft/confirmation live in the child.
  const [adHoc, setAdHoc] = useState<AdHocRecipient[]>([]);

  function toggle(personId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(personId)) next.delete(personId);
      else next.add(personId);
      return next;
    });
  }

  const peopleRecipients: SendRecipient[] = people
    .filter((p) => selectedIds.has(p.id) && p.email)
    .map((p) => ({ contactId: p.contactId, roleKey: p.roleKey }));

  // #512 — ad-hoc recipients ride the same `recipients` field, as
  // `{ email, roleKey }` with no contactId. The server guard accepts a
  // free-typed email that matches nobody on the inspection; the schema
  // already allowed the shape, and deliverReportPdf already resolves an
  // explicit email and mints its role-keyed link.
  const recipients: SendRecipient[] = [
    ...peopleRecipients,
    ...adHoc.map((a) => ({ email: a.email, roleKey: a.roleKey })),
  ];

  // Two clicks in one frame both run before `submitting` renders, and the
  // host's human check may hold the send open longer than that; the latch
  // covers both, and clears when the send settles.
  const inFlight = useRef(false);
  useEffect(() => {
    if (!submitting) inFlight.current = false;
  }, [submitting]);

  // The double-notify warning's rows, loaded once per opening.
  const [automationDeliveries, setAutomationDeliveries] = useState<DeliveryRow[]>([]);
  useEffect(() => {
    if (!loadAutomationDeliveries) return;
    let cancelled = false;
    loadAutomationDeliveries()
      .then((deliveries) => {
        if (!cancelled && Array.isArray(deliveries)) setAutomationDeliveries(deliveries);
      })
      .catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per opening; the host's loader identity may change per render
  }, []);
  const automationWarnings: AutomationDeliveryWarning[] = automationWarningsForSelected(
    automationDeliveries,
    people,
    selectedIds,
    publishedAtMs,
  );

  // The result appears where Send was: a second click of a double click must not land on Back or Done.
  const { settled, waiting } = useSettledAfterShown(delivery !== null);

  const groups = ROLE_KINDS.map((kind) => ({
    kind,
    rows: people.filter((p) => p.kind === kind),
  })).filter((g) => g.rows.length > 0);

  return (
    <Modal
      open
      onClose={onClose}
      title={messages.inspections_hub_send_report_title()}
      size="lg"
      footer={
        delivery ? (
          <>
            {/* Back drops the people the send reached, so a second Send does not repeat it to them.
                Ad-hoc recipients drop the same way, keyed by their email — the route echoes the
                address back for a skipped one, so a reached one is the one not among them. */}
            <Button variant="secondary" type="button" aria-disabled={waiting || undefined} onClick={() => { if (!settled()) return; setSelectedIds((prev) => keepNotReached(prev, delivery, people, (p) => !!p.email)); setAdHoc((prev) => prev.filter((a) => delivery.skipped.some((s) => s.recipient === a.email))); onDeliveryBack(); }}>
              {messages.common_back()}
            </Button>
            <Button variant="primary" type="button" aria-disabled={waiting || undefined} onClick={() => { if (settled()) onClose(); }}>
              {messages.inspections_hub_send_result_done()}
            </Button>
          </>
        ) : (
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            {messages.common_cancel()}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={FORM_ID}
            disabled={recipients.length === 0}
            pending={submitting}
          >
            {submitting ? messages.inspections_hub_send_report_sending() : messages.inspections_hub_send_report_submit()}
          </Button>
        </>
        )
      }
    >
      <DeliveryAnnouncement delivery={delivery} />
      {delivery ? <SendDeliveryResult delivery={delivery} people={people} adHoc={adHoc} /> : (
      <form
        id={FORM_ID}
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (inFlight.current) return;
          inFlight.current = true;
          void Promise.resolve(onSend(recipients)).catch(() => { inFlight.current = false; });
        }}
      >
        <input type="hidden" name="intent" value="send-report" />
        <input type="hidden" name="recipients" value={JSON.stringify(recipients)} readOnly />
        <input type="hidden" name="channels" value={JSON.stringify(["email"])} readOnly />

        <div>
          <p className="text-xs font-bold text-ih-fg-2 mb-2">
            {messages.inspections_hub_send_report_people_label()}
          </p>
          {groups.length === 0 ? (
            <p className="text-[12px] text-ih-fg-3">{messages.inspections_hub_people_empty_title()}</p>
          ) : (
            <div className="space-y-3">
              {groups.map((group) => (
                <div key={group.kind}>
                  <p
                    data-testid={`people-group-${group.kind}`}
                    className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-ih-fg-3 mb-1"
                  >
                    {groupLabel(messages, group.kind)}
                  </p>
                  <div className="space-y-1.5">
                    {group.rows.map((person) => {
                      const hasEmail = !!person.email;
                      const inputId = `send-report-person-${person.id}`;
                      return (
                        <label
                          key={person.id}
                          htmlFor={inputId}
                          className={`flex items-start gap-2.5 text-[13px] ${
                            hasEmail ? "text-ih-fg-1 cursor-pointer" : "text-ih-fg-3 cursor-not-allowed"
                          }`}
                        >
                          <Checkbox
                            bare
                            id={inputId}
                            data-testid={inputId}
                            checked={selectedIds.has(person.id)}
                            disabled={!hasEmail}
                            onChange={() => toggle(person.id)}
                            className="mt-0.5"
                          />
                          <span>
                            <span className="font-medium">{person.name}</span>
                            <span className="text-ih-fg-3 font-normal text-[11px] ml-1.5">
                              {person.roleLabel}
                            </span>
                            <br />
                            {hasEmail ? (
                              <span className="text-ih-fg-3">{person.email}</span>
                            ) : (
                              <span className="text-ih-fg-4 italic">
                                {messages.inspections_hub_send_report_no_email_hint()}
                              </span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <SendReportAdHoc
          roles={adHocRoles}
          adHoc={adHoc}
          onChange={setAdHoc}
          peopleEmails={new Set(people.flatMap((p) => (p.email ? [p.email.toLowerCase()] : [])))}
        />

        <div className="pt-3 border-t border-ih-border flex items-center justify-between gap-3">
          <p className="text-[12px] text-ih-fg-3">
            {messages.inspections_hub_send_report_add_person_hint()}
          </p>
          {onAddPerson && (
            <Button type="button" variant="secondary" size="sm" className="shrink-0 whitespace-nowrap" onClick={onAddPerson}>
              {messages.inspections_hub_people_add()}
            </Button>
          )}
        </div>

        {/* #505 — the double-notify warning: the automation already reached
            (or queued) these people for this version. Warn, never block:
            the inspector may still have a reason to send again. */}
        {automationWarnings.length > 0 && (
          <div data-testid="send-report-automation-warning" className="rounded-md border border-ih-watch bg-ih-watch-bg px-3 py-2 text-[12px] text-ih-watch-fg space-y-1">
            <p className="font-bold">{messages.inspections_hub_send_report_automation_warn_title()}</p>
            {automationWarnings.map((w) => (
              <p key={w.contactId}>
                {w.state === "sent"
                  ? messages.inspections_hub_send_report_automation_warn_sent({ name: w.name })
                  : messages.inspections_hub_send_report_automation_warn_queued({ name: w.name })}
              </p>
            ))}
            <p>{messages.inspections_hub_send_report_automation_warn_double()}</p>
          </div>
        )}

        {/* Channel — email only for now; the backend endpoint accepts no
            other channel value yet. */}
        <div className="flex items-center gap-2 text-[12px] text-ih-fg-3">
          <span className="font-bold text-ih-fg-2">{messages.inspections_hub_send_report_channel_label()}:</span>
          <span>{messages.inspections_hub_send_report_channel_email()}</span>
        </div>

        {error && <p className="text-[12px] font-medium text-ih-bad-fg">{error}</p>}
      </form>
      )}
    </Modal>
  );
}
