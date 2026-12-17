import { useEffect, useRef, useState } from "react";
import { keepNotReached } from "./send-delivery";
import { useSettledAfterShown } from "./useSettledAfterShown";
import { SendDeliveryResult, DeliveryAnnouncement } from "./SendDeliveryResult";
import { Modal, Button, Checkbox } from "@inspectorhub/shared-ui";
import { useHubMessages } from "./messages";
import { ROLE_KINDS, type DeliveryOutcome, type HubPerson, type SendRecipient } from "./types";

const FORM_ID = "ih-send-sms-form";

/**
 * Manual SMS modal. People already on the inspection who
 * have a phone — no free-typed numbers (nowhere to record their consent). A
 * phoneless person is shown disabled with a reason, mirroring SendReportModal's
 * no-email treatment.
 */
export function SendSmsModal({
  people,
  submitting,
  error,
  delivery,
  onSend,
  onDeliveryBack,
  onClose,
}: {
  people: HubPerson[];
  /** A send is in flight (the host's mutation state). */
  submitting: boolean;
  /** The last send's error, when it failed without a delivery outcome. */
  error?: string;
  /** Who the last send reached and who it did not; null while composing. */
  delivery: DeliveryOutcome | null;
  /** Post the chosen recipients; the host owns the mutation. */
  onSend: (recipients: SendRecipient[]) => void | Promise<void>;
  /** Leave the delivery result and return to the form. */
  onDeliveryBack: () => void;
  onClose: () => void;
}) {
  const messages = useHubMessages();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  function toggle(personId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(personId)) next.delete(personId);
      else next.add(personId);
      return next;
    });
  }

  const recipients = people
    .filter((p) => selectedIds.has(p.id) && p.phone)
    .map((p) => ({ contactId: p.contactId, roleKey: p.roleKey }));

  // Two clicks in one frame both run before `submitting` renders.
  const inFlight = useRef(false);
  useEffect(() => {
    if (!submitting) inFlight.current = false;
  }, [submitting]);

  // The result appears where Send was: a second click of a double click must not land on Back or Done.
  const { settled, waiting } = useSettledAfterShown(delivery !== null);

  const byKind = ROLE_KINDS.map((kind) => ({
    kind,
    rows: people.filter((p) => p.kind === kind),
  })).filter((g) => g.rows.length > 0);

  function groupLabel(kind: HubPerson["kind"]): string {
    switch (kind) {
      case "client": return messages.inspections_hub_people_client();
      // eslint-disable-next-line no-restricted-syntax -- the contact-party kind axis, not an RBAC role; the package cannot import server/lib/auth/roles.ts
      case "agent": return messages.inspections_hub_people_agents();
      case "other": return messages.inspections_hub_people_other();
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={messages.inspections_hub_send_sms_title()}
      size="md"
      footer={
        delivery ? (
          <div className="flex items-center justify-end gap-2">
            {/* Back drops the people the send reached, so a second Send does not repeat it to them. */}
            <Button variant="secondary" size="sm" type="button" aria-disabled={waiting || undefined} onClick={() => { if (!settled()) return; setSelectedIds((prev) => keepNotReached(prev, delivery, people, (p) => !!p.phone)); onDeliveryBack(); }}>
              {messages.common_back()}
            </Button>
            <Button variant="primary" size="sm" type="button" aria-disabled={waiting || undefined} onClick={() => { if (settled()) onClose(); }}>
              {messages.inspections_hub_send_result_done()}
            </Button>
          </div>
        ) : (
        <div className="flex items-center justify-end gap-2">
          <Button variant="secondary" size="sm" type="button" onClick={onClose} pending={submitting}>
            {messages.common_cancel()}
          </Button>
          <Button
            variant="primary"
            size="sm"
            type="submit"
            form={FORM_ID}
            disabled={recipients.length === 0}
            pending={submitting}
          >
            {submitting ? messages.inspections_hub_send_sms_sending() : messages.inspections_hub_send_sms_submit()}
          </Button>
        </div>
        )
      }
    >
      <DeliveryAnnouncement delivery={delivery} />
      {delivery ? <SendDeliveryResult delivery={delivery} people={people} /> : (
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
        <input type="hidden" name="intent" value="send-sms" />
        <input type="hidden" name="recipients" value={JSON.stringify(recipients)} />
        <p className="text-[12px] text-ih-fg-3">{messages.inspections_hub_send_sms_hint()}</p>
        {byKind.map(({ kind, rows }) => (
          <div key={kind}>
            <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-ih-fg-3 mb-1.5">
              {groupLabel(kind)}
            </p>
            <ul className="space-y-1">
              {rows.map((person) => {
                const inputId = `send-sms-person-${person.id}`;
                const disabled = !person.phone;
                return (
                  <li key={person.id} className="flex items-center gap-2 min-h-8">
                          <Checkbox
                            bare
                            id={inputId}
                            data-testid={inputId}
                            checked={selectedIds.has(person.id)}
                            disabled={disabled || submitting}
                            onChange={() => toggle(person.id)}
                            className="mt-0.5"
                          />
                    <label htmlFor={inputId} className={`text-[13px] ${disabled ? "text-ih-fg-3" : "text-ih-fg-1"}`}>
                      <span className="font-medium">{person.name}</span>
                      <span className="text-ih-fg-4"> · {person.roleLabel}</span>
                      {disabled && (
                        <span className="block text-[11px] text-ih-fg-3">
                          {messages.inspections_hub_send_sms_no_phone_hint()}
                        </span>
                      )}
                      {!disabled && person.phone && (
                        <span className="block text-[11px] text-ih-fg-3 tabular-nums">{person.phone}</span>
                      )}
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {error && <p className="text-[12px] text-ih-bad-fg" role="alert">{error}</p>}
      </form>
      )}
    </Modal>
  );
}
