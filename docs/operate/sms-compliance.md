# SMS Compliance for Self-Hosters

This guide is for operators who have deployed OpenInspection on their own infrastructure and want to enable SMS notifications. It covers Privacy / Terms pages (per company), how they connect to booking and carrier registration, and the carrier steps you complete in your Twilio or Telnyx account.

> **Not legal advice.** Have your TCPA/CTIA wording professionally reviewed before publishing.

---

## Overview

SMS goes out on a Twilio or Telnyx account that belongs to your company: you supply the account and its credentials, and OpenInspection routes messages through it. Where a deployment files carrier registrations, a dedicated number can instead be registered for your company. Either way there is no shared sender, you are the sender of record, and you own the compliance obligations.

### Per-company Privacy & Terms (no Worker env)

Each company configures Privacy and Terms under **Settings → Compliance**:

| Mode | URLs | Content |
|---|---|---|
| **OpenInspection pages** (default) | `{your-origin}/legal/{company-slug}/privacy` and `…/terms` | Built-in template, or optional text you paste in Settings |
| **My own website** | Absolute URLs you enter | Hosted on your site; both Privacy and Terms required |

Those effective URLs appear in booking footers, the client portal, invoices, and SMS opt-in pages. Copy them into toll-free / 10DLC registration.

### Consent is layered by recipient

| Recipient | Product posture | Carrier filing language |
|---|---|---|
| Clients / consumers | Express — recorded opt-in before send | Recorded opt-in; retain proof |
| Agents / other parties on the job | Implied — phone on file for the transaction | Established business relationship; STOP still applies |
| Staff | Account / employment terms | Internal; no recorded opt-in — STOP still applies |

**STOP works for everyone; opt-in EVIDENCE is consumers only.** Agents and staff
are never shown a disclosure and never asked to agree to one — they are reachable
under an existing relationship. A STOP is recorded against their own
`recipient_type` (`agent` / `staff`). A START sent back to your number resumes texting
for that person.

**Consent and opt-out are kept per company and per recipient.** A STOP received on a
number that belongs to one company (its own provider account or dedicated number)
revokes texting for that company and that recipient, for every message type the
company sends. A START received on that same number resumes it for that company and
recipient only. Neither touches any other company's records, even if the same phone
number is on file there.

When a carrier asks to see your opt-in proof, the answer filters on
`recipient_type = 'client'`. That is what keeps the layers separable inside one
ledger: a staff member turning texts back on never appears as a consumer who
opted in, and nobody who says stop keeps getting texts.

---

## Step 1 — Configure Privacy & Terms in Settings

1. Open **Settings → Compliance → Privacy & Terms**.
2. Choose **OpenInspection pages** or **My own website**.
3. If hosted: optionally paste custom page text; otherwise the built-in SMS-aware template is used. Copy the URLs for carrier forms.
4. If custom: enter public Privacy and Terms URLs that name your business and include SMS / STOP language.

---

## Step 2 — Complete carrier registration

- **Toll-free:** TFV in your carrier console — business details, use case, opt-in flow, Privacy + Terms URLs.
- **10DLC:** Brand + Campaign via TCR through your carrier — same policy URLs.

Where a deployment files the registration for you, the Settings wizard collects the same details: legal name, street address, city, state, ZIP, website, contact email, contact phone and the authorized representative's full name. City, state, ZIP, website, contact email, contact phone and the representative's full name are required for toll-free verification, because the carrier filing carries them exactly as entered; a local 10DLC registration can leave them blank.

**Sample use-case answer** (adapt to your brand):

> We send transactional SMS about scheduled home inspections: appointment confirmations and reminders, report-ready notices, and related job updates. Consumers receive texts only after express opt-in and may reply STOP anytime. Business counterparties named on the inspection may receive transactional job texts based on an established business relationship; STOP is honored for all recipients. We retain consumer consent records. We do not sell or share mobile opt-in data.

**References:**
- Twilio: [Toll-Free Verification](https://help.twilio.com/articles/5377289905947) · [10DLC](https://help.twilio.com/articles/1260801864489-How-to-Register-to-Use-10DLC-in-the-US)
- Telnyx: [TFV](https://support.telnyx.com/en/articles/4527401-toll-free-verification) · [10DLC](https://support.telnyx.com/en/articles/4734735-10dlc-campaign-registration)
- CTIA: [Messaging Principles](https://www.ctia.org/the-wireless-industry/industry-commitments/messaging-principles-and-best-practices)

---

## Summary checklist

- [ ] Configure Privacy & Terms in Settings → Compliance (hosted or custom).
- [ ] Confirm links appear on booking / portal footers.
- [ ] Describe layered consent honestly in TFV / 10DLC answers.
- [ ] Complete toll-free or 10DLC registration with your carrier.
- [ ] Booking SMS checkbox unchecked by default; honor STOP for every outbound recipient.
