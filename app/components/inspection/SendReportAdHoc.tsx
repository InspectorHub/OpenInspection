import { useState } from "react";
import { Button, Input, Select } from "@core/shared-ui";
import { m } from "~/paraglide/messages";
// Grouped in vocabulary order — see the note in <PeopleEditor>.
import { DEFAULT_ROLE_PROFILES } from "../../../server/lib/people/default-role-profiles";

/**
 * #512 — the roles an ad-hoc recipient can be sent as: the `other`-kind
 * system profiles (attorney, coordinator, insurer, title company). The
 * portal link is minted under the chosen role, so the recipient lands with
 * that role's access — the same profiles the People card assigns, and the
 * only ones the server's `issueToken` will mint a link for. Client and
 * agent roles are not offered here: a client or agent belongs on the
 * inspection (the "Add person" detour), where their seat — and its
 * repair-list and account rights — is recorded.
 */
const AD_HOC_ROLES = DEFAULT_ROLE_PROFILES.filter((p) => p.kind === "other");

/** An ad-hoc recipient: a free-typed email + the role its link is minted under. No contactId — the typed email IS the address. */
export interface AdHocRecipient {
  email: string;
  roleKey: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Ad-hoc recipient section of the Send-report dialog (split out of
 * SendReportModal so that file stays under the 400-line gate).
 *
 * Someone not on this inspection. Typed, then CONFIRMED in a second step
 * that reads the address + role back, before anything is sent — a mistyped
 * address discloses the report to a stranger, so the address is never taken
 * on one keystroke. Confirmed rows join the posted recipients; nothing is
 * added to the People card.
 *
 * The confirmed list is owned by the parent (it joins the posted
 * `recipients` and the result rows); the draft, the pending confirmation
 * and the validation error live here.
 */
export function SendReportAdHoc({
  adHoc,
  onChange,
  peopleEmails,
}: {
  adHoc: AdHocRecipient[];
  onChange: (next: AdHocRecipient[]) => void;
  /** Lowercased emails already on the inspection — an ad-hoc duplicate of one is refused. */
  peopleEmails: ReadonlySet<string>;
}) {
  const [draftEmail, setDraftEmail] = useState("");
  const [draftRoleKey, setDraftRoleKey] = useState(AD_HOC_ROLES[0]?.key ?? "attorney");
  const [pendingAdHoc, setPendingAdHoc] = useState<AdHocRecipient | null>(null);
  const [adHocError, setAdHocError] = useState<string | null>(null);

  function adHocRoleLabel(roleKey: string): string {
    return AD_HOC_ROLES.find((r) => r.key === roleKey)?.label ?? roleKey;
  }

  function requestAddAdHoc() {
    const email = draftEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      setAdHocError(m.inspections_hub_send_report_adhoc_invalid());
      return;
    }
    if (peopleEmails.has(email) || adHoc.some((a) => a.email === email)) {
      setAdHocError(m.inspections_hub_send_report_adhoc_duplicate());
      return;
    }
    setAdHocError(null);
    setPendingAdHoc({ email, roleKey: draftRoleKey });
  }

  function confirmAddAdHoc() {
    if (!pendingAdHoc) return;
    onChange([...adHoc, pendingAdHoc]);
    setPendingAdHoc(null);
    setDraftEmail("");
  }

  return (
    <div className="pt-3 border-t border-ih-border">
      <p className="text-xs font-bold text-ih-fg-2 mb-1">
        {m.inspections_hub_send_report_adhoc_label()}
      </p>
      <p className="text-[12px] text-ih-fg-3 mb-2">
        {m.inspections_hub_send_report_adhoc_hint()}
      </p>
      {adHoc.length > 0 && (
        <div className="mb-2">
          <p className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-ih-fg-3 mb-1">
            {m.inspections_hub_send_report_adhoc_list_label()}
          </p>
          <ul className="space-y-1.5">
            {adHoc.map((a) => (
              <li key={a.email} className="flex items-center gap-2 text-[13px]">
                <span className="font-medium">{a.email}</span>
                <span className="text-ih-fg-3 text-[11px]">{adHocRoleLabel(a.roleKey)}</span>
                <button
                  type="button"
                  aria-label={m.inspections_hub_send_report_adhoc_remove({ email: a.email })}
                  onClick={() => onChange(adHoc.filter((x) => x.email !== a.email))}
                  className="ml-auto text-ih-fg-3 hover:text-ih-bad-fg text-[16px] leading-none"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {pendingAdHoc ? (
        <div className="rounded-md border border-ih-border bg-ih-bg-muted px-3 py-2">
          <p className="text-[13px] font-medium mb-2">
            {m.inspections_hub_send_report_adhoc_confirm({ email: pendingAdHoc.email, role: adHocRoleLabel(pendingAdHoc.roleKey) })}
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="primary" size="sm" onClick={confirmAddAdHoc}>
              {m.inspections_hub_send_report_adhoc_confirm_yes()}
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => setPendingAdHoc(null)}>
              {m.common_cancel()}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-end gap-2">
          <div className="flex-1 min-w-0">
            <Input
              label={m.inspections_hub_send_report_adhoc_email_label()}
              type="email"
              value={draftEmail}
              onChange={(e) => setDraftEmail(e.target.value)}
              placeholder={m.inspections_hub_send_report_adhoc_email_ph()}
              data-testid="send-report-adhoc-email"
            />
          </div>
          <div className="w-44 shrink-0">
            <Select
              label={m.inspections_hub_send_report_adhoc_role_label()}
              value={draftRoleKey}
              onChange={(e) => setDraftRoleKey(e.target.value)}
              options={AD_HOC_ROLES.map((r) => ({ value: r.key, label: r.label }))}
              data-testid="send-report-adhoc-role"
            />
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={requestAddAdHoc} className="shrink-0 mb-0">
            {m.inspections_hub_send_report_adhoc_add()}
          </Button>
        </div>
      )}
      {adHocError && <p className="text-[12px] font-medium text-ih-bad-fg mt-1">{adHocError}</p>}
    </div>
  );
}
