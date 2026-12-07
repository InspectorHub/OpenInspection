import { useEffect, useState } from "react";
import { useFetcherResult, useResultSinceMount } from "~/hooks/useFetcherResult";
import { keepNotReached } from "~/lib/send-delivery";
import { automationWarningsForSelected, type AutomationDeliveryWarning } from "~/lib/automation-delivery-warning";
import type { DeliveryRow } from "~/lib/communication-view";
import { useDeliveryResult } from "~/hooks/useDeliveryResult";
import { useSettledAfterShown } from "~/hooks/useSettledAfterShown";
import { SendDeliveryResult, DeliveryAnnouncement } from "./SendDeliveryResult";
import { SendReportAdHoc, type AdHocRecipient } from "./SendReportAdHoc";
import { useHumanGatedSubmit } from "~/components/OutboundVerification";
import type { useFetcher } from "react-router";
import { Modal, Button, Checkbox } from "@core/shared-ui";
import type { action } from "~/routes/inspector-portal";
import type { PersonRow } from "./PeopleEditor";
import { m } from "~/paraglide/messages";
// Grouped in vocabulary order — see the note in <PeopleEditor>.
import { ROLE_KINDS } from "../../../server/lib/people/role-kinds";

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
const PRECHECKED_KINDS: ReadonlySet<PersonRow["kind"]> = new Set(["client", "agent"]);

function groupLabel(kind: PersonRow["kind"]): string {
  switch (kind) {
    case "client":
      return m.inspections_hub_people_client();
    case "agent":
      return m.inspections_hub_people_agents();
    case "other":
      return m.inspections_hub_people_other();
  }
}

/** A recipient posted in the hidden `recipients` field — mirrors SendReportRecipient. */
interface Recipient {
  contactId?: string;
  email?: string;
  roleKey: string;
}

/**
 * "Send report" modal (Spec 2 Task 7). Lets the user pick people already on
 * the inspection (grouped by role, mirroring `PeopleEditor`), then posts the
 * picks as `recipients` on the hub
 * action's "send-report" intent → `POST /{id}/send-report-pdf`, which mints
 * each recipient their own role-keyed tokenized report link + PDF.
 *
 * All role `kind`s receive reports today (no `receivesReport:false` kind
 * exists yet), so every person WITH an email is selectable — a person with
 * no email is shown disabled with a hint, since the endpoint would skip them
 * anyway. If a future role profile kind sets `receivesReport:false`, this
 * list should filter people on that capability before rendering them as
 * selectable (see server/lib/people/default-role-profiles.ts once it grows
 * that flag).
 */
export function SendReportModal({
  people,
  fetcher,
  onClose,
  onAddPerson,
  inspectionId,
  publishedAtMs,
}: {
  people: PersonRow[];
  fetcher: ReturnType<typeof useFetcher<typeof action>>;
  onClose: () => void;
  /** Close this dialog and open the page's add-person dialog. */
  onAddPerson?: () => void;
  /**
   * #505 — the inspection, for the double-notify warning: the dialog loads
   * the Outbox delivery rows and warns when the automation already reached
   * (or queued) a ticked person for this version. Omitted (e.g. in tests),
   * the warning is off and the dialog behaves as before.
   */
  inspectionId?: string;
  /** Latest publish time, epoch-ms — the "this version" bound for the warning. */
  publishedAtMs?: number | null;
}) {
  const gatedSubmit = useHumanGatedSubmit();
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

  const peopleRecipients: Recipient[] = people
    .filter((p) => selectedIds.has(p.id) && p.email)
    .map((p) => ({ contactId: p.contactId, roleKey: p.roleKey }));

  // #512 — ad-hoc recipients ride the same `recipients` field, as
  // `{ email, roleKey }` with no contactId. The server guard accepts a
  // free-typed email that matches nobody on the inspection; the schema
  // already allowed the shape, and deliverReportPdf already resolves an
  // explicit email and mints its role-keyed link.
  const recipients: Recipient[] = [
    ...peopleRecipients,
    ...adHoc.map((a) => ({ email: a.email, roleKey: a.roleKey })),
  ];

  const submitting = fetcher.state !== "idle";
  // #505 — the double-notify warning. The dialog loads the same Outbox
  // payload the Communication section reads (a plain fetch of the BFF
  // resource, which mints nothing and sends no mail) and warns for ticked
  // people the automation already reached or queued for this version.
  // A failed load warns about nothing: a missing warning is a missed
  // warning, never a blocked send — the send itself stays the inspector's.
  const [automationDeliveries, setAutomationDeliveries] = useState<DeliveryRow[]>([]);
  useEffect(() => {
    if (!inspectionId) return;
    let cancelled = false;
    fetch(`/resources/inspection-communication?inspectionId=${encodeURIComponent(inspectionId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        if (cancelled) return;
        const deliveries = (payload as { deliveries?: DeliveryRow[] } | null)?.deliveries;
        if (Array.isArray(deliveries)) setAutomationDeliveries(deliveries);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [inspectionId]);
  const automationWarnings: AutomationDeliveryWarning[] = automationWarningsForSelected(
    automationDeliveries,
    people,
    selectedIds,
    publishedAtMs,
  );
  // Only an answer that arrived while this dialog is open: the fetcher outlives it (see useResultSinceMount).
  const result = useResultSinceMount(fetcher.data);
  const error =
    result?.intent === "send-report" && "ok" in result && !result.ok
      ? result.error
      : undefined;

  // Auto-close on a successful send. The fetcher belongs to the parent and outlives this modal, so only a
  // result delivered while the modal is open may close it (see useFetcherResult).
  useFetcherResult(fetcher, (d) => {
    if (d.intent === "send-report" && "ok" in d && d.ok) onClose();
  });

  const { delivery, back } = useDeliveryResult(fetcher, "send-report");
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
      title={m.inspections_hub_send_report_title()}
      size="lg"
      footer={
        delivery ? (
          <>
            {/* Back drops the people the send reached, so a second Send does not repeat it to them.
                Ad-hoc recipients drop the same way, keyed by their email — the route echoes the
                address back for a skipped one, so a reached one is the one not among them. */}
            <Button variant="secondary" type="button" aria-disabled={waiting || undefined} onClick={() => { if (!settled()) return; setSelectedIds((prev) => keepNotReached(prev, delivery, people, (p) => !!p.email)); setAdHoc((prev) => prev.filter((a) => delivery.skipped.some((s) => s.recipient === a.email))); back(); }}>
              {m.common_back()}
            </Button>
            <Button variant="primary" type="button" aria-disabled={waiting || undefined} onClick={() => { if (settled()) onClose(); }}>
              {m.inspections_hub_send_result_done()}
            </Button>
          </>
        ) : (
        <>
          <Button variant="secondary" type="button" onClick={onClose}>
            {m.common_cancel()}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={FORM_ID}
            disabled={recipients.length === 0}
            pending={submitting}
          >
            {submitting ? m.inspections_hub_send_report_sending() : m.inspections_hub_send_report_submit()}
          </Button>
        </>
        )
      }
    >
      <DeliveryAnnouncement delivery={delivery} />
      {delivery ? <SendDeliveryResult delivery={delivery} people={people} adHoc={adHoc} /> : (
      <fetcher.Form
        id={FORM_ID}
        method="post"
        className="space-y-4"
        onSubmit={gatedSubmit}
      >
        <input type="hidden" name="intent" value="send-report" />
        <input type="hidden" name="recipients" value={JSON.stringify(recipients)} readOnly />
        <input type="hidden" name="channels" value={JSON.stringify(["email"])} readOnly />

        <div>
          <p className="text-xs font-bold text-ih-fg-2 mb-2">
            {m.inspections_hub_send_report_people_label()}
          </p>
          {groups.length === 0 ? (
            <p className="text-[12px] text-ih-fg-3">{m.inspections_hub_people_empty_title()}</p>
          ) : (
            <div className="space-y-3">
              {groups.map((group) => (
                <div key={group.kind}>
                  <p
                    data-testid={`people-group-${group.kind}`}
                    className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-ih-fg-3 mb-1"
                  >
                    {groupLabel(group.kind)}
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
                                {m.inspections_hub_send_report_no_email_hint()}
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
          adHoc={adHoc}
          onChange={setAdHoc}
          peopleEmails={new Set(people.flatMap((p) => (p.email ? [p.email.toLowerCase()] : [])))}
        />

        <div className="pt-3 border-t border-ih-border flex items-center justify-between gap-3">
          <p className="text-[12px] text-ih-fg-3">
            {m.inspections_hub_send_report_add_person_hint()}
          </p>
          {onAddPerson && (
            <Button type="button" variant="secondary" size="sm" className="shrink-0 whitespace-nowrap" onClick={onAddPerson}>
              {m.inspections_hub_people_add()}
            </Button>
          )}
        </div>

        {/* #505 — the double-notify warning: the automation already reached
            (or queued) these people for this version. Warn, never block:
            the inspector may still have a reason to send again. */}
        {automationWarnings.length > 0 && (
          <div data-testid="send-report-automation-warning" className="rounded-md border border-ih-watch bg-ih-watch-bg px-3 py-2 text-[12px] text-ih-watch-fg space-y-1">
            <p className="font-bold">{m.inspections_hub_send_report_automation_warn_title()}</p>
            {automationWarnings.map((w) => (
              <p key={w.contactId}>
                {w.state === "sent"
                  ? m.inspections_hub_send_report_automation_warn_sent({ name: w.name })
                  : m.inspections_hub_send_report_automation_warn_queued({ name: w.name })}
              </p>
            ))}
            <p>{m.inspections_hub_send_report_automation_warn_double()}</p>
          </div>
        )}

        {/* Channel — email only for now; the backend endpoint accepts no
            other channel value yet (server/lib/validations/send-report.schema.ts). */}
        <div className="flex items-center gap-2 text-[12px] text-ih-fg-3">
          <span className="font-bold text-ih-fg-2">{m.inspections_hub_send_report_channel_label()}:</span>
          <span>{m.inspections_hub_send_report_channel_email()}</span>
        </div>

        {error && <p className="text-[12px] font-medium text-ih-bad-fg">{error}</p>}
      </fetcher.Form>
      )}
    </Modal>
  );
}
