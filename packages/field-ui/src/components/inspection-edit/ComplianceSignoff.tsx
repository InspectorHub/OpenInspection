/**
 * Per-role sign-off card for the Compliance (Full PCA) editor panel.
 *
 * Split out of `CompliancePanel.tsx` (file-size cap). Exported for that
 * panel only.
 */

import { useState } from "react";
import { Button } from "@core/shared-ui";
import { isIgnored, useFieldCommand, useFieldDataSource } from "../../context";
import type { ReportSignoffView } from "../../data-source-types";
import { formatDateTime } from "../../shared/format";
import { ConfirmDialog } from "../ConfirmDialog";
import { m } from "../../i18n";

type SignoffRole = ReportSignoffView["role"];

// Thunks (not module consts) so labels resolve at render time rather than being
// frozen to the message value present at import.
function roleLabel(role: SignoffRole): string {
  return role === "field_observer"
    ? m.editor_compliance_role_field_observer()
    : m.editor_compliance_role_pcr_reviewer();
}

export function SignoffRoleCard({
  inspectionId,
  role,
  existing,
}: {
  inspectionId: string;
  role: SignoffRole;
  existing: ReportSignoffView | null;
}) {
  const dataSource = useFieldDataSource();
  const session = dataSource.session();
  const displayTz = session.timeZone ?? "UTC";
  const locale = session.locale;
  // Independent guards per role AND per mutation type — a remove on one
  // role must never drop an in-flight sign-off on the other.
  // #106 - a sign-off is an attestation and its removal retracts one. Both go
  // through the guard, and every control on this card is already disabled while
  // its own write is in flight, so a refused click is not reachable.
  const { run: runSign, busy: saving } = useFieldCommand(inspectionId);
  const { run: runRemove, busy: removing } = useFieldCommand(inspectionId);
  // Everyone signs as themselves. An owner or manager may instead name another person, by
  // typing both fields (the server refuses just one); left blank means "me" and the server fills in the signed-in user.
  // Mirrors isAdminRole (server/lib/auth/roles.ts): this published package cannot import the server tree.
  // eslint-disable-next-line no-restricted-syntax
  const mayNamePerson = session.role === "owner" || session.role === "manager";
  const [personId, setPersonId] = useState("");
  const [name, setName] = useState("");
  const [license, setLicense] = useState(existing?.license ?? "");
  const [dualRole, setDualRole] = useState(existing?.dualRole ?? false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // The server refuses one of the two without the other, so a half-typed pair is not sent.
  const [pairTried, setPairTried] = useState(false);
  const pairIncomplete = personId.trim() === "" !== (name.trim() === "");

  // This card renders straight off `existing` (loader props) — no local
  // optimistic copy of "signed" state — so a successful sign-off or removal
  // must reload the editor's data or the card never leaves its stale state.
  // One reload per accepted write: the answer settles once, so there is no
  // re-render storm to guard against.
  // The card keeps no copy of a sign-off it has already sent: what was typed is cleared once it is accepted or removed.
  const clearForm = () => { setPersonId(""); setName(""); setLicense(""); setDualRole(false); };
  const submitSignoff = async () => {
    if (pairIncomplete) { setPairTried(true); return; }
    const answer = await runSign({
      type: "compliance",
      op: "signoff",
      role,
      ...(personId.trim() ? { personId: personId.trim() } : {}),
      ...(name.trim() ? { name: name.trim() } : {}),
      license: license.trim(),
      dualRole,
    });
    if (isIgnored(answer)) return;
    if (answer.ok) { clearForm(); dataSource.reload(); }
    else dataSource.notify(answer.error ?? m.editor_compliance_signoff_failed(), "error");
  };

  const confirmRemove = async () => {
    // Keep the confirmation open while a removal is already in flight: that
    // click sends nothing, and closing would claim the removal was requested.
    if (removing) return;
    setConfirmOpen(false);
    const answer = await runRemove({ type: "compliance", op: "remove-signoff", role });
    if (!isIgnored(answer) && answer.ok) { clearForm(); dataSource.reload(); }
  };

  return (
    <div className="rounded-ih-card border border-ih-border bg-ih-bg-card p-3 space-y-2" data-testid={`signoff-${role}`}>
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-bold text-ih-fg-2">{roleLabel(role)}</span>
        <span className={`text-[11px] font-bold ${existing ? "text-ih-ok-fg" : "text-ih-fg-3"}`}>
          {existing ? m.editor_compliance_signed() : m.editor_compliance_not_signed()}
        </span>
      </div>

      {existing ? (
        <div className="text-[12px] text-ih-fg-2 space-y-1">
          <div>{existing.name}{existing.license ? m.editor_compliance_license_suffix({ license: existing.license }) : ""}</div>
          {existing.signedAt ? (
            <div className="text-[11px] text-ih-fg-3">{m.editor_compliance_signed()} {formatDateTime(existing.signedAt, { locale, timeZone: displayTz })}</div>
          ) : null}
          <Button variant="danger-link" size="sm" pending={removing} onClick={() => setConfirmOpen(true)}>
            {removing ? m.editor_compliance_removing() : m.common_remove()}
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          {([...(mayNamePerson ? [[m.editor_compliance_person_id(), personId, setPersonId], [m.editor_compliance_name(), name, setName]] as const : []), [m.editor_compliance_license_optional(), license, setLicense] as const]).map(([label, value, set]) => (
            <label key={label} className="block">
              <span className="block text-[11px] text-ih-fg-3">{label}</span>
              <input placeholder={label} value={value} onChange={(e) => set(e.target.value)} disabled={saving} className="ih-input w-full" autoCapitalize={set === setName ? "words" : "none"} autoCorrect="off" spellCheck={false} />
            </label>
          ))}
          {pairTried && pairIncomplete ? <p role="alert" className="text-[11px] text-ih-bad-fg">{m.editor_compliance_signoff_pair_needed()}</p> : null}
          <label className="flex items-center gap-1.5 text-[11px] text-ih-fg-3">
            <input
              type="checkbox"
              checked={dualRole}
              onChange={(e) => setDualRole(e.target.checked)}
              disabled={saving}
            />
            {m.editor_compliance_dual_role()}
          </label>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void submitSignoff()}
            pending={saving}
            className="w-full"
          >
            {saving ? m.editor_compliance_signing() : m.editor_compliance_sign_off()}
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title={m.editor_compliance_remove_signoff_title()}
        message={m.editor_compliance_remove_signoff_msg({ role: roleLabel(role) })}
        confirmLabel={m.common_remove()}
        busy={removing}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
