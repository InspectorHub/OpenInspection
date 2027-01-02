# API Reference

> ⚠️ **This page is a hand-written sample, not the API.** It describes a few
> dozen endpoints; the deployment serves several hundred. The authoritative
> surface is the **live OpenAPI document at `/doc`**, with Swagger UI at `/ui`,
> both generated from the route definitions themselves — plus
> `server/lib/mcp/openapi-snapshot.json`, the committed snapshot of the same
> thing. Nothing generates or checks the page you are reading, and a 2026-09-09
> audit found six endpoints on it that do not exist and three written under the
> wrong prefix. **When this page and `/doc` disagree, `/doc` is right.**
>
> What is worth reading here is the part `/doc` does not carry: the auth model,
> the response envelope, and the status-code vocabulary.

Almost all API routes are under `/api/`. Inbound provider **webhooks** are the
deliberate exception and mount at the top level (`/webhooks/{vendor}`), because
the producer owns the body and the signature and none of the `/api/*` middleware
applies to them. `/status`, `/photos/*`, `/.well-known/*`, `/sign/*`, `/sso`,
`/m2m/*` and the ICS feed are also top-level.

Authenticated endpoints require a valid JWT in the `__Host-inspector_token`
HttpOnly cookie. The token is ES256-signed with a `kid` naming its keyring
entry. A `Authorization: Bearer <token>` header is also accepted.

Responses are JSON unless noted.

---

## Public Endpoints (no auth)

### `GET /status`
Health check. Its shape is load-bearing — deploy-lag checks read
`commit` and `branch` and must not report "no lag" for a status they cannot
parse.

**Response:**
```json
{
  "status": "ok",
  "app": "openinspection-core",
  "version": "1.0.0",
  "commit": "…",
  "branch": "…",
  "buildTime": "…",
  "timestamp": "…"
}
```

---

### `GET /api/public/inspectors`
List all inspectors for the current tenant (used by the booking page).

**Response:**
```json
{
  "inspectors": [
    { "id": "user-id", "email": "john@example.com", "role": "inspector" }
  ]
}
```

---

### `GET /api/public/availability/:inspectorId?tenant=<slug>&start=YYYY-MM-DD&end=YYYY-MM-DD`
Get an inspector's raw availability for a date range: base weekly windows, date overrides, and already-booked dates. Rate-limited per IP.

**Query params:**
- `tenant` (required) — the tenant slug from the booking page URL; resolved server-side (404 if unknown)
- `start` (optional) — ISO date string; defaults to today
- `end` (optional) — ISO date string; defaults to 14 days from now

**Response:**
```json
{
  "success": true,
  "data": {
    "baseAvailability": [{ "dayOfWeek": 1, "startTime": "09:00", "endTime": "17:00" }],
    "overrides": [{ "date": "2025-06-15", "isAvailable": false }],
    "bookedSlots": ["2025-06-16"]
  }
}
```

---

### `POST /api/public/book/:tenant/deposit-intent`
Hold a card for a booking deposit **before** the booking exists. Mints a Stripe PaymentIntent with manual capture — a hold, not a charge — for the deposit the draft owes, resolved from the selected services' catalogue prices against the workspace deposit policy. The booking submission then verifies the hold and captures it once the booking exists; a declined card means no booking at all.

**Request body:**
```json
{
  "services": [{ "serviceId": "svc-1" }],
  "draftToken": "550e8400-e29b-41d4-a716-446655440000"
}
```

**Response:**
```json
{ "success": true, "data": { "clientSecret": "pi_..._secret", "publishableKey": "pk_...", "amountCents": 9000, "currency": "USD", "draftToken": "550e8400-..." } }
```

404 when no deposit is due for the draft (or the company is unknown); 503 `STRIPE_NOT_CONFIGURED` when the company cannot take cards. The intent's metadata carries `kind: 'deposit-pending'` and the draft token; the kind flips to `deposit` with the inspection id when the booking is created and the hold is captured, so the settlement reconciles through the Stripe webhook's existing deposit arm. Retrying the same draft returns the same intent (Stripe idempotency key carries the draft token and amount).

---

### `POST /api/public/book`
Submit a booking request. Creates an inspection request holding one inspection per selected service (or a single inspection when no services are sent), in the requested state and unpaid, and returns the inspection and request ids with `depositRequiredCents` (integer cents, 0 when none).

**Deposit before confirmation:** when a deposit is due **and** the company can take cards, the submission must carry `depositPreauth: { "paymentIntentId": "pi_...", "draftToken": "..." }` — the hold minted through `POST /api/public/book/:tenant/deposit-intent`. The server verifies the hold (status `requires_capture`, this draft, exactly the deposit owed) before creating any row, and captures it once the booking exists; the response then also carries `depositPrepaidCents`. Without the hold the booking is refused (400) and nothing is created. When the company cannot take cards the booking is created as before, the deposit stays owed, and the client pays it afterwards. A submission whose hold already settled (the first attempt captured but the response never arrived) returns the booking it already created instead of booking twice.

**Request body:**
```json
{
  "tenant": "acme-inspections",
  "address": "123 Main St, Springfield",
  "clientName": "Jane Smith",
  "clientEmail": "jane@example.com",
  "date": "2026-04-15",
  "timeSlot": "morning",
  "services": [{ "serviceId": "svc-1" }],
  "depositPreauth": { "paymentIntentId": "pi_...", "draftToken": "550e8400-..." }
}
```

**Response:**
```json
{ "success": true, "data": { "success": true, "inspectionId": "abc12345", "requestId": "req-abc12345", "inspectionIds": ["abc12345"], "depositRequiredCents": 9000, "depositPrepaidCents": 9000 } }
```

---

## On-site agreement signing and related surfaces (auth required)

These endpoints need a signed-in session — they are not public, whatever
their path shape suggests. The one exception in this group is
`GET /api/inspections/:id/report`, which is public and says so.

### `POST /api/inspections/:id/reports`
Applies a template to an existing inspection as a new **ancillary** report — the
inspection is not overwritten, and one inspection can carry several reports.
Body: `{ "templateId": "...", "title"?: "..." }`. The template must belong to
the caller's workspace and the inspection must be in their visible set. The
saved template schema is frozen onto the new report
(`reports.template_snapshot`, rating standard embedded), so the report's
checklist is the applied template's even when the inspection was created from
another template; `GET /api/inspections/:id/report-data?reportId=...` renders
that report instead of the primary one, and
`PATCH /api/inspections/:id/template-snapshot` with `{ "snapshot": ...,
"reportId": "..." }` replaces that report's snapshot instead of the
inspection's, so structural edits while editing an applied-template report
never overwrite the primary structure; naming the primary report writes the
inspection snapshot, which is its structure. Findings are addressed the same
way: the editor opens one report (`?reportId=` on the edit page), its
collaborative document is that report's own (the collab routes take
`?reportId=`, absent meaning the primary report), and
`GET /api/inspections/:id/results?reportId=...` /
`POST /api/inspections/:id/results/batch` with a `reportId` in the body read
and write only that report's findings; the item-photo routes (upload,
attach, reorder, detach, revert, move, annotation, crop) and
`GET /api/inspections/:id/recommendations` and
`GET /api/inspections/:id/publish-readiness` take the same `?reportId=`,
so the publish pre-flight judges the report being published. A
report id that is not on the
inspection answers 404 on each of these, never the primary report. The
publication lock follows the report being written, so a draft ancillary
report stays editable while the primary is published. A snapshot that declares an
official (statutory) form is read-only: the write is refused with 403 based
on the stored snapshot being replaced, whichever report it belongs to; a
report with no structure of its own renders the inspection snapshot, so that
inherited snapshot decides for it.
Returns `{ "success": true, "data": { "reportId": "..." } }`. Available to
owner, manager and inspector; a restricted inspector cannot reach an
inspection outside their scope.

---

### `GET /api/inspections/:id/report`
Returns the rendered HTML report page. Publicly accessible — no auth required. Supports `id=demo` for a demo report.

---

### `GET /api/inspections/:id/agreement`
Returns the agreement to sign on-site. Find-or-creates the signing **envelope**
(`agreement_requests` + `agreement_signers`) so the on-site surface reads the
SAME pinned snapshot + signer set as the emailed flow. Returns
`{ "agreement": null }` when the tenant has no agreement template configured.
Because fetching find-or-creates the envelope, it carries the same gate as
sending the agreement: owner, manager or inspector, on the inspection or
holding `scheduleOthers`; otherwise `403`. The response also carries
`disclosure: { label, html }` — the platform language disclosure the surface
shows beside the agreement, served so every host shows the current copy
instead of carrying its own.

**Response:**
```json
{
  "agreement": {
    "id": "agr-123",
    "name": "Standard Terms",
    "content": "# Standard Inspection Agreement\n\n..."
  },
  "requestId": "env-456",
  "completionPolicy": "all",
  "signers": [
    { "id": "sgr-1", "name": "Jane", "email": "jane@x.com", "role": "client", "status": "sent" }
  ],
  "disclosure": { "label": "Not part of this agreement", "html": "<section role=\"note\">…</section>" }
}
```

`agreement.{id,name,content}` is a backward-compatible subset; new fields are additive.

---

### `POST /api/inspections/:id/sign`
Record an on-site e-signature. The signature rides the agreement **envelope**
(snapshot + Spec 5H audit chain + per-signer receipt email), and on completion
runs the same pipeline as the emailed flow. Owner, manager or inspector, on
the inspection or holding `scheduleOthers`; otherwise `403`. Requires a configured agreement
template — signing against no template is rejected (closes the prior legal hole
where on-site signatures had zero legal evidence).

**Request body:**
```json
{
  "signatureBase64": "data:image/png;base64,...",
  "signerId": "sgr-1",
  "onBehalfOf": "Jane Doe",
  "onBehalfDisclaimer": "..."
}
```
`signerId`/`onBehalfOf`/`onBehalfDisclaimer` are optional. Without `signerId`,
the first non-terminal signer is targeted.

**Response:**
```json
{ "success": true, "data": { "signed": true, "signerId": "sgr-1", "envelopeStatus": "signed" } }
```
A repeat sign returns `{ "signed": true, "alreadySigned": true, ... }`. With no
template configured, responds `409` with `{ "code": "no_agreement_template" }`.

---

### ~~`POST /api/inspections/:id/checkout`~~ — does not exist

**Removed from this page 2026-09-09: no such route has been found in the
codebase.** The report pay-gate is driven from the public token track instead —
`GET /api/public/checkout/:token` and
`POST /api/public/inspections/:id/pay-intent`. See
[`../integrations/stripe.md`](../integrations/stripe.md) for the payment flow
and `/doc` for the current shapes.

---

## Auth Endpoints

### `POST /api/auth/login`
Verify credentials and set the `__Host-inspector_token` httpOnly cookie.

**Request body:**
```json
{ "email": "user@example.com", "password": "s3cr3t" }
```

**Response:**
```json
{ "success": true, "data": { "redirect": "/inspections" } }
```

The JWT is delivered **only** as the `__Host-inspector_token` HttpOnly cookie.
It is not in the body, and browser JavaScript must never store a token —
`CLAUDE.md` § JWT & Auth Security Rules makes both of those rules. The one
exception is the server-side BFF: a caller sending `x-token-relay: 1` also gets
`token` in `data`, because the in-process BFF client does not forward the API's
`Set-Cookie` to the browser, and the login page has to put the token in its own
session cookie. The browser never sends that header. Only login (this step and
`POST /api/auth/login/2fa`) honours it; join and setup never return the token in
the body (see below).

**If the user has 2FA enabled, no session is granted here.** The response is
`{ "success": true, "data": { "requires2fa": true, "challengeToken": "…" } }`
with **no** `Set-Cookie` — challenge tokens travel JSON-only, so a stolen session
cookie alone can never bypass the second factor. The challenge is valid for five
minutes; post it back with the TOTP code to `POST /api/auth/login/2fa` to get a
session. That response follows the same delivery rule as this one: the session
arrives as the cookie, and only a caller sending `x-token-relay: 1` also gets
`token` in `data`.

Returns `401` if credentials are invalid.

### The rest of the 2FA surface

`POST /api/auth/2fa/setup`, `/2fa/verify`, `/2fa/disable`,
`/2fa/recovery-codes/regenerate`, and `POST /api/auth/login/2fa`. Shapes are in
`/doc`; the server side lives in `server/api/auth/totp.ts`.

---

### `POST /api/auth/join`
Accept a team invite token, create the user account, and set the `__Host-inspector_token` cookie.

**Request body:**
```json
{ "token": "invite-token", "password": "newpassword" }
```

**Response:**
```json
{ "success": true, "data": { "redirect": "/inspections" } }
```

Sets the `__Host-inspector_token` HttpOnly cookie. The JWT is never in the
body — unlike login, this route ignores `x-token-relay`, and so does
`POST /api/auth/setup`. Their pages open a session by reading the JWT out of the
`Set-Cookie` header on the in-process API response. It must not be stored in
`localStorage`.

Returns `400` if the token is expired or already used.

---

### `POST /api/auth/change-password`
Change the calling user's password. Requires a valid JWT or `__Host-inspector_token` cookie.

**Request body:**
```json
{ "currentPassword": "oldpass", "newPassword": "newpass123" }
```

**Response:**
```json
{ "success": true }
```

Returns `401` if `currentPassword` is wrong, `400` if `newPassword` is under 8 characters.

---

### `POST /api/auth/forgot-password`
Send a password reset link to the given email address. Always returns `200` — no enumeration.

**Request body:**
```json
{ "email": "user@example.com" }
```

**Response:**
```json
{ "success": true }
```

A signed one-time token is stored in `TENANT_CACHE` KV with a 1-hour TTL. If `RESEND_API_KEY` is configured, an email is sent with the reset link. The link format is `{APP_BASE_URL}/reset-password?token=<token>`.

---

### `POST /api/auth/reset-password`
Exchange a valid reset token for a new password.

**Request body:**
```json
{ "token": "reset-token", "newPassword": "newpass123" }
```

**Response:**
```json
{ "success": true }
```

Returns `400` if the token is invalid, expired, or already used. Returns `400` if `newPassword` is under 8 characters. The token is invalidated on use.

---

## Authenticated Endpoints (JWT required)

All endpoints below require a valid JWT. The `tenantId` is extracted from the JWT `custom:tenantId` claim and scopes all queries.

### Inspections

#### `GET /api/inspections`
List all inspections for the tenant.

**Roles:** any authenticated user

**Visibility:** a caller whose access is limited to the inspections assigned to them (lead or helper) receives only those. The counts, the dashboard, contacts (reads and writes), message threads, analytics, metrics, invoices, inspection requests, scheduled visits, the calendar feed and week summary, the company presence roster, bulk updates and the offline package import follow the same rule, and a request for a single inspection outside that set answers `404`, the same answer as for an id that does not exist.

**Response:**
```json
{
  "inspections": [
    {
      "id": "abc12345",
      "tenantId": "tenant-id",
      "inspectorId": "user-id",
      "propertyAddress": "123 Main St",
      "clientName": "Jane Smith",
      "clientEmail": "jane@example.com",
      "templateId": "template-id",
      "date": "2025-06-15T09:00:00.000Z",
      "status": "draft",
      "paymentStatus": "unpaid",
      "price": 45000,
      "referredByAgentId": null,
      "createdAt": "..."
    }
  ]
}
```

---

#### `GET /api/inspections/:id`
Get a single inspection with its template schema.

**Response:**
```json
{
  "inspection": { ... },
  "template": {
    "id": "template-id",
    "name": "Standard Home Inspection",
    "version": 1,
    "schema": { "sections": [...] }
  }
}
```

---

#### `POST /api/inspections`
Create a new inspection.

**Roles:** `owner`, `manager`, `inspector`

**Request body:**
```json
{
  "propertyAddress": "456 Oak Ave, Portland",
  "clientName": "Bob Jones",
  "clientEmail": "bob@example.com",
  "templateId": "template-id",
  "inspectorId": "user-id",
  "referredByAgentId": "optional-agent-id"
}
```

**Response:** `201 Created`
```json
{ "message": "Inspection created successfully", "inspection": { ... } }
```

---

#### `DELETE /api/inspections/:id`
Move an inspection to the recycle bin. It disappears from every ordinary surface and its public links stop resolving, but everything stored with it — results, photos, reports, invoice, agreement records — is kept untouched for 30 days, so it can be restored exactly as it was. After 30 days in the bin it is permanently purged with everything it owns. The inspection must belong to the caller's tenant.

**Roles:** `owner`, `manager`, and `inspector` users who are the inspection's lead, or who have been granted the `scheduleOthers` capability, and who hold the `deleteInspection` capability. A helper on the inspection and any other inspector receive `403`. Staff always receive `403`.

**Response:**
```json
{ "success": true }
```

Returns `404` if the inspection is not found, belongs to a different tenant, or is already in the recycle bin.

#### `GET /api/inspections/trash`
List the recycle bin: inspections deleted within the last 30 days, newest deletion first, each with who deleted it and when it will be permanently purged. `owner`, `manager` and anyone with `scheduleOthers` see the whole company's bin; an inspector sees only the inspections they lead. Everyone needs the `deleteInspection` capability; staff receive `403`.

#### `POST /api/inspections/trash/:id/restore`
Restore a binned inspection exactly as it was when it was deleted; its public links resolve again. The same permission as deleting it. Returns `404` if the inspection is not in the recycle bin.

#### `DELETE /api/inspections/trash/:id`
Permanently delete a binned inspection and everything stored with it now, instead of at the end of the 30 days. This cannot be undone. The same permission as deleting it. Returns `404` if the inspection is not in the recycle bin.

---

#### `PATCH /api/inspections/:id`
Update editable metadata on an inspection. Only the fields included in the request body are changed.

**Roles:** `owner`, `manager`, `inspector`. Changing `inspectorId` requires the `scheduleOthers` capability. Changing `date` requires it too, unless the caller is on the inspection (lead or helper), who may move the date of their own job. Repeating the stored assignee or date is not a change. Anyone else receives `403` for such a change and can still edit the other fields.

**Allowed fields:** `propertyAddress`, `date`, `inspectorId`, `price`, `status`, `paymentRequired`, `agreementRequired`, `propertyType` and the other fields of the update schema (`UpdateInspectionSchema`). Client identity is managed through the People endpoints, not here. A `price` in the body is a price somebody set — including `0`, which states a free job: with no invoice and no service lines it shows as $0 on the inspections list, where an inspection nobody has priced yet shows no price (an invoice amount, else the service-line total, still takes precedence over this cached price). Setting a price, $0 included, needs the `inspectionFees` capability.

Valid `status` values: `draft`, `completed`, `delivered`

**Request body (all fields optional):**
```json
{
  "propertyAddress": "99 Updated Ave, Portland",
  "clientName": "Jane Smith",
  "clientEmail": "jane@example.com",
  "date": "2025-07-01T10:00:00.000Z",
  "inspectorId": "user-id",
  "price": 45000,
  "status": "completed"
}
```

**Response:**
```json
{ "inspection": { ... } }
```

Returns `400` if no valid fields are provided or `status` is not a recognised value. Returns `404` if the inspection is not found or belongs to a different tenant.

---

#### `GET /api/inspections/:id/results`
Get the field data collected for one report of an inspection: the report
named by `?reportId=...`, or the primary report when none is named.

**Response:**
```json
{
  "data": {
    "roof_1": { "status": "Monitor", "notes": "Wear on north side", "photos": ["key1", "key2"] },
    "foundation_1": { "status": "OK", "notes": "" }
  }
}
```

---

#### ~~`PATCH /api/inspections/:id/results`~~ — does not exist

**There has never been a `PATCH` on `/{id}/results`; the only method there is
`GET`.** The bulk write path is `POST /api/inspections/:id/results/batch`, and
in normal editing nothing calls it per keystroke either: the editor's writes go
into a Yjs document held in a Durable Object, and the DO is the only writer of
`inspection_results.data`. See
[`../concepts/collab-editing.md`](../concepts/collab-editing.md).

This phantom route has cost real time before — `develop/testing.md` records an
E2E spec that patched it, got a silent 404 on its seed step, and stayed green
while testing nothing.

---

#### `POST /api/inspections/:id/complete`
Mark an inspection as completed and email the report link to the client.

**Roles:** `owner`, `manager`, `inspector`

**Response:**
```json
{ "success": true, "emailSent": true }
```

---

#### `POST /api/inspections/:id/upload`
Upload a photo to R2 storage for a specific checklist item.

**Roles:** `owner`, `manager`, `inspector`

**Request:** `multipart/form-data`
- `file` — image file
- `itemId` — checklist item ID the photo belongs to

**Response:**
```json
{ "key": "tenant-id/inspection-id/item-id_abc123_photo.jpg", "success": true }
```

---

#### `POST /api/inspections/:id/photos/copy`
Copy photos already stored under this inspection onto fresh keys in the same
inspection, so one shot can be referenced from another checklist item or defect
row as an independent file. The original plus its cropped/annotated variants
are copied; only keys directly inside this inspection's own photos folder are
read, and a key naming anything else answers `404` before any object is
touched. This route only stores the copies — the client records the returned
keys on the item or defect row itself.

**Roles:** `owner`, `manager`, `inspector`

**Request:** `application/json`
- `entries` — up to 10 of `{ key, croppedKey?, annotatedKey?, mediaId? }`

**Response:** one slot per requested entry, in order; `null` when that entry
could not be copied.
```json
{ "success": true, "data": { "copies": [{ "key": "tenant-id/inspections/id/photos/new-media.jpg" }] } }
```

---

#### Inspection video (`/api/inspections/:id/media/video/*`)

Video lives on R2 by default; Cloudflare Stream is an optional backend that
needs both the `STREAM` binding and `STREAM_CUSTOMER_SUBDOMAIN`. The
Stream-only poster route (`POST /api/inspections/:id/media/video/poster`)
answers `503` when the `STREAM` binding is absent, rather than failing
inside the Stream service — the same fail-closed shape as a stored Stream
video on a deployment that has since dropped the binding. R2 videos set
their poster through the token-gated R2 poster upload instead.

---

#### `GET /api/inspections/:id/photo?key=<r2-key>`
Streams a photo from R2, scoped to the caller's tenant and inspection by the key
prefix. `?download=1` forces an attachment named after the stored original;
`?w=<px>` serves an on-the-fly thumbnail. The key contains `/`, which is why it
travels as a query parameter rather than a path segment.

The public report viewer has its own token-scoped twin in `public-report.ts`.
(This section used to describe `GET /api/inspections/files/:key`, a route that
does not exist.)

---

#### `GET /api/inspections/templates`
List all inspection templates for the tenant, newest first; name and id break
same-millisecond ties, so the order is deterministic. Each row carries
`createdAt` (epoch ms).

**Response:**
```json
{
  "templates": [
    { "id": "template-id", "name": "Standard Home Inspection", "version": 1, "createdAt": 1767225600000 }
  ]
}
```

---

#### `GET /api/inspections/inspectors`
List all users (inspectors) in the tenant.

**Roles:** `owner`, `manager`, and `inspector` users who have been granted the `scheduleOthers` capability

**Response:**
```json
{
  "inspectors": [
    { "id": "user-id", "email": "john@example.com", "role": "inspector" }
  ]
}
```

#### `GET /api/tenant/inspection-prefs`
Company inspection preferences (editor defaults, defect-field policy, external access policy). Editor defaults include `mobileRatingMode` (`speed` by default, or `inline` for rating levels in each mobile checklist row).

**Roles:** `owner`, `manager`, `inspector`

#### `PATCH /api/tenant/inspection-prefs`
Partially update the company inspection preferences. Fields not sent are left unchanged.

**Roles:** `owner`, `manager`, `inspector`. The external access policy fields `agentRepairAccess` and `reportLinkTtl` can be changed only by `owner` and `manager`; an inspector sending either receives `403`.

#### `GET /api/tenant/inspection-prefs/report-link-expiry`, `POST /api/tenant/inspection-prefs/report-link-expiry`
Count the live report links, and apply an expiry to every existing one.

**Roles:** `owner`, `manager`

#### `GET /api/inspections/schedule-conflicts`
Advisory same-day-hour collision check for one inspector. Returns the colliding inspections' ids, property addresses, dates and stored start/end instants (`startMs`/`endMs`, null when the booking carries no time). Query: `date` (required), `inspectorId` (defaults to the caller), `excludeId`.

**Roles:** `owner`, `manager` and `inspector`. Checking an inspector other than yourself requires `owner` or `manager`, or an inspector granted the `scheduleOthers` capability; otherwise the response is 403. An inspector may always check their own schedule.

---

### AI Assist

#### `POST /api/ai/comment-assist`
Rewrite a rough inspector note into a professional, objective comment using the configured OpenAI-compatible endpoint (`AI_BASE_URL` / `AI_MODEL`, or the company's own).

**Roles:** any authenticated user

**Request body:**
```json
{
  "text": "Some rust visible",
  "context": "Electrical Panel"
}
```

- `text` (required) — the raw inspector note to rewrite
- `context` (optional) — checklist item label used as context for the AI

**Response:**
```json
{
  "text": "Rust observed on the electrical panel enclosure. Recommend evaluation by a licensed electrician to assess corrosion extent and potential impact on panel safety."
}
```

> Requires AI to be configured: a resolvable credential (the tenant's own key, or a deployment-provided one in `saas`) **and** `AI_MODEL`. Returns `503` when either is missing, and `500` when the model call itself fails.

---

#### `POST /api/ai/auto-summary`
Generate a high-level defect summary from an inspection's collected results using the configured OpenAI-compatible endpoint (`AI_BASE_URL` / `AI_MODEL`, or the company's own).

**Roles:** any authenticated user

**Request body:**
```json
{ "inspectionId": "abc12345" }
```

**Response:**
```json
{
  "summary": "The inspection identified significant concerns with the roof shingles and electrical panel that warrant immediate attention from licensed contractors."
}
```

If no defect-status items are recorded the response is:
```json
{ "summary": "No significant defects observed during this inspection." }
```

> Requires AI to be configured (a resolvable credential **and** `AI_MODEL`; `503` otherwise). Returns `403` if the inspection does not belong to the caller's tenant, `404` if no results exist.

---

### Availability

#### `GET /api/availability`
Get the calling inspector's weekly availability schedule.

**Roles:** any authenticated user

**Response:**
```json
{ "availability": [{ "id": "...", "dayOfWeek": 1, "startTime": "09:00", "endTime": "17:00" }] }
```

---

#### `PUT /api/availability`
Replace the calling inspector's entire weekly schedule (full replace, not merge).

**Roles:** any authenticated user

**Request body:**
```json
{
  "slots": [
    { "dayOfWeek": 1, "startTime": "09:00", "endTime": "17:00" },
    { "dayOfWeek": 3, "startTime": "09:00", "endTime": "17:00" }
  ]
}
```

**Response:** `{ "success": true, "count": 2 }`

---

#### `GET /api/availability/overrides`
List date-specific availability overrides for the calling inspector.

---

#### `POST /api/availability/overrides`
Add a block-out date or custom-hours override.

**Request body:**
```json
{ "date": "2025-07-04", "isAvailable": false }
```
```json
{ "date": "2025-12-24", "isAvailable": true, "startTime": "09:00", "endTime": "13:00" }
```

**Response:** `201 Created` — `{ "success": true, "override": { ... } }`

---

#### `DELETE /api/availability/overrides/:id`
Delete a date override by ID.

---

### Templates

#### `GET /api/inspections/templates`
List all inspection templates for the tenant.

#### `POST /api/inspections/templates`
Create a new template. **Roles:** `owner`, `manager`

**Request body:**
```json
{ "name": "Commercial Building", "schema": { "sections": [...] } }
```

#### `PUT /api/inspections/templates/:id`
Update a template name or schema. Bumps `version`. **Roles:** `owner`, `manager`

On both create and update, settings retired from the template format
(section applicability, section/item icons, a section identifier, an
author-written item display number) are removed from an older document on
arrival instead of being refused; the response reports how many as
`data.retiredSettingsRemoved`. Any other unrecognised key is still a `400`.
A section may carry `alwaysPageBreak: true` to start on a new page in the
published report; the template editor authors it from the section header.

A rich item in the schema may carry a `ratingCustom` marker saying the item
uses its own rating words instead of following the template standard:
`defectOptions` (words that count as defect), `nonDefectOptions` (words the
owner unchecked as defect; they resolve neutral — not defect, no severity —
and never feed the report summary), `pendingDefectReview` (guessed
defect words not yet confirmed), `orderDeviationConfirmed` (the owner kept an
order that runs opposite to good → bad), and `abbreviations` (owner-edited
abbreviations, word → abbreviation, stored only where they differ from the
derived default). A word cannot be in both `nonDefectOptions` and
`defectOptions` (or `pendingDefectReview`); that is a `400`. Absent means the
item follows the template standard.

#### `DELETE /api/inspections/templates/:id`
Delete a template. Returns `409` if any inspection references it. **Roles:** `owner`, `manager`

---

### Rating systems

#### `GET /api/rating-systems`
List all rating systems for the tenant (built-in and custom), each with its levels. **Roles:** `owner`, `manager`, `inspector`

#### `POST /api/rating-systems`
Create a custom rating system. A system needs 2–9 levels; `orderDeviationConfirmed` records that the owner explicitly confirmed the current level order even though it deviates from good-to-bad. **Roles:** `owner`, `manager`

#### `PUT /api/rating-systems/:id`
Update a rating system. Rewriting the levels clears `orderDeviationConfirmed` unless the new order is confirmed in the same update. **Roles:** `owner`, `manager`

#### `DELETE /api/rating-systems/:id`
Delete a rating system. **Roles:** `owner`, `manager`

---

### Equipment recalls

#### `POST /api/equipment/recall-check`
Match a nameplate against the locally synced CPSC and Health Canada recall library (major appliances, HVAC, water heating). Joint recalls are reported once, and Health Canada answers carry the Open Government Licence – Canada attribution. The body carries the plate fields; an optional inspection-item `context` (`inspectionId`, `sectionId`, `itemId`, optional `reportId`, `unitId` and equipment `group` for multi-unit items) records check metadata (tier, data date, input hash — never the conclusion) for publish readiness. **Roles:** `owner`, `manager`, `inspector`

**Request body:** `{ "brand": "GE", "model": "JP3030DJ4BB", "serial": "LT081200Q", "equipmentType": "range", "manufactureYear": 2022, "fuel": "Natural Gas" }` — `serial`, `equipmentType`, `manufactureYear` and `fuel` are optional. A notice naming a different fuel than the recorded one is excluded with that reason.

**Response:** `{ "success": true, "data": { "tier": "recall", "dataAsOf": "2026-12-29T00:00:00.000Z", "stale": false, "notices": [...], "sources": { "cpsc": { "available": true, "dataAsOf": "..." }, "healthCanada": { "available": true, "dataAsOf": "..." } } } }`

`tier` is one of `recall` (exact model, serial/date scope includes this unit), `possible` (model family, undecidable scope, or brand on the same equipment type), `quiet` (brand hits only, off type or type unknown), `none` (no applicable notice as of `dataAsOf` — never a claim the equipment is safe; notices the plate positively excludes ride along as quiet notices with their reason), or `unavailable` (library never synced; `dataAsOf` is null and no conclusion is offered). `stale` is true when the last successful sync is over 3 days old. `sources` states per-source coverage separately: a source that never synced held no data for the check (with `stale` still false when the other source is fresh), so a `none` verdict from incomplete coverage is not a clean bill. Notices are capped at 10, strongest first, each with its `match` kind (`model`, `model_family`, `brand`), its own `level` (`recall`, `possible`, `quiet`), a `reason` when it is possible or quiet (what would decide it, or why it does not apply — serial out of range, made after the notice period, fuel mismatch, and so on), `scopeEndYear` when the notice states a manufacture bound, and `serialInScope` when the recorded serial falls inside the notice's serial scope.

#### `POST /api/equipment/recall-feedback`
Record that a recall notice shown for this equipment is not a match. **Roles:** `owner`, `manager`, `inspector`

**Request body:** `{ "noticeId": "cpsc:9770", "brand": "GE", "model": "JP3030DJ4BB", "serial": "LT081200Q" }` — `serial` is optional; tenant and inspector come from the verified session, never the body. The report stays in this deployment under the workspace and feeds the admin feedback count; nothing is sent to the platform.

**Response:** `{ "success": true, "data": { "recorded": true } }`

#### `GET /api/equipment/recall-readiness?inspectionId=&reportId=`
Which recorded equipment items were not (re)checked for recalls, plus serial numbers recorded on more than one item. `reportId` is optional and names the report to read (omit for the primary report); unchecked and duplicate items carry `unitId` and, for multi-unit items, `group`. A non-blocking publish prompt. An `input_changed` item carries `lastCheck.checkedAt`, when the superseded check ran. The same payload rides along as `recallCheck` on `GET /api/inspections/:id/publish-readiness` (omitted when it cannot be computed), so the publish pre-flight is one call. **Roles:** `owner`, `manager`, `inspector`

#### `POST /api/ai/nameplate-read`
Transcribe equipment data plates from up to eight photos already stored on the named inspection. Photo keys must sit in that inspection's folder under the caller tenant; bytes are resolved server-side. Runs only on the workspace's own attested AI key (the managed source is refused for photo transcription), provenance-recorded and metered independently as nameplate work, on the optional vision model when set (blank inherits the text model). Nothing is saved; the transcription returns for human confirmation, or `ok: false` with a typed `reason` (`vision_unsupported`, `no_plate`, `failed`) and a sentence when no plate could be read. `vision_unsupported` means degrade to manual entry. **Roles:** `owner`, `manager`, `inspector` with the `editReports` capability

**Request body:** `{ "inspectionId": "insp_123", "itemId": "hvac-1", "photoKeys": ["t1/inspections/insp_123/photos/p1.jpg"], "mode": "batch" }` — all four fields are required. `mode` is `batch` (the selected photos read together, at most eight keys) or `single` (exactly one key; more is rejected). `itemId` is context only; nothing is written to it.

**Response:** `{ "success": true, "data": { "ok": true, "plates": [...], "error": null, "reason": null, "readAt": "2026-12-29T00:00:00.000Z", "aiCallId": "..." } }` — one plate entry per physical plate, with per-field readings (value, confidence, uncertain characters), extra printed ratings, and a printed manufacture date when the plate states one.

#### `GET /api/admin/recall-sync/sources`
Sync state per source (CPSC and Health Canada), with the Open Government Licence – Canada attribution for Health Canada, plus `feedback`: the workspace's not-a-match feedback aggregated per notice (the same list `GET /api/admin/recall-feedback` returns). **Roles:** `owner`, `manager`

#### `GET /api/admin/recall-feedback`
Not-a-match feedback aggregated per notice for this workspace, most dismissed first. Tenant-local. **Roles:** `owner`, `manager`

#### `GET /api/admin/recall-sync`
Recall library sync state: last success (or seed snapshot) date, publish cursor, stored notice count, last error, stale flag, and `feedbackCount` (not-a-match reports recorded by this workspace). **Roles:** `owner`, `manager`

#### `POST /api/admin/recall-sync/run?source=cpsc|health_canada`
Run one bounded sync chunk now instead of waiting for the scheduled job. `source` selects the library source and defaults to `cpsc`; any other value is rejected. Idempotent: triggering while a sync holds the lock returns current state unchanged. The response carries the post-chunk state plus `processed`, `examined`, `elapsedMs` (wall-clock time for the chunk, fetch wait included — not a CPU measurement; Workers timers do not advance during synchronous execution, so CPU comes from production CPU profiling), `more`, `locked` and `error`. When `error` is set, records committed before the failure stay committed and are counted in `processed`/`examined`; the cursor and last-success do not move, so a retry resumes the same window and replays idempotently. **Roles:** `owner`, `manager`

---

### Google Calendar

#### `GET /api/calendar/connect`
Redirect the inspector's browser to Google OAuth consent. Requires `GOOGLE_CLIENT_ID` to be configured and a valid `__Host-inspector_token` cookie. Returns `501` if not configured.

#### `GET /api/calendar/callback`
Public OAuth redirect from Google. Exchanges the authorization code for tokens, fetches the primary calendar ID, and stores `googleRefreshToken` + `googleCalendarId` on the `users` row. Redirects to `/inspections?calendar=connected`.

#### `DELETE /api/calendar/disconnect`
Clears stored Google tokens from the `users` row. Requires `__Host-inspector_token` cookie.

#### `POST /api/calendar/sync`
Fetches the inspector's Google Calendar events for the next 30 days and inserts `availabilityOverrides` rows for any busy blocks. Existing overrides for the same date are skipped. Requires `__Host-inspector_token` cookie.

**Response:**
```json
{ "success": true, "blockedDatesCreated": 3, "totalEvents": 12 }
```

---

### Admin

#### `GET /api/admin/export`
Export a company's inspections, templates, agreement templates, inspection results, agreement signing requests and per-signer records as JSON. This is a data download. It does not include photos, report PDFs, settings, invoices or team members, and the JSON export is not re-imported. Contacts, members and inspections are also available as CSV (`GET /api/data/export/contacts`, `/members`, `/inspections`). The CSV downloads are for your own records; the import wizard reads its own templates.

**Roles:** `owner`, `manager`

**Response:**
```json
{
  "success": true,
  "data": {
    "exportedAt": "2025-06-15T12:00:00.000Z",
    "tenantId": "tenant-id",
    "inspections": [...],
    "templates": [...],
    "agreements": [...],
    "inspectionResults": [...],
    "agreementRequests": [...],
    "agreementSigners": [...]
  }
}
```

Signing-request and signer rows leave out their access-token columns.

---

#### `POST /api/admin/invite`
Create a 7-day team invite link. Sends a Resend email if `RESEND_API_KEY` is configured, otherwise logs the link to console.

**Roles:** `owner`, `manager`

**Request body:** `{ "email": "new@example.com", "role": "inspector" }`

**Response:** `201 Created` — `{ "success": true, "inviteLink": "https://…/join?token=…", "expiresAt": "…" }`

---

#### `GET /api/admin/members`
List workspace members and pending invites.

**Roles:** `owner`, `manager`

**Response:**
```json
{
  "members": [
    { "id": "user-id", "email": "john@example.com", "role": "inspector", "createdAt": "..." }
  ],
  "invites": [
    { "id": "token", "email": "pending@example.com", "role": "inspector", "expiresAt": "...", "status": "pending" }
  ]
}
```

---

#### `GET /api/team/permission-templates`
List the permission templates a person can start from when inviting a team member or editing one: the built-in templates (`system: true`, fixed) followed by the company's own, oldest first. Each has a `baseRole` and the capability switches in `overrides` that differ from that role's defaults, exactly as they are copied onto an invite or a member. Also returns `maxCompanyTemplates`.

**Roles:** `owner`, `manager`

**Response:** `200 OK`
```json
{
  "success": true,
  "data": {
    "templates": [
      { "id": "inspector_trainee", "system": true, "name": "Trainee inspector", "description": "…", "baseRole": "inspector", "overrides": { "publish": false } },
      { "id": "template-id", "system": false, "name": "Weekend helper", "description": null, "baseRole": "staff", "overrides": { "companyFinance": true } }
    ],
    "maxCompanyTemplates": 25
  }
}
```

---

#### `POST /api/team/permission-templates`
Save a company template.

**Roles:** `owner`, `manager`

**Request body:** `{ "name": "Weekend helper", "baseRole": "inspector", "overrides": { "publish": false } }` — `baseRole` is `manager`, `inspector` or `staff`.

**Response:** `201 Created` with the template. `409` when the name is used by another live template or the company already keeps 25. `403` (`CAPABILITY_CEILING`) when a manager asks for a switch, or a base role, that turns on something the manager does not hold.

---

#### `PUT /api/team/permission-templates/{id}`
Replace a company template's name, base role and switches. People who already received it are not changed. Built-in templates cannot be changed (`400`). The same ceiling as on creation applies.

**Roles:** `owner`, `manager`

---

#### `DELETE /api/team/permission-templates/{id}`
Archive a company template: it can no longer be applied and its name can be used again. Nothing is deleted and nobody who received it is changed. Built-in templates cannot be archived (`400`).

**Roles:** `owner`, `manager`

---

#### `viewAllInspections` and the new-inspector default
`permissionOverrides` on `POST /api/team/invite` and `PATCH /api/team/members/{id}` accepts `viewAllInspections`. `false` limits an inspector to the inspections assigned to them; owners, managers and staff keep seeing everything whatever is sent, and the request stores nothing for them. A member edit that sends `permissionOverrides` replaces the whole map for every other switch, but `viewAllInspections` is kept unless the request states it: leaving the key out (or sending an empty map or `null`) never lifts a stored restriction, and only an explicit `true` or `false` changes it. `GET /api/team/defaults` and `PUT /api/team/defaults` carry `newInspectorsViewAll` (default `true`): when `false`, an inspector invite that does not mention `viewAllInspections` is stamped with `viewAllInspections: false`. An explicit value wins, and changing the default never reaches existing invites or members. See [Roles and capabilities](roles.md#inspection-visibility).

#### `POST /api/team/invite` and `PATCH /api/team/members/{id}` with `templateId`
Both accept an optional `templateId` (a built-in key or a company template id). Its role and switches are copied onto the invite or the member; any `permissionOverrides` sent alongside are applied on top. On the invite, `role` becomes optional (it must match the template's role if sent, and defaults to `inspector` when neither is given). An unknown id, or another company's, is `404`. The ceiling applies to the result exactly as to the same role and switches sent by hand.

---

#### `GET /api/admin/agreements`
List all agreement templates for the tenant.

**Roles:** `owner`, `manager`

**Response:**
```json
{
  "agreements": [
    { "id": "agreement-id", "name": "Standard Terms", "version": 1, "createdAt": "..." }
  ]
}
```

---

#### `POST /api/admin/agreements`
Create a new agreement template.

**Roles:** `owner`, `manager`

**Request body:**
```json
{ "name": "Standard Terms", "content": "# Inspection Agreement\n\nThis agreement..." }
```

**Response:** `201 Created`
```json
{ "success": true, "agreement": { "id": "agreement-id", "name": "Standard Terms", "version": 1, "createdAt": "..." } }
```

---

#### `PUT /api/admin/agreements/:id`
Update an existing agreement template. Bumps the `version` field.

**Roles:** `owner`, `manager`

**Request body** (all fields optional):
```json
{ "name": "Updated Terms", "content": "# Revised Inspection Agreement\n\n..." }
```

**Response:**
```json
{ "success": true, "agreement": { "id": "agreement-id", "name": "Updated Terms", "version": 2, "createdAt": "..." } }
```

Returns `404` if the agreement does not exist or does not belong to the caller's tenant.

---

#### `DELETE /api/admin/agreements/:id`
Delete an agreement template.

**Roles:** `owner`, `manager`

**Response:**
```json
{ "success": true }
```

Returns `404` if the agreement does not exist or does not belong to the caller's tenant.

---

> Machine-to-machine endpoints under `/api/platform/*` (e.g. `PATCH /api/platform/tenants/:slug`,
> `POST /api/platform/tenants/:slug/data-export`) are mounted only in multi-tenant (`APP_MODE=saas`) deployments and are not used by a standalone self-hosted deploy.

---

### Agent CRM

#### `GET /api/agent/my-reports`
List inspections referred by the calling agent. Owners and managers can pass `?agentId=<contact id>` to view any agent contact's reports; the agent role is not admitted.

**Roles:** `owner`, `manager`

**Query params (admin/owner only):** `agentId`

**Response:**
```json
{ "agentId": "agent-id", "reports": [...] }
```

---

#### `GET /api/agent/leaderboard`
Referral leaderboard — inspection counts grouped by `referredByAgentId`, descending.

**Roles:** `owner`, `manager`

**Response:**
```json
{
  "leaderboard": [
    { "agentId": "agent-id", "total": 12 },
    { "agentId": "agent-id-2", "total": 7 }
  ]
}
```

---

### Contacts

Owner, manager or inspector (staff is evaluated at the inspector tier);
writes also need the `manageContacts` capability. A caller limited to their
assigned inspections only sees contacts tied to those inspections.

- `GET /api/contacts` — list the company's contacts (clients, agents and
  other parties) with inspection counts and, for agents, referral counts.
  Live contacts by default; `archived=only` lists archived ones. Paged with
  `limit`/`offset`.
- `GET /api/contacts/:id` — the contact record, its inspection history and
  aggregate stats. `404` when the id is not in this company.
- `POST /api/contacts` — create a contact. Does not email them. `409` when
  an active contact already holds that email.
- `PUT /api/contacts/:id` — partial update despite the verb: only fields
  present are written, and a nullable field sent as `null` is cleared. An
  agent contact's email is frozen and a new value is ignored.
- `DELETE /api/contacts/:id` — a contact no inspection references is deleted;
  one that appears on an inspection is archived instead.
- `POST /api/contacts/:id/restore` — undo an archive. Report access is not
  restored with it.
- `GET /api/contacts/:id/access` and `POST /api/contacts/:id/access/revoke`
  — which report links the contact holds, and revoking them.

### Invoices and recording a payment

Listing needs the `companyFinance` capability; creating, sending, marking
paid and voiding are owner/manager. Amounts are integer cents.

- `GET /api/invoices` — all of the company's invoices, newest first,
  including voided ones. Not paged.
- `POST /api/invoices` — create a draft invoice with a company-unique
  number. Does not email the client.
- `POST /api/invoices/:id/mark-sent` — stamp the sent time; nothing is
  emailed.
- `POST /api/invoices/:id/mark-paid` — mark paid and record the method.
- `DELETE /api/invoices/:id` — void the invoice; the row is kept for the
  audit trail. Repeating the call is harmless.
- `POST /api/invoices/request-payment` — resolve or create the inspection's
  invoice, mark it sent and email the client a link to the public payment
  page. Needs the `inspectionFees` capability and the caller on the
  inspection (or holding `scheduleOthers`).

The payment ledger is append-only; money received outside the system is
recorded, never edited:

- `POST /api/invoices/:id/payments` — record an offline payment (cash,
  cheque, other). The date the money moved comes from the caller; the
  recording user comes from the session. `409` on a void invoice, `422`
  when the amount exceeds the outstanding balance unconfirmed.
- `GET /api/invoices/:id/payments` — the ledger rows, oldest movement first,
  with the recording user resolved.
- `POST /api/invoices/:id/payments/:paymentId/corrections` — correct a
  mistyped payment by appending a reversing row; the original survives.

---

## Tenant data-package endpoints (owner, native token)

These power the desktop export. They are owner-only. Data endpoints also require
a short-lived `X-Data-Job` bearer returned by `POST /jobs`; the job is re-scoped
to the verified tenant on every call. Application-layer daily budgets are off:
`X-Dp-Budget` is measurement-only and never returns 429.

- `POST /api/admin/data-package/jobs` — start an export/import job and take the lease. Requires `X-Step-Up-Token` for `data-export-start`.
- `POST /api/admin/data-package/jobs/:id/heartbeat`, `/resume`, `/complete`, `/abort`, `/cancel` — lease lifecycle (all POST). `cancel` is bearer-only (for the web status page); the others that touch an active job need `X-Data-Job`.
- `GET /api/admin/data-package/jobs` / `GET /api/admin/data-package/jobs/:id` — job list/status, no `X-Data-Job` needed.
- `GET /api/admin/data-package/jobs/:id/tables` — classification-derived table descriptors and column whitelist.
- `GET /api/admin/data-package/jobs/:id/tables/:table/rows?after=&limit=` — one keyset page; pass `next` back as `after`.
- `GET /api/admin/data-package/jobs/:id/media?cursor=&limit=` — one page of media objects under the tenant prefix, excluding platform prefixes.
- `GET /api/admin/data-package/jobs/:id/media/object?key=<relative-key>` — stream one object with `Range` support (`206`/`416`, `Accept-Ranges`, `ETag`, `Cache-Control: no-store`).

The same job ledger powers restoring a package into this workspace. These
endpoints are owner-only and need `X-Data-Job`; writes additionally need a
short-lived `X-Step-Up-Token`:

- `GET /api/admin/data-package/jobs/:id/import/plan` — read the import plan derived from the package.
- `POST /api/admin/data-package/jobs/:id/import/preflight` — validate every row against the destination schema and report what would be added, skipped or mode-invalid, without writing rows.
- `POST /api/admin/data-package/jobs/:id/import/batches` — apply one bounded batch of rows. Requires `X-Step-Up-Token` for `data-import-apply`.
- `POST /api/admin/data-package/jobs/:id/import/media` — copy one media object (metadata in the query string, raw bytes in the body), verifying its digest on write. Requires `X-Step-Up-Token` for `data-import-apply`.
- `PUT /api/admin/data-package/jobs/:id/import/archive` — store the byte-identical evidence archive. Requires `X-Step-Up-Token` for `data-import-apply`.
- `GET /api/admin/data-package/jobs/:id/import/archives` / `.../archives/:packageId` — list and read back imported evidence archives; the detail view re-runs the chain verifier. Read-only: no signing record is created or modified.
- `POST /api/admin/data-package/jobs/:id/revert/step` — undo an import one bounded step at a time, deleting everything it created. Requires `X-Step-Up-Token` for `data-import-revert`.

See [the format reference](./data-package-format.md) for the archive layout,
[the operating guide](../operate/data-package.md) for the offline verifier, and
[the move guide](../operate/move-to-self-host.md) for the end-to-end flow.

---

## Push device registration

`POST /api/notifications/devices` registers the caller's device for push
(`{ platform: "android" | "ios", token }`) and answers
`{ registered, pushConfigured }`; `pushConfigured` is false when the
deployment has no push credentials for that platform, in which case the
registration is stored and nothing is sent. `POST
/api/notifications/devices/unregister` (`{ token }`) drops the caller's
registration for that device. See
[`docs/integrations/push-notifications.md`](../integrations/push-notifications.md).

## Message thread attachments

A contact thread carries attachments the same way a per-inspection thread
does: `POST /api/messages/threads/:contactId/upload` (multipart) stores a
file under the thread and answers with its descriptor, the send route
accepts up to five such descriptors in `attachments`, and `GET
/api/messages/threads/:contactId/attachments/:attachmentId` downloads one,
scoped to messages the caller can see.

## Response envelope

Both halves come from `server/lib/response.ts` (`sendSuccess` / `sendError`) and
are the same on every endpoint that uses them:

```json
{ "success": true, "data": { }, "meta": { } }
```

```json
{ "success": false, "error": { "message": "…", "code": "…", "details": { } } }
```

`code` is the machine-readable half and is what a client should branch on;
`message` is for a person. `details` carries whatever the specific failure can
say — the AI refusals, for instance, put their reason vocabulary there.

(The flat `{ "error": "…" }` shape this section described until 2026-09-09 was
never what the code sends.)

Common status codes:
- `400` — Missing or invalid request fields
- `401` — Missing or invalid JWT
- `402` — Subscription required (tenant status is `past_due` or `pending`; non-GET mutations blocked)
- `403` — Forbidden (insufficient role or tenant mismatch)
- `404` — Resource not found
- `409` — Conflict (e.g., deleting a template that is in use)
- `500` — Internal server error
- `503` — Dependency unavailable (e.g., missing API key, setup not complete)
