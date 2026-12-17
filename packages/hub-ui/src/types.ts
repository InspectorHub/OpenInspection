/**
 * The data shapes the hub surfaces render. Structural on purpose: a host
 * passes its own rows, and only the fields a surface reads are named here.
 */

/** The contact-party axis: what a person IS on an inspection, in presentation order. */
// eslint-disable-next-line no-restricted-syntax -- the contact-party kind axis, not an RBAC role; the package cannot import server/lib/auth/roles.ts
export const ROLE_KINDS = ["client", "agent", "other"] as const;
export type RoleKind = (typeof ROLE_KINDS)[number];

/** One contact/role pairing on an inspection, as the send dialogs read it. */
export interface HubPerson {
  id: string;
  contactId: string;
  roleKey: string;
  roleLabel: string;
  kind: RoleKind;
  name: string;
  email: string | null;
  phone: string | null;
}

/** An ad-hoc recipient: a free-typed email + the role its link is minted under. No contactId — the typed email IS the address. */
export interface AdHocRecipient {
  email: string;
  roleKey: string;
}

/** A role an ad-hoc recipient can be sent as (the host supplies its own list). */
export interface AdHocRole {
  key: string;
  label: string;
}

/** One recipient a send did not reach, as the send routes report it. */
export interface SkippedRecipient {
  /** The contact id (or address) that identified the recipient in the request. */
  recipient: string;
  /** The server's own words; the dialogs never show them, they map them (`deliveryReasonText`). */
  reason: string;
  outcome?: "skipped" | "failed";
}

/** Who a send reached and who it did not. Present only when at least one recipient was not reached. */
export interface DeliveryOutcome {
  sent: number;
  skipped: SkippedRecipient[];
}

/** One delivery-log row, as the double-notify warning reads it. */
export interface DeliveryRow {
  id: string;
  channel: string;
  recipient: string;
  recipientContactId: string | null;
  roleKey: string | null;
  roleLabel: string | null;
  status: "pending" | "sent" | "failed" | "skipped";
  reasonCode: string | null;
  source: "automation" | "manual";
  automationId: string | null;
  automationName: string | null;
  noticeId: string | null;
  sendAt: number;
  deliveredAt: number | null;
}

/** One message in a thread. `direction` is viewer-relative: "out" renders right-aligned. */
export interface MessageRow {
  id: string;
  direction: "in" | "out";
  contactId: string;
  fromRole: string;
  fromName: string | null;
  body: string;
  attachments: Array<{ id: string; key?: string; name: string }>;
  createdAt: number;
}

/** A recipient chosen in a send dialog. Mirrors what the send routes accept. */
export interface SendRecipient {
  contactId?: string;
  email?: string;
  roleKey: string;
}

/**
 * A guarded submit, as the host hands it to a hub surface: post the payload
 * fields through the host's transport, refusing a second in-flight call.
 * Returns false when the guard refused, so the surface can keep its dialog
 * open instead of implying the write happened. `submitting` is the host's
 * in-flight state; `error` is the last settled failure's message, when the
 * surface asked the host to narrow it.
 */
export interface HubSubmitPort {
  submit: (payload: Record<string, string>) => boolean;
  submitting: boolean;
  error?: string;
}
