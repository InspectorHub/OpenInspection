# Native clients

The engine can serve an offline-first native app (iOS, Android, Windows). This
page describes the server-side mechanisms: how a native client signs in, how it
and the server agree on a version, how it uploads media and reconnects its
editor, how work captured offline reaches the server, and which parts of the API
are a promise to installed binaries and therefore may only grow.

It is written for two readers: an operator who runs a deployment, and a
contributor who changes the engine. The native app itself is a separate
project; nothing here depends on how it is built.

---

## 1. Turning it on

Set `NATIVE_CLIENT_ENABLED` to `true` (or `1`) on the worker and redeploy.

```jsonc
// wrangler.local.jsonc, under "vars"
{ "vars": { "NATIVE_CLIENT_ENABLED": "true" } }
```

The switch is **off by default**, and off means closed rather than quiet:

- the authorization step, the token exchange and the refresh grant refuse a
  native client;
- a native access token presented to `/api/*` is rejected (on `/mcp` a native
  grant is always refused with `403`, whatever the switch says);
- a one-time WebSocket ticket (section 7) is rejected;
- the token-only upload routes (section 8) answer `404`.

Everything else behaves exactly as it did. The OAuth provider is mounted when
either `MCP_ENABLED` or `NATIVE_CLIENT_ENABLED` is set (`oauthProviderEnabled` in
`server/lib/mcp/flag.ts`), but the two switches stay independent:

- With only `NATIVE_CLIENT_ENABLED`, the MCP surface is off. The consent page
  answers `404` to an authorization that asks for MCP scopes, the token endpoint
  refuses an MCP grant (`400 invalid_grant`, and the grant is revoked), and
  `/mcp` answers `404` even to a token issued while MCP was on. Client
  registration is open on any deployment that mounts the provider, so this is
  what stops a registered client from being turned into an MCP token.
- With only `MCP_ENABLED`, a native authorization, exchange or refresh is refused
  as described above.
- An MCP grant can never be used as a native session or the reverse (see the
  `native` scope below).

Deploy order matters when you upgrade: apply the migrations **before** the new
code (section 14).

---

## 2. Signing in: OAuth with the `native` scope

A native client authenticates with the same OAuth 2.1 provider that serves MCP
(`/oauth/authorize`, `/oauth/token`, `/oauth/register`), asking for the scope
`native`. A native grant carries exactly that scope and no MCP module scopes,
whatever else the client asked for.

| Rule | Detail |
|---|---|
| Flow | Authorization code with PKCE. **`S256` is required**: a request without a challenge, or with `plain`, is refused. |
| Redirect URI | Only a **private-use scheme containing a dot** (reverse-domain form, for example `io.example.app:/callback`) or an **IP-literal loopback** (`http://127.0.0.1` or `http://[::1]`). `https`, the hostname `localhost` and remote `http` are refused. The dot requirement excludes every scheme a browser treats as active content (`javascript`, `data`, `file`, ...). See "Redirect URIs" below. |
| Consent screen | Shows the app name, the scheme the code will be delivered to (or "this computer" for a loopback redirect), and an "unverified app" label. Client registration is open, so the name is whatever the client claimed. |
| Roles | `owner`, `manager`, `inspector` and `staff` (the office role; it signs in to the same workbench, and what it may change is decided by its capabilities, as on the web). The `agent` role is refused before any grant exists, and before the consent page is shown. |
| Access token | Opaque, **1 hour**. |
| Refresh token | Finite lifetime plus a sliding idle limit — see "Refresh lifetime" below, which is the one place the numbers are stated. |
| Transport | The client sends the token as `Authorization: Bearer`. No cookie is involved. |
| Scope | There is one scope, `native`, and it is not narrower than a web session. See "What a native token can do" below. |

### What a native token can do

A native access token is equivalent to a full web session for the member it was
issued to. It reaches every `/api/*` route that member's role reaches, including
team management, password and two-factor changes. There is no narrower scope,
and that is by design: the app is the product's own client, not a third party.
This is why the consent screen names the app, the redirect target and an
"unverified app" label, and why the redirect rules below are strict.

### Redirect URIs

Version 1 accepts only a dotted private-use scheme and an IP-literal loopback.
**An `https` callback (a universal link or app link) is not supported**: with open
dynamic registration, an `https` redirect would let anyone register a client whose
code is delivered to a web origin they control, so allowing it would need an
operator-maintained allowlist. Android uses a private scheme instead.

**How the rule is enforced.** The OAuth provider (1.x) only accepts a private-use
scheme when the deployment-wide option `allowPrivateUseRedirectUris` is on, and it
is on, because native clients need it. The option applies to every client, so the
per-client rule above is our own check, `isRedirectAllowedForScope`, run by both
the authorize page and the consent action: a private-use scheme is accepted for a
native authorization, and for other (MCP) clients only for a short list of editor
schemes. Anything else outside https and loopback is refused.

### Refresh lifetime

A native refresh token is issued with a finite lifetime (400 days,
`NATIVE_REFRESH_MAX_TTL_S`) and a 90-day idle window (`NATIVE_IDLE_LIMIT_S`)
that every refresh re-arms. The provider enforces the window by expiring the
grant; a refresh after it answers `400 invalid_grant`, and the grant record is then
dropped by the store's own expiry rather than revoked at that moment.

### Grants are not bound to a device

A grant belongs to a member and a client id, not to a device. Authorizing again
under the same client id does **not** revoke the member's earlier grant, so a
second phone, or a reinstall, does not sign the first one out. Register one
client per installation (`POST /oauth/register` is cheap) so the member's list of
connected apps shows each device as its own row and one can be revoked alone.

To keep abandoned installs from piling up, each member keeps at most
`NATIVE_GRANTS_PER_USER_MAX` (10) native grants: when a new one would exceed it,
the oldest by creation time are revoked. This is best effort and never undoes the
sign-in that triggered it. The member's MCP grants are never touched.

### What ends a session

A token is checked against the member's row on every request, and the grant is
revoked on the events below. Either is enough to stop access.

| Event | Effect |
|---|---|
| Member removed | Every OAuth grant the member holds is revoked; the token also fails the row check, and a refresh re-reads the row too. |
| Member re-invited after removal | The reactivated account keeps its id, so every grant that id still holds is revoked when the invitation is accepted. |
| Password change or reset | Grants are revoked. As a second line, the `pwchanged:{userId}` marker that cuts off web sessions is also read for a native token: a grant made before the marker is refused on use and on refresh (a grant made after it is unaffected). The marker is kept for `CREDENTIAL_MARKER_TTL_S` (see [`../concepts/kv-cache.md`](../concepts/kv-cache.md)), longer than the idle limit above, so it covers every grant that could still refresh; a grant left unused past the idle limit is refused by that rule anyway. Revocation remains the primary control and the marker is the fallback for when it failed. Like the web session check, no bound KV skips the comparison and a KV read that fails refuses the token. |
| Role change | Grants are revoked, so no token keeps the old role. Between the change and the revocation the role used is the row's current role, never the one captured at consent. |
| Role no longer native-capable (for example `agent`) | The token resolves to no identity. |
| Account self-deletion | Grants are revoked. |
| `NATIVE_CLIENT_ENABLED` turned off | Every native token and ticket is refused immediately. |

Consent is written to the audit log as `native.grant.created`. A refresh that is
refused for any of the reasons above also revokes the grant it was made with, so a
grant cannot outlive the switch, the membership or the credential that allowed it.
The refresh re-reads the member's row and the marker before it issues a token, so
a revocation that failed when the member was removed cannot be bypassed by
refreshing.

When a refresh is refused because the member was removed (removal, account
self-deletion, re-invitation of a removed member, or the row re-read above), the 400 `invalid_grant` body carries one
extra top-level field, `session_end_reason: "member_removed"`; the `error` code is
unchanged and clients that ignore unknown fields behave as before. Every other
refusal, including a grant that expired or never existed, has no such field. The
value comes from a fixed list and is looked up by the grant id in the refresh token.

---

## 3. Offline time limit: `offline_max_days`

The company setting `offline_max_days` (API field `offlineMaxDays`, integer
1 to 365, default 30) is how long a device may stay offline before it locks its
local data. The **device enforces it**; the server only publishes it, in
`GET /api/client/session`. Change it with `PATCH /api/admin/tenant-config`.
A company with no configuration row reports the default.

The same response carries two more fields a device needs while it is locked or
offline:

- `serverNowMs`: the server clock when it answered, in whole milliseconds since
  the Unix epoch. It is read on the server after all other work and is never
  derived from anything the client sends (not the `Date` request header, not a
  query parameter, not the token). Treat it as "now, give or take network delay".
  A device uses it to re-anchor the clock behind its offline limit. The response
  carries `Cache-Control: private, no-store`, so an older answer cannot be
  replayed to set the device clock back. A response without this key comes from
  an older server.
- `tenantName`: the display name the company set for itself, trimmed and cut to
  200 characters, or `null` when it has none. It is never replaced by a default
  or by the deployment's own name; a device shows its own neutral wording for
  `null`. A response without this key comes from an older server.

The `Date` response header is also readable by the app's WebView (see section 5),
but it has one-second resolution, and the edge adds it to the response, so prefer
`serverNowMs`.

### Deleted inspections and local copies

When an inspection is hard-deleted on the server, a device that already holds a
local copy is told on its next successful connection, not at the moment of
deletion.

**Who implements what.** The server half is in this repository: the
`POST /api/client/inspections/visible` endpoint and the hard delete that removes
what the server holds. The device half described next (the reconcile on
connecting, removing a local copy, and quarantining a copy that holds unsent data)
is implemented by the native client. Nothing in this repository runs on a device,
so the guarantees below hold only for a client that implements them.

**How a device reconciles.** On connecting, the device sends the ids of its local
inspections to `POST /api/client/inspections/visible` and receives the subset the
signed-in user can still see. The `owner`, `manager`, `inspector` and `staff` roles may call
it (`staff` is evaluated at the inspector tier); any other role gets a `403`,
so a device signed in as such a member must not treat that answer as
"everything was deleted". For each local
inspection that is not in that subset:

- if the device holds **no unuploaded data** for it, the local copy is removed;
- if it holds **unuploaded data** (edits or photos not yet sent), the copy is
  **quarantined**: it is hidden from normal lists and kept so the user can export
  it or remove it deliberately. Nothing is deleted from under unsent work.

A reconcile that fails (no network, a server error, a rejected request) removes
nothing. The device treats an error as "unknown", never as "everything is gone".

**What is guaranteed.** After a device's next successful reconcile, it no longer
shows a copy of an inspection the server has deleted, apart from a quarantined
copy that holds unuploaded data.

**What is not guaranteed.**

- A device that stays offline keeps its copies until it connects again, or until
  it locks its local data after `offline_max_days`, whichever the device reaches
  first.
- Copies made outside the app are out of scope: system screenshots, the camera
  roll and exported packages are not tracked or removed.

**Server side.** Hard-deleting an inspection removes its rows, its stored media
and, when the collaborative editing Durable Object (`INSPECTION_DOC`) is bound, the
stored document behind each of its reports. That last step runs after the delete
has completed and is best effort: if it fails, the delete still succeeds, the
failure is logged as a warning with the inspection id, and the `inspection.delete`
audit event records `collabPurge: "failed"` (`"ok"` when it worked, `"skipped"`
when the namespace is not bound or the inspection had no report).

**Known leftover.** The collaborative document storage of inspections deleted
before this purge existed may still hold content. A Durable Object cannot be
enumerated and the report ids of those deletions were not recorded, so there is no
sweep that can find them.

---

## 4. Version handshake

The server can ask old app versions to update. All of it is optional: with no
variables set, no app is ever asked to update.

| Variable | Meaning |
|---|---|
| `NATIVE_MIN_VERSION_<PLATFORM>` | Lowest version still allowed to make changes. Below it, ordinary API calls answer `426`. |
| `NATIVE_RECOMMENDED_VERSION_<PLATFORM>` | Below it, the response carries a "recommended" signal and nothing is blocked. |
| `NATIVE_DOWNLOAD_URL_<PLATFORM>` | Where the client points the user to update. |
| `NATIVE_ACCOUNT_URL` | A page where a person manages or deletes their account, for example `https://example.com/account`. One value for every platform. Only an `https` URL without embedded credentials is accepted; anything else is ignored and logged. |

`<PLATFORM>` is `IOS`, `ANDROID` or `WINDOWS`. Versions are up to three numeric
components (`1`, `1.4`, `1.4.2`).

**Request headers** the client sends on every call: `X-Client-Platform` (`ios`,
`android` or `windows`) and `X-Client-Version`. A missing platform, a missing
version or an unparseable version never blocks anything; the rule fails open.

**Response header** `X-Client-Upgrade`: `required` or `recommended`, set when the
sent version is below the corresponding threshold. A browser can read it because
it is in `Access-Control-Expose-Headers` for the native origins.

**`426`** (`CLIENT_UPGRADE_REQUIRED`) is returned only when the status is
`required` **and** the call is not in `NEVER_BLOCK_RULES`
(`server/lib/native/client-version.ts`). Work captured on a device must always be
deliverable, so any version may still make these calls. A rule names a path and,
where the same path also serves reads, a method:

- the collab socket, collab import and ticket routes, and the inspection presence
  socket;
- the media upload-URL and video upload routes, and `/api/public/uploads/*`;
- `GET /api/client/session`, `POST /api/client/import` and `GET /api/client/compat`;
- the REST writes that hand over a captured inspection: `POST /api/inspections`
  (with the client's own id), `PATCH /api/inspections/{id}` and
  `POST /api/inspections/{id}/complete`. `PATCH /api/inspections/bulk` is a fixed
  route, not an inspection id, and is not on the list: an outdated app cannot use
  it to update inspections in bulk.

The method matters: `GET /api/inspections` and `GET /api/inspections/{id}` are
still refused with `426`, because an outdated app should hand its work over, not
pull current data. The tenant-wide presence socket (`/api/tenant/presence/ws`) is
not listed: it has no ticket route, so a WebView cannot open it.

**`GET /api/client/compat?platform=<platform>`** is public, so a client can call
it before signing in. It returns `minSupported`, `recommended`, `downloadUrl`
(each possibly `null`) and `serverContractVersion`. When `NATIVE_ACCOUNT_URL` is
set to a valid `https` URL the response also carries `accountUrl`; when it is
unset or invalid the key is absent (never `null` or an empty string). While native
clients are enabled it also carries `videoUpload`: `path` (the base of the chunked
upload routes), `chunkBytes`, `maxBytes`, `maxOpen` and `methods` (`chunked` and
`form`). A missing `videoUpload` means an older server, or one with native clients
off; the client then uses the single-request route. A company may be served from a
different video backend, so the provider in the create-upload answer, not this
field, decides whether the chunked route applies.

`serverContractVersion` rises only when a client cannot tell from the response
itself that something new exists, for example a new endpoint. New response fields
are detected by their key: `primaryReportId`, `serverNowMs` and `tenantName` are
always present on a server that has them, so a missing key means an older server.

`GET /api/inspections/{id}` also carries an optional `revisionStatus`: how the
inspection's date sits against the statutory form revision its template produces
(`current`, `superseding_soon`, `superseded_elsewhere`, `cannot_produce` or
`withdrawn`, with the fields each kind documents in the contract). Unlike the keys
above it is **omitted**, not sent as `null`, only when the inspection's template
declares no statutory form, or declares one without naming its revision; an
inspection that does produce a statutory form always carries it (a current one gets
`{kind: 'current'}`). A missing key therefore means either "no statutory form" or
an older server, and a client treats the two the same. The answer depends on the
inspection date and on the current time, so a cached copy can show an earlier one.
The same response declares `inspection.templateSnapshot` (optional; `null` when the
inspection has none or the stored value is not a readable object), which the editor
reads to render the checklist.

### Which versions are still in use

Retiring an old version is only safe once nothing runs it, so the server records
when each version was last seen. `GET /api/client/session`, which the app calls on
every start and refresh, upserts one row of the table `native_client_seen`
(`tenant_id`, `platform`, `client_version`, `first_seen_at`, `last_seen_at`) when
the request carries a valid `X-Client-Platform` and an `X-Client-Version` of up to
three dotted numbers (at most 32 characters; `1.4` is stored as `1.4.0`). Anything
else is ignored, not rejected.

- **Throttled.** A row is rewritten at most once an hour, so a busy fleet costs
  about one D1 write per version per hour.
- **Bounded.** A company holds at most 200 rows. Past that, new versions are not
  recorded and existing ones are still refreshed. Any signed-in member can fill the
  200 by sending invented versions, so the record can be crowded out; the only
  thing at risk is the completeness of the "last seen" record, and nothing else
  reads the table.
- **Best effort.** A failed write is logged and never changes the response.
- **Per company.** Rows carry `tenant_id` and are removed with the company on a
  purge.

To see what is still in use:

```sql
SELECT platform, client_version, datetime(last_seen_at / 1000, 'unixepoch') AS last_seen
FROM native_client_seen
ORDER BY platform, last_seen_at DESC;
```

Raise `NATIVE_MIN_VERSION_<PLATFORM>` above a version only after its `last_seen`
is older than your longest offline allowance (`offline_max_days`).

---

## 5. CORS for the app's WebView

A Capacitor WebView serves its pages from `capacitor://localhost` (iOS) or
`https://localhost` (Android), so its calls to the API are cross-origin. For
exactly those two origins the API answers with:

- the request headers `Idempotency-Key`, `X-Client-Version` and
  `X-Client-Platform` allowed, and `X-Client-Upgrade` and `Date` exposed (`Date`
  is not a CORS-safelisted header, so a WebView cannot read it otherwise);
- **no `Access-Control-Allow-Credentials`** and no `Set-Cookie` exposure.

The convention is **Bearer only, no credentials**: the app never relies on a
cookie, so the browser is never asked to send one cross-origin. Other origins cannot opt in to these headers; the
list is fixed in `server/lib/native/cors-origins.ts`. The Windows shell is served from
`https://localhost` too, so it is covered by the same entry.

For every other origin the API never reflects the caller's origin. Only this
deployment's own origin, `APP_BASE_URL`, and the origins listed in the optional
`CORS_ALLOWED_ORIGINS` setting (comma-separated) get `Access-Control-Allow-Origin`
with `Access-Control-Allow-Credentials: true`; anyone else gets no CORS headers.
Responses that depend on the Origin carry `Vary: Origin`. The public booking widget
routes (`/api/public/widget`, `/api/public/book`, and the booking lookups under
`/api/public`) answer any origin with `Access-Control-Allow-Origin: *` and never with credentials.
On a loopback host (`localhost`, `127.0.0.1`) the Vite dev origins on port 5173 are also allowed.

---

## 6. Client-provided inspection ids

`POST /api/inspections` accepts an optional `id` matching
`^[A-Za-z0-9_-]{1,64}$`, so a device can create an inspection offline and keep
referring to it by a name it chose. The id is not required to be a UUID.

| Case | Answer |
|---|---|
| New id | `201`, the inspection is created. |
| Id already belongs to an inspection in the same company that the caller may open (an owner or manager, or a member assigned to it) | `200` with the existing inspection. None of the create's side effects run again, so a retry is safe. |
| Id belongs to a record outside the company, or to an inspection in it that the caller is not assigned to | `409` `ID_CONFLICT`, the same answer for both, with no inspection fields. |
| Id belongs to an inspection this company deleted | `409` `INSPECTION_ID_DELETED`, with `details.inspectionId`. Retrying cannot succeed: keep the device's data and stop retrying. |

A create is several writes and cannot be one transaction. For an inspection with a
client-chosen id the writes after the inspection row run in a fixed order whose
**last step is the primary report**, so "the report exists" means "the create
finished". If the first attempt stopped before that, it answers with an error
(a `5xx`) and the retry, a replay of the same id, finishes the job from the
replay's own request body. What the first attempt already wrote stands, and the
new body only supplies the steps that are missing. The steps, each safe to run twice:

| Step | A repeat |
|---|---|
| Roster entry for the inspector | Added only to an inspection nobody is assigned to, so it never undoes a reassignment. |
| Automation notices (`inspection.created`) | Carry a deterministic dedup key, so the notices an earlier attempt wrote are not written again. |
| Client contact | Matched by email and reused, whatever the contact's type and however the address is cased, so a broker who is also a client is linked as the client rather than duplicated; a client with no email is matched by name. Two runs at the very same moment resolve to the one contact when there is an email; with a name only, they can each add one, as two simultaneous creates for one client always could. |
| People links (client, buyer's agent, listing agent) | Unique per inspection, contact and role. A role that already has someone is left as the first attempt wrote it, so a replay with a different body never changes the primary client; only a role that is still empty is filled. |
| Service lines and their price overrides | Written only while the inspection has none, under ids derived from the inspection and the service, so the amounts are never doubled. |
| `inspection.create` audit entry | Written under an id derived from the inspection, so there is one. |
| Primary report and results row | Added only if missing. |

The allowance and the discount are spent before any of this and are never spent
again by a replay. A replay checks the contacts it names against the company
before it writes anything, so it cannot link a contact from another company.
Until the report exists the inspection cannot be opened for editing, and
the collaboration routes answer `404` for it; the retry is what repairs that.

Nothing locks the steps, because each is safe on its own: a replay that arrives
while the first attempt is still running, or two replays at once, write the same
rows once between them. An inspection that was created whole is not touched by a
replay.

A replay by a member who may not open the inspection (not an owner or manager and
not on its roster) answers `409` `ID_CONFLICT`, as for an id held outside the
company. A client should treat that `409` as the **final outcome of that outbox
entry**: retrying it cannot succeed, and it must not be retried or silently
dropped. Surface it to the user.

Deleting an inspection records its id in the `inspection_tombstones` table, which never
expires and is not backfilled, so only inspections deleted after that migration are
remembered. A create that names such an id, whether sent directly or inside an offline
package, is refused (`INSPECTION_ID_DELETED`, or `PACKAGE_INSPECTION_DELETED` for a
package) and nothing is written. A delete whose tombstone cannot be written fails and
removes nothing, so it can be retried. A create replayed with the same
`Idempotency-Key` inside the 24 hour window still gets the stored answer, and the
migration must be applied before the code that reads the table is deployed.

---

## 7. One-time WebSocket tickets

A WebView WebSocket cannot send an `Authorization` header, and a native client
holds a bearer token rather than a session cookie. It trades its bearer identity
for a ticket and opens the socket with `?ticket=`.

- `POST /api/inspections/{id}/collab/ticket` issues a ticket. The caller must be
  a native session with access to that inspection.
- A ticket is valid for **60 seconds**, for **one use**, and for **one
  inspection**.
- It is accepted only on the WebSocket upgrade of that inspection's collab or
  presence socket (`/api/inspections/{id}/collab/ws`,
  `/api/inspections/{id}/presence/ws`). It is not a credential for any other
  route.
- The collab socket's first frame is `MSG_GENERATION` (4), the lineage id of the document; the restore frame (2) carries
  the same id after its type byte. A client that does not use it ignores both the frame and the extra bytes. See
  `docs/concepts/collab-editing.md`, "Lineage guard".
- Redemption deletes the ticket before using it. When the ticket is presented,
  the member's current role is read again; a member who was removed or demoted
  since issue cannot open the socket.
- Every failure (unknown, expired, used, wrong inspection, member gone, native
  clients disabled) is a `401`.

The ticket response lists `features`. When it contains `ack-v1`, a client may add
`&ack=1` to the collab socket URL to receive ack frames: byte `3` followed by a
length-prefixed Yjs snapshot (state vector and delete set) of the document as it
stands in the Durable Object's storage. The frame is sent after the storage write
succeeds, to every socket opened with `ack=1`, at most once per write and only
when the document changed since the last ack; a snapshot over 64 KiB is skipped.
`Y.snapshotContainsUpdate(snapshot, update)` tells whether an edit, deletions
included, is stored. It does not mean the edit reached other clients or the D1
projection. A socket opened without `ack=1` receives no such frame.

### Published reports take no edits

Once a report is published, clients read its frozen version and its content may not change silently. A write to a
published report's content is refused with `409` `REPORT_PUBLISHED` and the message `Report is published. Update and
republish?`. Nothing is written. The error's `details` carry `inspectionId` (and `inspectionIds` when several were
refused at once).

A report is **published** while its `reports.status` is `published`. The inspector lifts the lock with
`POST /api/inspections/{id}/edit-again` (body `{}`, or `{ "reportId": "…" }` for a report other than the primary one;
it needs the same capability as publishing). The report is then **editing**: its content accepts writes again, the
order stays published, no client link expires, and clients keep reading the latest published version until the next
publish freezes the following one. A report that was never published, or was retracted (`POST
/api/inspections/{id}/unpublish`, which also expires every client link), is a **draft** and is not locked. A publish with
nothing changed since the latest version restores the lock without creating a version.

Where a report stands is also readable without probing for the `409`. `GET /api/inspections/{id}`, each row of
`GET /api/inspections` and each dashboard row carry `publishedVersionNumber` (the version clients read, or `null` while
none is out, including after a retract) and `editingAgain` (`true` while a published report is open for editing again).
Both are derived from the primary report on every read and are never stored; there is no extra status value. A client
that shows "Published v3, unpublished edits" is combining exactly these two fields.

A published order whose primary report has no row yet counts as published (the row is created on demand by
`edit-again`): it reports the order's latest version number and `editingAgain: false`. `GET /api/inspections/{id}` also
returns `contentLocked`, the write guard's own answer for the primary report (the report and the order are both
published); a client that opens a report read-only should use it rather than infer it from the order status. In the hub
payload each report carries `latestVersionNumber`, the same number as `publishedVersionNumber` for the primary report.
Version numbers are monotonic per order, so with several reports they have gaps, and `versionCount` is not the "vN" a
reader means.

What the lock covers is every route that writes report content: results, items, notes, photos, videos and annotations,
units, the cover, the template snapshot, rating system and template upgrade, compliance and statutory inputs, cost
items, narratives, translations, property facts, the inspector signature, and a change to any inspection column the
report shows (`PATCH /api/inspections/{id}` with a changed address, date, property facts, cover and similar columns). A
field sent back unchanged is not a change. It does **not** cover the actions around a published report: resending or
forwarding it, payment, agreement signing, retracting it, people on the job, scheduling, services, messages and
documents.

What a client must do:

- **Offline package (`POST /api/client/import`).** A package that names a published inspection is refused whole with
  `409` `REPORT_PUBLISHED`; `details.inspectionIds` lists every published inspection in it. Nothing is applied and nothing
  is recorded as applied, so the device still holds every edit. Treat it as the first kind of refusal in "Splitting a
  package that one inspection keeps refusing": keep the named inspections on the device, send the rest, and ask the
  person whether to update and republish. If they confirm, call `edit-again` and send the same package again, which now
  applies; if they decline, discard the local edits. Queued writes inside an accepted package are not checked a second
  time.
- **Single writes (field sync routes, the editor's item and media routes).** The same `409`. Keep the edit and prompt the
  person in the same way.
- **The collaborative socket.** The Yjs protocol has no error frame, so the document answers with the WebSocket close
  code **`4409`** and the reason **`REPORT_PUBLISHED`**. The socket is closed straight after it opens when the report is
  published, and sockets that were already open when the report was published are closed with the same code. A client
  that is closed this way has not had its pending edits acknowledged (see the ack frame above): it keeps them in its local
  document, does not retry the socket until the person has chosen, and treats `4409` as final rather than as a dropped
  connection. After `edit-again` the same local document syncs normally. Reading is not affected: a published report still
  loads, and `GET` routes keep working.
- **Tickets.** `POST /api/inspections/{id}/collab/ticket` answers `409` `REPORT_PUBLISHED` for a published report, so a
  client learns before it opens a socket.

An update that reached the document through a socket that was open at the instant of publishing, and could not be told
in time, is merged into the document as before. Clients read the frozen version, so it is not visible to them, and the
edit is kept for the next publish.

Two windows are open by design. Edits accepted between the moment a report is marked published and the moment its
document is told (a fraction of a second) merge into the live results but not into the frozen version, while the phone is
told they are saved; clients are unaffected, and the next republish includes them. And the order the lock is read in is
covered by a timestamp: a document that was locked after the route last read the report's state keeps its lock.

Two writers are outside the lock on purpose. The administrative finding-key migration rewrites live results across every
inspection, published ones included, to rename keys; it changes how findings are addressed, not what they say, and clients
keep reading the frozen version. And the portal's `cmd.report.correct` is itself an explicit amendment: it changes the
named field and publishes a new signed version, so it does not need the lock lifted first.

On the web, the editor does not use a collab ticket (the session cookie authenticates its socket). When the socket is closed
with `4409` the connection stops reconnecting and reports `locked`; the page's results come from the loader, so a published
report still loads and reads as before.

---

## 8. Signed media uploads

A background upload can outlive the access token that started it, so uploads do
not use one.

1. The authenticated client asks for an upload URL:
   `POST /api/inspections/{id}/media/upload-url` for a photo, or the video
   create-upload route for a video. Only native sessions are offered this.
2. The response carries a URL with a signed token. The token is valid for
   **24 hours** (`expiresAt` is in the response), and names one company, one
   inspection and one media id. The photo token also names the member who minted
   it.
3. The client sends the file to `POST /api/public/uploads/photo?token=...` or
   `/api/public/uploads/video?token=...` as a multipart field named `file`, with
   no `Authorization` header.

Rules the upload route applies, in order:

- With `NATIVE_CLIENT_ENABLED` off the route answers `404`, even for a token that
  was minted while it was on and has not expired. (The web editor is never handed
  this URL; it uploads through its session.)
- A photo token is refused by the video route and the reverse; a tampered or
  expired token is `401`.
- Before reading any bytes it re-checks that the inspection still exists and that
  the member who minted the token is still an active member; otherwise `401` or
  `404`.
- The request **must declare `Content-Length`**: a missing or non-numeric length
  is `411`, and an oversized declaration is `413`, both before the body is
  buffered. The limits are 10 MiB for a photo and 64 MiB for a video sent in one
  request; a larger video answers `413 VIDEO_TOO_LARGE_FOR_FORM` (with
  `limits.maxBytes` and `limits.chunkedPath`) and goes through the chunked upload
  below, whose limit is 200 MiB.
- The photo's real type, read from the file's first bytes and not from the declared
  content type, must be the one the URL was minted for (`image/jpeg`, `image/png`
  or `image/heic`).
- The storage key is a pure function of the token, so sending the same token
  twice overwrites one object instead of adding another.
- A photo upload answers `{ "data": { "key": ... } }` with the key relative to the
  company (`inspections/{inspectionId}/photos/...`). The native client does not
  read it: it records the key from the `upload-url` response, which is the full
  form. The relative form is for this answer only; other routes keep taking and
  returning the key as their own contract states.

### Chunked video upload

A large clip is sent in parts through four routes under
`/api/public/uploads/video/chunked`, authorized by the same signed video token
(a token that does not name the member who minted it is refused here). Every part
request is checked against a ledger the server keeps (`video_uploads`,
`video_upload_parts`): the object store cannot list the parts of an unfinished
upload, and a background uploader does not see the response, so the server is the
only place that can say what has arrived. Size, part size, key and stored type
are fixed by the server and are never read from a request.

1. `POST ...?token=` with `{ "totalBytes": n }` opens the upload and answers
   `partBytes` (8 MiB), `partCount` and `received`. Asking again resumes: the same
   size returns the parts already received and keeps the recorded part size;
   another size is `409 VIDEO_UPLOAD_PARAMS_MISMATCH`. `totalBytes` over 200 MiB
   is `413 VIDEO_TOO_LARGE`. A member may have 5 uploads open at once (`429`).
2. `PUT .../parts/{n}?token=` with the raw part. Every part is exactly `partBytes`
   long except the last, which is the remainder, and the request must declare
   `Content-Length`; any other length is `413 VIDEO_PART_SIZE_MISMATCH` and the
   body is not read. Send part 1 first (`409 VIDEO_FIRST_PART_REQUIRED` otherwise):
   its first bytes must be an mp4, mov or webm video (`400 VIDEO_FORMAT_MISMATCH`
   and the upload ends), and the stored type and key extension follow from them,
   not from any header. Sending a part again replaces it; the other parts may be
   sent in any order and in parallel.
3. `POST .../complete?token=` joins the parts and answers `{ mediaId, r2Key }`.
   Missing parts are `409 VIDEO_PARTS_MISSING` with their numbers; if the stored
   parts no longer agree with the ledger it is `409 VIDEO_PARTS_MISMATCH` and every
   part must be sent again. Repeating a completed upload answers the same result,
   and a part sent after completion is `409 VIDEO_ALREADY_COMPLETED`, so a replayed
   token cannot change a finished video.
4. `DELETE ...?token=` cancels an unfinished upload (`204`, repeatable, and `204`
   too when there is nothing to cancel). A finished upload answers
   `409 VIDEO_ALREADY_COMPLETED`.

A token with no upload behind it answers `404 VIDEO_UPLOAD_NOT_FOUND` to a part or
a completion, whichever company the media id might belong to. Every error body
carries a stable `code`. Part and total sizes are enforced by the server; whether
the object store accepts a single-part upload and enforces its own 5 MiB minimum
part size is confirmed against the real service, not by the local test runtime.

What a client must do:

- Treat `400 VIDEO_FORMAT_MISMATCH` and `400 VIDEO_SIZE_MISMATCH` as **terminal**
  for that upload. A retry needs a new media id and token (call create-upload
  again), not the same one.
- Send part 1 first, wait for its answer, then send parts 2 onward with **at most
  two in flight**.
- Always send `Content-Length` on a part (`411` otherwise).
- Back off and retry on `409 VIDEO_UPLOAD_BUSY`: a completion is running (or died
  and is about to be settled; a `completing` row older than a minute is settled by
  looking at the stored object).
- Do not re-send a part while a `complete` call is in flight. If one is, storage
  and the ledger can disagree: the answer is `409 VIDEO_PARTS_MISMATCH`, the
  ledger's parts have been reset, and **every** part must be sent again.
- Expect the upload token to remain valid until it expires: the server does not
  check the password-change revocation list for an upload token (the same as the
  single-request route), so a password change does not cancel a transfer that is
  already under way.

An upload that is never finished is aborted by a scheduled sweep once its token
has expired, and its record is deleted a day after that.

### Reading inspection photos

A client that knows a photo's storage key downloads it with an ordinary
authenticated request:

```
GET /api/inspections/{id}/photo?key=<storage key>[&w=<width>]
Authorization: Bearer <native access token>
```

The route is in the contract. It answers the same `404` for a key that does not
start with `<your company id>/inspections/{id}/`, for an inspection the signed-in
member may not see (an inspector limited to assigned inspections gets `404` for
the others), and for an object that does not exist; it never confirms which of
these it was. There is no batch route and no signed read URL: a client asks for
each photo it needs.

- **Width.** `w` is clamped to 16 through 2000 pixels. A value that is not a
  number counts as 16, so omit `w` to get the original.
- **Thumbnails are optional.** Only a deployment with the Cloudflare Images
  binding resizes, and the result is always `image/webp`. Without the binding,
  without remaining allowance on your Cloudflare plan, or when the conversion
  fails, the response is the **original bytes** with their stored type, up to the
  10 MiB upload limit, and it can be a HEIC file. Image transformations may be
  limited by your Cloudflare plan.
- **Read `Content-Type`, not your request.** It says whether you received a webp
  or an original.
- **Pin one width and cap the bytes.** Each distinct width is a separate
  transformation, so use a single thumbnail width for the whole app. Check
  `Content-Length` (or count streamed bytes) and stop at a limit you choose, so
  that an original served in place of a thumbnail cannot exhaust memory. Do not
  hand an `image/heic` response to an `<img>` element on a WebView that cannot
  decode it.
- **Caching.** The response carries `Cache-Control: private, max-age=300`; an
  original also has an `etag`, a resized one does not. Key a local cache on the
  full storage key and the width.
- **Browser elements cannot send the header.** Fetch the bytes with the
  `Authorization` header and show them from a local object URL.

---

## 9. Offline package, format v1

When a device cannot sync, it can write a **package** that another signed-in
member imports with `POST /api/client/import` (body `application/zip`, with
`Content-Length`). Everything in a package is a claim by whoever produced it:
the company and the importing identity come from the importer's verified
session, never from the package.

### Contents

A package is a zip with only these entries; any other name refuses the package.

| Entry | Content |
|---|---|
| `manifest.json` | `format` (`openinspection-offline-package`), `version` (`1`), `tenantId`, `deviceId`, `exportedBy`, `exportedAt`, and the list of `inspections` (`id`, `reportId`). Unknown keys are ignored, so a later writer can add fields within version 1. |
| `yjs/<inspectionId>.bin` | The collaborative results document of one inspection, as a Yjs update. |
| `outbox.json` | The writes the device queued. Each entry has an `idempotencyKey`, an `op` (`inspection.create`, `inspection.update` or `inspection.complete`) and a `payload` whose `id` names the inspection. The envelope is strict: an unknown key or an unknown `op` refuses the package. |
| `index.json` in the `media` folder | One row per photo: `pendingId`, `inspectionId`, `contentType`. |
| `media/<pendingId>.<jpg\|png\|heic>` | The photo bytes. |

Identifiers match `^[A-Za-z0-9_-]{1,64}$`, so an id can never smuggle a path
separator into a zip entry name or a storage key.

### Import semantics

A package that names an inspection the server already has, without carrying an
`inspection.create` for it, must state in the manifest
(`inspections[].reportId`) the id of the report its document belongs to — the
primary report, or an ancillary report of the same inspection. The results and
photos import into that report's document, never a sibling's. A claimed id that
names no report of that inspection refuses the whole package.
`GET /api/inspections/{id}` returns the primary id as `primaryReportId` (a
string, or `null` when the inspection has no primary report yet). Write the
exported report's id into the manifest when exporting. One package carries one
report document per inspection; export each report as its own package entry in
separate packages.

An import has two phases and the line between them is the point.

1. **Validate, writing nothing.** The archive is judged from its directory (entry
   names, counts, declared sizes), the manifest, media index and outbox are
   parsed, the manifest's company must be the importer's, and every inspection
   named must be one the **importer** is allowed to edit or one the package's own
   outbox creates. Any failure changes nothing, for every inspection in the
   package.
2. **Apply**, in this order: queued creates, photos, Yjs updates (resolving
   pending photo references), then the remaining queued writes.

Further rules:

- **The importer is the caller.** Queued writes are replayed as ordinary
  requests with the caller's credentials, so each is checked by the route it
  targets against the caller's role. `exportedBy` is recorded in the audit trail
  and never consulted for authorization; a package from a member who has since
  been removed imports fine when another member with access imports it.
- **Partial failure is reported, not hidden.** A queued write the server refuses
  is listed in `outbox.failed` (`idempotencyKey`, `op`, `inspectionId` and the
  HTTP `status` it was refused with). The results and photos in the package are
  still imported; the listed entries need attention on the device.
- **A refused update blocks the completion after it.** If a queued update to an
  inspection is refused, a later `inspection.complete` for the same inspection is
  not attempted: it is listed in `outbox.failed` with `status` `424` and
  `reason` `blocked_by_failed_update`, because completing the inspection would
  mark finished a record that lacks the device's change. Other inspections are
  unaffected, and the entry stays retryable once the update is fixed. The set of
  `reason` values may grow in a later version, so a client must tolerate a value
  it does not know: treat it as "not attempted, keep the entry", and do not
  validate `reason` against a closed enumeration.
- **A busy key stops the request.** A queued write whose idempotency key is held
  by a request that is still running (`409` `IDEMPOTENCY_IN_FLIGHT`, for example
  the same package sent twice at once) is not reported as failed: the whole import
  answers `409` and the client retries it, exactly as for a `5xx`. That `409` is
  told apart from the other ones by `error.details.reason`, which is
  `idempotency_in_flight`; `details` also names the `idempotencyKey`, `op` and
  `inspectionId` of the busy write.
- **Imports are idempotent.** Sending the same package again is safe. A create is
  held by its client-chosen id; the 24-hour `Idempotency-Key` ledger replays a
  repeat inside its window; and the table `offline_import_applied` records every
  queued write that was applied, per company, key and inspection, so a repeat
  after the ledger expired cannot put an old value over a newer edit. Rows are
  written only after the target route answered `2xx`, so a refused entry stays
  retryable. A row can only be matched by a package that is still importable,
  so it is deleted once it is older than the package age limit plus a margin
  (see the limits table); an import sweeps a bounded batch of such rows for its
  own company at the end, and a failed sweep never affects the import.
- **Packages expire.** A package whose manifest `exportedAt` is more than 400
  days old is refused with `422` `PACKAGE_EXPIRED` and nothing is written. The
  limit is longer than the longest a device can stay offline (`offline_max_days`
  is at most 365), so an honest package is never turned away. `exportedAt` is the
  device's own claim: the limit protects against replaying a stale package by
  accident, not against a member who edits the manifest.
- **Packages cannot be dated ahead.** A package whose `exportedAt` is more than
  one day ahead of the server clock is refused with `422`
  `PACKAGE_FROM_THE_FUTURE` (`details.maxFutureSkewDays`) and nothing is written.
  A device clock set far ahead would otherwise produce a package that never
  expires. The day covers ordinary clock skew and time zones; the fix is to
  correct the device clock and export again.
- **Every entry must hold the bytes it declares.** The zip directory states each
  entry's size; an entry that unpacks to more or fewer bytes than that refuses
  the whole package with `400` before anything is written. (The zip checksum is
  not verified: computing it over up to 48 MiB costs more CPU than the Free plan
  allows. JSON and Yjs entries must parse, and photos pass the same type and size
  checks as every other photo upload.)
- **The work of reading a package follows its declared size.** Deflate can pack
  zeros about a thousandfold, so a small body can describe a very large entry.
  The directory is refused before anything is unpacked when an entry carries more
  compressed data than its declared size could need, when a stored entry's length
  differs from its declared size, or when two entries share compressed bytes. An
  entry that passes is unpacked incrementally and abandoned as soon as it
  produces more than it declared, so the CPU an entry can cost is a small
  multiple of its declared size, which the unpacked-size limit bounds, and not of
  what its stream could expand to.
- **A deleted inspection stays deleted.** If a recorded create names an
  inspection that has since been deleted, the package is refused with `409`
  `PACKAGE_INSPECTION_DELETED` and nothing is written. An inspection deleted after being
  created over the API (no import record) is held back the same way by its tombstone.
- The response reports `inspections`, `photos`, `outbox` (`applied`, `skipped`,
  `failed`) and `yjs` (`changed`, `unchanged`).

---

## 10. Import limits

One import is **one worker invocation**, and an invocation has a CPU-time limit
and a limit on subrequests (every call to a binding counts: each D1 query, KV or
R2 operation, Durable Object fetch). A package can reach those before it runs
out of memory, so the server bounds the size of what it accepts at once.

| Variable | Default | Allowed range |
|---|---|---|
| `NATIVE_IMPORT_MAX_INSPECTIONS` | 8 | 1 to 200 |
| `NATIVE_IMPORT_MAX_OUTBOX` (queued writes) | 20 | 1 to 500 |
| `NATIVE_IMPORT_MAX_PHOTOS` | 50 | 1 to 1500 |
| `NATIVE_IMPORT_MAX_ENTRIES` (zip entries) | 200 | 4 to 2000 |
| `NATIVE_IMPORT_MAX_COMPRESSED_BYTES` (request body) | 16777216 (16 MiB) | 65536 (64 KiB) to 25165824 (24 MiB) |
| `NATIVE_IMPORT_MAX_UNCOMPRESSED_BYTES` (sum of decompressed entries) | 50331648 (48 MiB) | 65536 (64 KiB) to 75497472 (72 MiB) |

Reading a variable never throws. A missing, blank or non-numeric value falls
back to the default, and a number outside the range is clamped into it, so a
misconfiguration can never switch a limit off.

The reconcile call (`POST /api/client/inspections/visible`, which a device uses
to learn which of its local inspections the server no longer shows it) has one
limit of the same kind:

| Variable | Default | Allowed range |
|---|---|---|
| `NATIVE_VISIBLE_MAX_IDS` (ids per request) | 300 | 1 to 2000 |

A request over the limit, an empty one, or one with an id outside `A-Z a-z 0-9 _ -`
(1 to 64 characters) is refused with 422 and `details.limits.ids`. The server
looks the ids up in chunks of 80. A statement binds those ids, the company id and, for a caller limited to their assigned inspections, four more parameters, so the worst case is 85 and no statement binds more than 90.

Each chunk is one D1 round trip, and every round trip counts against the
invocation's subrequest budget. At the default of 300 ids that is 4 lookups. At the
ceiling of 2000 it is 25 lookups for the ids alone, on top of whatever the request's
own middleware has already spent. Keep the default unless a device really holds more
inspections than that, and check the platform's current subrequest limit for your plan
before raising it.

Three constants are fixed rather than configurable, because together they define
how long the server remembers what it has applied:

| Constant | Value | Meaning |
|---|---|---|
| Package age (`PACKAGE_MAX_AGE_DAYS`) | 400 days | Oldest `exportedAt` an import accepts |
| Applied-record retention (`APPLIED_RECORD_RETENTION_DAYS`) | 420 days | Age at which an `offline_import_applied` row may be swept |
| Sweep batch (`APPLIED_RECORD_SWEEP_BATCH`) | 100 rows | Most rows one import deletes |

The defaults are sized from a measured estimate of the subrequests a package
costs:

```
estimated subrequests = 70 + inspections * 22 + queued writes * 20 + photos * 3
```

The largest default package (8 inspections, 20 queued writes, 50 photos) comes to
796. Queued writes dominate because each is replayed as an ordinary request and
pays the whole middleware chain.

The defaults are sized from the subrequest count alone. **Their CPU time has not
been measured on the platform**: the test runtime does not enforce a CPU limit, and
an import of any size spends more than the 10 ms the Workers Free plan allows per
invocation, so on that plan it relies on the platform's tolerance for short
overruns, which is not a guarantee. Use the default small batches, send a large
batch as several smaller packages, and before raising a limit check the
platform's current CPU-time and subrequest limits for your plan against the
estimate above.

### When a package is over a limit

Nothing is written. The answer is `422` `PACKAGE_TOO_LARGE` for a count (too
many inspections, queued writes, photos or entries) and `413` `PACKAGE_TOO_LARGE`
for a size (request body or unpacked size). `details` names the limit that was
hit, its maximum and the package's actual value, and `details.limits` carries the
numbers a client needs to split the package: `inspections`, `outbox`, `photos`
and `compressedBytes`.

A split package imports exactly like a whole one, because every step is
idempotent. When splitting, keep each inspection's results, photos and queued
writes in the same part, and send the part that carries an inspection's create
first.

### Splitting a package that one inspection keeps refusing

A refusal about one inspection refuses the whole package, so a single bad entry
can hold up every other inspection in it. The error names the inspection:
`details.inspectionId` on a `403` (the importer cannot edit it) and a `404` (it
does not exist and the package does not create it), on a `400` for an inspection
exported from a different report, on `409` `PACKAGE_INSPECTION_DELETED` and `409`
`REPORT_PUBLISHED` (both of which also list `details.inspectionIds`), and on a failure while its results or photos
were being applied. A client that gets one of these should write the inspection
named into a package of its own, send the rest as a package without it, and keep
the named one on the device for the person to resolve.

`409` `PACKAGE_INSPECTION_DELETED` carries both `details.inspectionId` (the first
deleted inspection) and `details.inspectionIds` (every one of them). A client that
reads only `inspectionId` still makes progress, one inspection per request; a client
that reads `inspectionIds` removes them all at once.

A failure while the results or photos of one inspection were being applied happens
after validation and may have written part of the package. Its `details` carry
`inspectionId` and also `reason`, for example `empty` or `malformed` (the
inspection's results entry is not a usable Yjs update), `unmet_dependencies` (the
update depends on state the server does not have) or `persist_failed` (the results
object could not store what it was given). The status is `400` or `422` when the
package itself is at fault and `503` when the server could not complete the work.
`reason` is for display. It must not decide how to split:
the inspection named is the one to take out, whatever the reason, and a client has
to tolerate a `reason` it does not know. Sending the same part again is safe,
because every step is idempotent.

**Refusals of the whole package name no inspection.** A different company
(`403`), an importer whose report editing is switched off (`403`), a package that is
too old or dated ahead of the server clock (`422` `PACKAGE_EXPIRED` and
`PACKAGE_FROM_THE_FUTURE`), a package over a count or size limit (`422` or `413`
`PACKAGE_TOO_LARGE`) and a malformed package (`400`: not a zip archive, an invalid
manifest, outbox or media index, an entry that names an inspection outside the
manifest, a declared inspection with no Yjs state, an entry whose size differs from
the one declared) carry no `details.inspectionId`. Splitting does not help with
these, so a client must not try. The over-limit refusal is the exception that has
its own remedy: cut the package to the sizes in `details.limits`
(see "When a package is over a limit"). A `403` or `400` that does carry an
`inspectionId` is the first kind, not this one.

### Reference implementation

`packages/offline-package` (imported as `@core/offline-package`; it is also published
to npm as `@inspectorhub/offline-package`, which is how a native client installs it) is the client side
of everything in sections 9 and 10: it reads and writes the archive, plans the parts
of a package that is over a limit, classifies each answer, and sends, splits and
resends until every inspection is either imported or held back with a reason. The
server's own validators live in the same package, so the two cannot disagree about
what a valid package is. `runImport` is the reference implementation of the
behaviour described above; a client in another language should reproduce its
classification of answers, which is the table below. The classification is
`classifyResponse` in `packages/offline-package/src/classify.ts`, checked in this
order.

| Answer | Class | What the client does |
|---|---|---|
| `200` with the counts of the report (`inspections`, `photos`, `outbox`, `yjs`) | confirmed | Mark the part imported. A `200` whose counts are missing, malformed, or count another number of inspections than the part held is not a confirmation, and is treated as a retry |
| Any other answer under 400, or no answer | retry | Send the same part again after a pause |
| `413`, or `422` `PACKAGE_TOO_LARGE` | too large | Cut the package to `details.limits`, or in half when the answer gave none. An inspection that is over the limit on its own is held back |
| `PACKAGE_EXPIRED`, `PACKAGE_FROM_THE_FUTURE` | whole package | Stop. Hold every inspection back, keeping `details` (`maxAgeDays`, `maxFutureSkewDays`) for display |
| `409` `PACKAGE_INSPECTION_DELETED` | splittable | Take out `inspectionIds` (or `inspectionId`), send the rest. With no id in the answer it is a whole-package refusal |
| `409` with `details.reason` `idempotency_in_flight` | retry | Another request holds the key of a queued write. Wait longer than for other failures, within a time limit, then send again |
| `408`, `429`, any `5xx` (the application-phase `503` included) | retry | Send the same part again. If the part keeps failing on one inspection that the failure named with a `reason`, take that one out and send the rest |
| `400` naming a queued write (`details.idempotencyKey`) whose `details.status` is `408`, `429` or `5xx` | retry | The server turned a transient failure of the write into a `400`. Send again |
| Any other answer whose `details` carry `inspectionId` or `inspectionIds` (`403`, `404`, `400`, application-phase `400` and `422`) | splittable | Take out the inspections named, send the rest, keep the named ones on the device |
| Anything else (`401`, `411`, `403` or `400` without an id, `4xx` unknown to the client) | whole package | Stop. Hold every inspection back |

A queued write that the server refuses inside an otherwise accepted package is not
an answer of any of these classes: it arrives in a `200` as `outbox.failed`, and
the client keeps it for the person to resolve (see "Import semantics").

When the whole backend is failing, a client that cuts around the inspection each
`5xx` names can end up holding every inspection back as a refused apply rather than
as "not confirmed". Nothing is lost either way: a held-back inspection can be
written into a package of its own and imported again later.

---

## 11. Owner rules

Only an **owner** can change or remove an owner. A non-owner is refused when they
try to remove an owner, demote an owner, invite someone as an owner, or promote a
member to owner. The check runs before the target is looked at further, so a
refused caller learns nothing about the target. The last owner of a company can
neither be removed nor demoted, and nobody can remove themselves or change their
own role.

---

## 12. The contract registry and the add-only rule

An installed app binary cannot be recalled, so every endpoint a native client
calls is a promise. Two files keep the promise visible:

- `scripts/lib/native-contract-registry.ts` lists the endpoints. Operations
  declared with `createRoute()` are in `NATIVE_CONTRACT`; endpoints OpenAPI
  cannot describe (WebSocket upgrades, binary bodies, the OAuth endpoints a
  library serves) are in `NATIVE_NON_OPENAPI_CONTRACT`, and their shape is pinned
  by `tests/unit/native/contract-non-openapi.spec.ts`.
- `contracts/native-contract.openapi.json` is the OpenAPI slice for the first
  list, generated from the live routes.

**The rule is add-only.** Adding an endpoint, an optional request field or a
response property is fine. Removing or renaming anything, making an optional
request field required, or removing a response property breaks installed apps.

Workflow when you change a registered endpoint:

```bash
npm run native:contract      # regenerate contracts/native-contract.openapi.json
npm run gate -- native-contract # registry and committed document must agree
```

- `tests/unit/native/contract-drift.spec.ts` fails when the committed file is
  stale, so a route change cannot land without regenerating it.
- `gate -- native-contract` fails when a registry entry has no operation in the
  file, when an operation has no registry entry, when none are found, or when the
  registry is empty. It prints both numbers on every run.
- In CI, **oasdiff** compares the file against the base branch's copy and fails
  the pull request on any breaking change. The step reads the base copy with
  `git show origin/<base>:contracts/native-contract.openapi.json` under `set -eu`,
  so a base branch that cannot be resolved, or that has no contract file, fails
  the step; it never skips.
- A second CI step keeps the list of undeclared response keys (below) from
  growing. It is the one step that skips, and only when the base branch has no
  such list yet (the pull request that introduces it); it says so and prints both
  counts.

### Response conformance

The contract states what the routes return. `tests/unit/native/response-conformance.spec.ts`
checks that it does: every covered operation is requested through the real
application, and the JSON body is walked against the response schema of the status
it answers in the committed contract.

- A documented required key that is missing, a value of the wrong type, or a string
  outside the listed `enum` or `const` values always fails. Formats (date-time,
  email, uri) are not checked.
- A key the body returns that the schema does not declare must be recorded in
  `tests/unit/helpers/undeclared-response-keys.allowlist.json` with a specific
  reason. That list is now empty and may only shrink; CI compares its key count with
  the base branch. A new undeclared key is documented in the schema or removed from
  the response, not added to the list.
- Every array of objects the schema declares must be reached with at least one
  element, or the path is listed in `EMPTY_OK`
  (`tests/unit/helpers/response-conformance-skips.ts`). An operation the suite does
  not request is listed in `NOT_COVERED` in the same file, with the reason.
- The walker is `tests/unit/helpers/response-shape.ts` (pure, with its own
  controls in the spec); the operations, the seed and the checker are in
  `tests/unit/helpers/response-conformance.ts`.

If the list ever holds an entry, shrink it by documenting the field in the schema instead
(`.describe(...)` on the response schema), run `npm run native:contract`, and
delete the key from its allow-list entry (the entry itself when it has no key left).
The spec fails on an entry that no longer matches anything.

### Editor operations in the contract

The field editor's write routes are registered too, together with the reads the
editor depends on. Unless a row says otherwise they need the owner, manager,
inspector or staff role (staff is evaluated at the inspector tier; the
capability checks below are what separate it from an inspector). Three separate mechanisms decide who may write, so none of them is
"all of them":

- The `editReports` capability is enforced for **mutating** methods on the report
  authoring paths (results, template snapshot, units, unit mode, media, upload,
  cover, items, collaboration writes, compliance, statutory details and
  instances, inspector signature, property facts, PCA narrative). A member without
  it gets 403 on those writes. **Reads are never guarded**, so the same token can
  still read.
- Publishing uses the `publish` capability plus the on-the-job check (you must be on
  the inspection or hold the `scheduleOthers` permission), not `editReports`.
  `publish-readiness` is a read.
- The template routes under `/api/inspections/templates` are outside the
  `editReports` guard: list and read need only the role, create needs
  `templateCreate`, update needs `templateEdit`.

| Group | Operations | Notes |
|---|---|---|
| Units | create, bulk create, duplicate, rename, delete, unit-mode switch | Rename and delete answer 404 for an unknown unit or one that belongs to another inspection, and change nothing. Create and bulk create answer 400 for a parent that is not a unit of this inspection. Duplicate answers 400 (not 404) for an unknown or foreign unit. Unit-mode switch wraps every failure, a missing inspection included, as 400. Switching to `tagged` is lossy. |
| Inspection record | property facts (patch, autofill), PCA narrative, inspector signature, template snapshot, statutory details, statutory form instances, publish, publish readiness | Autofill is open to owner, manager and inspector (an inspector only for inspections they may see). The narrative patch answers 400, naming the key, for a key that is not a narrative block. A statutory template's snapshot is read-only (403). A repeat publish with an `Idempotency-Key` replays the first answer. Without one, a publish with nothing changed since the latest version (same results and report status, same `summary`, no `translateTo`) answers 200 in the normal shape without publishing again: no new version, automation, audit entry, translation, PDF or ISN sync, and `isnSync` is null. Any change to the results, the status or the summary, or a translation request, publishes and creates a new version. The publish body takes an optional `notifyClient` (default `false`) that applies to a republish of a report reopened with `edit-again`: `true` fires the workspace's report-updated automation rules, `false` fires none and leaves the report's notified-at stamp untouched. The choice covers every report-updated rule (the client's, the buyer's agent's, custom and in-app ones), not only the client's, and an API or MCP caller that omits it on an amendment sends no report-updated notices; the response does not say whether notices were suppressed. A report reopened with `edit-again` counts as an amendment even if it never had a version row. A native client that adds "Edit and republish" must set `reopenedForEditing` on its editor data from `editingAgain` (the field is optional and only the web host sets it today), forward `notifyClient` in the publish body, and read `unchangedSinceVersion` from the answer so its receipt can say nothing was published. A first publish, and a republish after a retract, ignore it and are decided by the rules as before. |
| Compliance | sign-off (add, remove), document review (seed, patch), questionnaire (put, status) | Sign-off and questionnaire routes need `report_tier=full_pca` (409 otherwise). The person on a sign-off is the signed-in user: send only `role`, `license` and `dualRole`, and the server fills `personId` and the name from the session and the user record. A role other than owner or manager that sends a different `personId` gets 400 (a name it sends is ignored). An owner or manager may record another person by sending both `personId` and `name`, stored as given; sending only one answers 400. The role is the one in the verified token, never a request field. Signing a role again replaces the earlier sign-off. Seed and document-review patch answer 404 for an inspection that is not in the company. |
| Collaboration | restructure, followup, restore, snapshots (capture, list, read) | Owners and managers may use these; an inspector only when on the inspection's roster as lead or helper, otherwise 403. The request bodies of `followup` (`{itemId, status, notes?}`) and `restore` (`{seq}`) are deliberately not declared in the OpenAPI schema (the route authorizes before it validates); they are stated in the operation description and pinned by `tests/unit/native/contract-editor-writes.spec.ts`. Without the collaboration Durable Object these answer 501. |
| Templates | list, read, create, update | `GET /api/inspections/templates/{id}` returns the row under `data.template`. |
| Multipart uploads | photo upload, media pool upload, cover, item photo annotation, item photo crop | `multipart/form-data`; the file part is `file` (uploads) or `image` (cover, annotation, crop). Every photo upload refuses an image over 10 MiB with 413. The two photo uploads and the signed upload URL accept JPEG, PNG and HEIC files, decided from the file's first bytes: the declared content type is never trusted (it may be empty, `application/octet-stream` or wrong), the stored content type and key extension are the detected ones, and a file that is not one of the three (AVIF, WebP, SVG, HTML, an empty body) is refused with 400 and nothing is stored. A video upload is checked the same way: an ISO media file whose major or compatible brand is an MP4-family or 3GPP one is stored as `video/mp4` (`.mp4`), a QuickTime major brand as `video/quicktime` (`.mov`), and WebM as `video/webm`; a still-image HEIF or AVIF file is never accepted as a video. |
| Binary, not in OpenAPI | video poster upload | Pinned in `NATIVE_NON_OPENAPI_CONTRACT`; multipart field `file`, authorized by the upload token query parameter from the create-upload call, and answered 404 until the clip was uploaded under that token. Only `image/jpeg`, `image/png` and `image/webp` are accepted (400 otherwise), up to the photo size cap (413 over it), and the object is stored with that type. `finalize` accepts a `posterKey` only when it is the key the server derives for that clip (400 otherwise), and the clip key must belong to the inspection in the path. |

Routes the app also calls that are **not** registered: `/api/tags`,
`/api/recommendations`, `/api/contractor-types`, `/api/admin/defect-categories`,
`/api/admin/comments`, `/api/tenant/inspection-prefs` and the `/api/ai/*` routes
other than the two that are registered. Their shape is not frozen by the add-only
rule.

Things that apply to the whole group:

- `Idempotency-Key` is honoured on every `POST`, `PUT`, `PATCH` and `DELETE`. A JSON
  body is fingerprinted by content; a multipart body is not, so the key plus method
  and path decide the replay.
- When an operator raises a minimum app version, these writes are not on the
  never-blocked list: a client below the minimum gets 426, including writes it
  queued earlier. This is by design: editor writes are online commands, and an app
  below the minimum version cannot send them. Only the calls that hand over work
  captured on the device (see the never-blocked list above) stay open to it.
- A response shape is promised only for operations that declare a response schema.
  Several of the reads declare none, so registration does not freeze their body.

---

## 13. Related pages

- [`../integrations/mcp.md`](../integrations/mcp.md): the MCP server, which shares
  the OAuth provider.
- [`conventions/mcp-oauth-notes.md`](conventions/mcp-oauth-notes.md): OAuth provider
  internals and pinned package symbols.
- [`../operate/deploy.md`](../operate/deploy.md): what a deploy provisions.
- [`testing.md`](testing.md) and [`gates.md`](gates.md): where the specs and gates
  mentioned above live.

---

## 14. Upgrading a deployment that already runs the engine

The native surface adds forward-only migrations:

| Migration | Adds |
|---|---|
| `0001_offline_max_days.sql` | `tenant_configs.offline_max_days` (integer, default 30) |
| `0002_offline_import_applied.sql` | The `offline_import_applied` table and its `(tenant_id, applied_at)` index, and the `native_client_seen` table |
| `0006_inspection_tombstones.sql` | The `inspection_tombstones` table, read by every create that names its own id and written by every inspection delete |
| `0007_video_upload_ledger.sql` | The `video_uploads` ledger and `video_upload_parts` tables for chunked video uploads, written by every chunked upload and cleaned by the inspection delete and the sweep |

**Apply migrations before deploying the new code.** The new code reads
`offline_max_days` on the session route, writes `native_client_seen` there too (a
failed write is logged and ignored), and writes `offline_import_applied` on
import; running it against a database that has not been migrated fails those
routes. The same holds for the tombstone table (every inspection delete and every create that names its
own id) and the chunked video upload tables (every chunked upload). With the flag off, nothing else changes. See
[`../operate/upgrade.md`](../operate/upgrade.md) for the upgrade procedure.
