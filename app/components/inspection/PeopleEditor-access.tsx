// People-card row pieces: the row type, the kind group label, the report-link
// state line and the copy-email button. Extracted verbatim from
// ./PeopleEditor (this file sits on the size ratchet). Behavior-preserving:
// bodies are byte-identical moves; `PeopleEditor` re-exports `PersonRow` so
// existing import sites keep working.

import { useState } from "react";
import type { RoleKind } from "../../../server/lib/people/role-kinds";
import { formatDate } from "@core/field-ui/shared/format";
import { m } from "~/paraglide/messages";

/**
 * Plan 1B Task 5 — one contact/role pairing on an inspection. Mirrors
 * `PersonRowSchema` in server/api/inspections/people.ts.
 */
export interface PersonRow {
  id: string;
  contactId: string;
  roleProfileId: string;
  roleKey: string;
  roleLabel: string;
  kind: RoleKind;
  name: string;
  email: string | null;
  phone: string | null;
  agency: string | null;
  /** IA-36 ⑪ — state of this person's report link. Optional so a stale/partial
   *  payload degrades to "no link" instead of crashing the card. */
  access?: {
    status: "not_sent" | "active" | "expired" | "revoked";
    sentAt: number | null;
    expiresAt: number | null;
  };
}

export function groupLabel(kind: PersonRow["kind"]): string {
  switch (kind) {
    case "client":
      return m.inspections_hub_people_client();
    case "agent":
      return m.inspections_hub_people_agents();
    case "other":
      return m.inspections_hub_people_other();
  }
}

/**
 * The report link's state, in words (IA-36 ⑪). The card offers link actions per
 * row, so each row has to say what the current link IS — otherwise "reset this
 * link" is a decision made blind.
 */
export function AccessLine({
  access,
  locale,
  timeZone,
}: {
  access: PersonRow["access"];
  locale: string;
  timeZone: string;
}) {
  const status = access?.status ?? "not_sent";
  const tone = status === "revoked" || status === "expired" ? "text-ih-bad-fg" : "text-ih-fg-4";
  const sent = access?.sentAt ? formatDate(access.sentAt, { locale, timeZone }) : "";
  const label =
    status === "not_sent"
      ? m.inspections_hub_people_access_not_sent()
      : status === "revoked"
        ? m.inspections_hub_people_access_revoked()
        : status === "expired"
          ? m.inspections_hub_people_access_expired({ date: sent })
          : access?.expiresAt
            ? m.inspections_hub_people_access_active_until({
                date: sent,
                expiry: formatDate(access.expiresAt, { locale, timeZone }),
              })
            : m.inspections_hub_people_access_active({ date: sent });
  return (
    <p className={`text-[11px] mt-0.5 ${tone}`} data-testid={`people-access-${status}`}>
      {label}
    </p>
  );
}

/**
 * IA-36 ⑭ — copy a contact's address to the clipboard.
 *
 * Sits beside the `mailto:` link rather than replacing it. Both are wanted:
 * `mailto:` is one click for the (many) inspectors who do have a mail client
 * wired up, and copy is the fallback that cannot silently do nothing.
 *
 * Deliberately quiet — an icon-sized text button, not a second primary action.
 * The contact card is a reference surface; the actions that matter (Send
 * report, Reset access link) live in the right-hand column and must stay
 * visually louder than "copy an email address".
 */
export function CopyEmailButton({ email }: { email: string }) {
  const [copied, setCopied] = useState(false);
  const onCopy = () => {
    void navigator.clipboard?.writeText(email).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };
  return (
    <button
      type="button"
      onClick={onCopy}
      // Announce the address so screen-reader users get "Copy amy@realty.com"
      // rather than a row of identical unlabelled "Copy" buttons.
      aria-label={m.inspections_hub_people_copy_email_aria({ email })}
      className="text-[11px] font-bold text-ih-fg-3 hover:text-ih-primary-text shrink-0"
    >
      {copied ? m.inspections_hub_copied() : m.inspections_hub_people_copy_email()}
    </button>
  );
}
