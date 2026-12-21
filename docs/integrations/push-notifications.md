# Push notifications — reaching a closed app

Delivers a staff member's in-app notifications — a client message, an office
alert (new booking, report published, payment received, …) — to their phone
when the app is closed. Android goes through Firebase Cloud Messaging (FCM),
iOS through the Apple Push Notification service (APNs) directly.

Push is a second delivery of the same notice the in-app inbox already holds:
the audience and the wording are decided when the notice is written, and push
inherits them. A notice the recipient muted in-app is never written, so it is
never pushed. A notice already read is not pushed. Client- and
agent-addressed notices never push — the app is a staff surface and they have
no registered devices.

Each staff member controls the buzz separately from the inbox: Settings →
Profile → Notifications has a **Push** column (and a Push switch on the
always-sent office alerts). Switching push off for a notification keeps the
inbox notice and stops the phone buzzing — including for required office
alerts, whose inbox notice is never optional. Push defaults to on.

## Why the credentials are deployment-level

Every other integration here can take a workspace's own key. Push cannot: a
device token is issued to one installed app identity — one Firebase project
on Android, one bundle id on iOS — and only credentials for that identity can
deliver to it. A workspace cannot bring its own Firebase project for the app
its inspectors installed, so there is no per-workspace setting. Whoever
publishes the app holds the credentials and sets them on the deployment;
a self-hosted deployment that builds its own app supplies its own.

The practical consequence: a self-hosted deployment using the published app
cannot send push until the app publisher's deployment does, because the
tokens its inspectors' phones hold belong to the publisher's Firebase
project and bundle id. Everything else — registration, the inbox, local
confirmations in the app — works regardless.

## What you need

All of these are Worker environment secrets. Each platform is independent:
configure one, both, or neither.

### Android (FCM)

| Key | Where |
|---|---|
| `PUSH_FCM_SERVICE_ACCOUNT` | The whole Firebase service-account JSON document, as one secret value |

1. In the [Firebase console](https://console.firebase.google.com), create
   (or open) the project the Android app belongs to. The app build must
   carry that project's `google-services.json` — without it the app cannot
   obtain a token at all.
2. Project settings → Service accounts → **Generate new private key**. That
   downloads the JSON document.
3. Set it as the `PUSH_FCM_SERVICE_ACCOUNT` secret, whole. The project id
   is read from the document; there is no separate setting for it:

   ```sh
   wrangler secret put PUSH_FCM_SERVICE_ACCOUNT < service-account.json
   ```

### iOS (APNs)

| Key | Where |
|---|---|
| `PUSH_APNS_KEY` | The `.p8` auth key file's contents, PEM form |
| `PUSH_APNS_KEY_ID` | The key id shown beside the key |
| `PUSH_APNS_TEAM_ID` | Your Apple developer team id |
| `PUSH_APNS_TOPIC` | Optional. The app's bundle id; defaults to the published app's (`io.inspectorhub.app`) |
| `PUSH_APNS_ENVIRONMENT` | Optional. `production` (default, includes TestFlight) or `sandbox` for development builds |

1. In the Apple developer account, enable the **Push Notifications**
   capability on the app's identifier, and make sure the app build carries
   the `aps-environment` entitlement.
2. Certificates, Identifiers & Profiles → Keys → create a key with
   **Apple Push Notifications service (APNs)** enabled. Download the `.p8`
   file — it can be downloaded once — and note the key id.
3. Set the three secrets above. The key is not tied to one app, so the same
   key serves every app the team publishes; the topic says which one a
   given send is for:

   ```sh
   wrangler secret put PUSH_APNS_KEY < AuthKey_YOURKEYID.p8
   wrangler secret put PUSH_APNS_KEY_ID
   wrangler secret put PUSH_APNS_TEAM_ID
   # Optional, only when they differ from the defaults:
   wrangler secret put PUSH_APNS_TOPIC
   wrangler secret put PUSH_APNS_ENVIRONMENT
   ```

   A `PUSH_APNS_KEY` that is not a PEM private key resolves iOS push to off
   with a log line naming the field, rather than failing every send.

## How it is used

- The app registers its device after sign-in
  (`POST /api/notifications/devices`) and unregisters on sign-out. A token
  re-registered under another user or workspace moves to the new sign-in.
- A client message pushes immediately when it lands. Everything else is
  carried by the five-minute cron sweep, so an office alert reaches a
  closed app within one tick.
- A notice still in an automation rule's delay is not pushed early, and a
  notice that became due more than two hours ago is not pushed at all —
  the inbox still holds it. That window is what makes switching push on
  safe on a live deployment: the backlog ages out instead of blasting
  every phone at once.
- When a provider reports a token dead (app uninstalled — APNs
  `410 Unregistered`, FCM `UNREGISTERED`), the device row is deleted.
  Environment or identity mismatches (`BadDeviceToken`,
  `DeviceTokenNotForTopic`, FCM `SENDER_ID_MISMATCH`) do **not** delete the
  device: it may be alive under the right configuration. Devices not
  re-registered for 180 days are dropped by the sweep, which runs that
  cleanup even on a deployment with no push credentials.
- Signing out, being removed from the team, deleting the account, or any
  other session invalidation deletes the person's device registrations;
  signing back in re-registers. Delivery also re-checks that the
  recipient is still a member before sending.
- Sends carry the remainder of the two-hour window as the provider TTL
  (FCM `android.ttl`, APNs `apns-expiration`), the notification id as the
  dedupe tag/collapse id, and the recipient's unread inbox count as the
  badge.
- The push carries the notice's own title and body, in the recipient's
  language, plus ids the app uses to open the right inspection. The title
  and body therefore transit Apple and Google, exactly as the same
  notice's email transits the mail provider.

## When it is not configured

Nothing breaks and nothing errors. Devices may still register — the
registration answer's `pushConfigured` says whether this deployment can
actually deliver to that platform — notifications still land in the in-app
inbox, and the sweep still drops devices not seen for 180 days. A
half-configured or malformed platform (an APNs key with no key id, a
service account with no project id, a private key that is not PEM, a
credential value that is not a string) resolves to off for that platform
only, with one log line naming the missing or malformed field; the other
platform, requests, and the cron sweep carry on as normal.

## When it breaks

A refused send is logged with the provider's status and reason code —
`push: FCM refused a send` / `push: APNs refused a send` — never the token
or the payload. Transient failures leave the notice unsettled and the sweep
retries inside the two-hour window, so fixing a wrong credential lets the
queued pushes go out. `BadDeviceToken` on every iOS send usually means the
environment is wrong: development-build tokens belong to `sandbox`,
TestFlight and App Store tokens to `production`; the device registrations
are kept, so correcting `PUSH_APNS_ENVIRONMENT` is enough.
`SENDER_ID_MISMATCH` from FCM means the service account's project is not the
project the app build was made with; those registrations are kept too.

## Where the code lives

- `server/services/push/` — configuration, payload shape, the two provider
  senders, delivery and the device registry
- `server/api/notifications.ts` — the device registration routes
- `server/cron/jobs/push.ts` — the sweep

## Related

- [Integrations index](README.md)
- [Integration adapters](../develop/integration-adapters.md)
