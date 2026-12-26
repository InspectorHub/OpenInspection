<p align="center">
  <img src="public/logo.svg" alt="OpenInspection" width="140" />
</p>

<h1 align="center">OpenInspection</h1>

<p align="center"><strong>Open source home inspection software.</strong> AGPL-3.0, self-hostable on a single Cloudflare Worker, with a JSON data export.</p>

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/InspectorHub/OpenInspection)
[![GitHub Discussions](https://img.shields.io/github/discussions/InspectorHub/OpenInspection)](https://github.com/InspectorHub/OpenInspection/discussions)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL%203.0-blue.svg)](LICENSE)

> 🧪 **Try it in 60 seconds — no install, no credit card.**
> [**Start free on inspectorhub.io →**](https://inspectorhub.io/register)
>
> Activation-link signup; the hosted service has a free plan that needs no card. Your workspace ships pre-loaded with starter templates + canned comments so you can click through a real inspection immediately. The app is the same open-source codebase you can run yourself. The engine can export inspections, results, templates and agreement records as JSON, plus contacts, members and inspections as CSV. That JSON/CSV download does not include photos, report PDFs, settings or invoices and cannot itself be re-imported; moving a workspace between deployments uses the desktop app's full data package instead (see [Moving a company to your own deployment](docs/operate/move-to-self-host.md)).

---

## What it is

OpenInspection is [open source home inspection software](https://inspectorhub.io/open-source) — an inspection stack with an inspector dashboard, public booking widget, a field-ready inspection editor, professional HTML reports with e-signatures, AI assistance, and PWA offline support, all running on Cloudflare's edge and self-hosted on a single Worker.

### Architecture

- **Single Cloudflare Worker** (`workers/app.ts`) — a Hono entry that mounts the full API in-process and delegates page routes to React Router v8 SSR (the cloudflare/react-router-hono-fullstack-template shape)
- **API** (`server/`) — Hono + Drizzle + D1, handles all business logic
- **Web** (`app/`) — React Router v8 + React 19 + Tailwind v4, SSR on CF Workers
- **Shared UI** (`packages/shared-ui/`, internal source package bundled into `@inspectorhub/field-ui` and `@inspectorhub/hub-ui`) — Design System 0523 token-based components
- **Hub UI** (`packages/hub-ui/`, published as `@inspectorhub/hub-ui`) — the inspection-hub surfaces (new-inspection wizard, contacts, calendar views, inspection detail cards, send report/SMS, message thread with attachments, on-site agreement signing, invoice payments) shared with other hosts; data via props, mutations via callback ports, words via an injected message dictionary
- One deployable; React Router loaders/actions call the API directly through an in-process `API_WORKER` self-binding (no network hop, no second worker)

### Inspector workflow
- 3-pane editor; a new workspace starts with 250+ canned comments, 80 repair items, 4 rating systems and 7 inspection templates (residential, pre-listing, new construction ×2, sewer scope, radon, mold)
- Keyboard-driven: `1`-`5` ratings, `/` canned-comment library, `;` snippets, `?` cheatsheet, `⌘K` palette in the workspace
- Simultaneous editing — inspection results are a Yjs CRDT in a Durable Object
- Installable PWA; field data is offline-capable (the results document buffers in IndexedDB and merges on reconnect). Item photos, crops and annotations taken offline are held in IndexedDB and upload when the connection returns. Photos attached to a defect queue the same way; only video upload in the web app needs a connection (the add-video control is disabled while offline)
- Migrate through the import wizard — Spectora, Home Inspector Pro and generic CSV template importers, contacts/members spreadsheet import, and assisted conversion for other platforms' data — which shows what the conversion produced before anything is written
- Native client: [OpenInspection-App](https://github.com/InspectorHub/OpenInspection-App) is the native client, built with Capacitor, in its own AGPL-3.0 repository; it talks to this engine through the generated API contract. It is a mobile workbench, not only an offline field tool: owner, manager, inspector and staff sign in, and the day's work (calendar, contacts, messages, payments, on-site agreement signing) is there beside the offline-first editor. Android (signed APK) and Windows (Electron installer) builds are published on its Releases page (v0.1.2); iOS is TestFlight/invite-only and not yet publicly available
- Push notifications: staff notices reach a closed app over FCM (Android) and APNs (iOS) when the deployment carries those credentials — see [Push notifications](docs/integrations/push-notifications.md)

### Customer experience
- Company-level public booking widget (`/book/<slug>`) with auto-assignment, optional inspector choice, and Turnstile bot protection
- E-sign agreements with Ed25519 audit chain — server-rendered signed PDF + Certificate of Completion via Browser Run, evidence-pack zip with email delivery, public verifier URL (`/v/<token>`) with QR code on PDFs + offline self-verify (`/verify`) that does not depend on the server, optional inspector pre-sign
- Branded report viewer with print-as-PDF, an optional summary page (template opt-in) and a standalone summary PDF download
- Per-item custom rating words, and public booking that can collect a deposit or card hold before confirming (when a deposit policy is set)
- Full data package export/import through the desktop app for moving a workspace between deployments

### Agent / referral
- Agent CRM with referral tracking
- "Share with buyer" link generation
- Recommendations export

### Self-host friendly
- Runs **standalone** (single-tenant) by default — one fixed tenant holds all your data, no subdomains to manage
- Branded UI (logo, colors) configurable in Settings
- Every tenant-owned table carries the tenant id, and tenant queries are scoped by it

## Why OpenInspection

- **Open**: the whole stack is AGPL-3.0 source you can read, fork and run yourself, and the engine can export a company's inspections, results, templates and agreement records as JSON (`GET /api/admin/export`, see the API reference), plus contacts, members and inspections as CSV. Photos, report PDFs, settings and invoices are not part of that JSON/CSV download, and the JSON cannot itself be re-imported — the desktop app's full data package is the workspace-move path.
- **Cheap to run**: a solo inspector's whole year fits in Cloudflare's smallest paid Workers plan, plus a domain (~$10/yr). The free plan is enough to try it and enough to deploy it, but ⚠️ **not enough to run it**: its CPU ceiling is in the low milliseconds and this application's p95 request is ~49ms (measured over seven days of live traffic, 2026-09-05). A statutory-form render alone is ~470ms.
- **Yours**: fork it, change templates, add integrations.
- **Fast**: runs at the Cloudflare edge; over seven days of live traffic a request used a median of 8 ms of CPU and 49 ms at p95 (2026-09-05); this excludes network distance and heavy renders such as statutory forms.
- **Security and signing**: PBKDF2-SHA256 password hashing, tenant-scoped data, a hash-chained Ed25519 record of signer intent and consent that can be verified offline, and a server-rendered signed PDF with a certificate of completion
- **Modern**: React Router v8 + React 19 + Hono API + Drizzle + Tailwind v4 — small surface, easy to read

## Quick start

Run it hosted, or deploy it yourself — two ways to set up a new instance, then two ways to deploy updates. Pick what fits you:

- **Not a developer?** Use the hosted service (§1) or the zero-setup deploy (§2). Both work entirely in your browser — no terminal, no code.
- **A developer?** Let `setup -- cloudflare` provision the resources for you (§3). Once your instance is running, deploy updates either locally with `npm run deploy` (§3) or from a GitHub fork with CI checks (§4). Read [upgrade.md](docs/operate/upgrade.md) before any update.

### 1. Try the hosted service (no deployment)

Want to evaluate the product without running any infrastructure? Register at [**inspectorhub.io/register**](https://inspectorhub.io/register) with your email, click the activation link, and a workspace is created for you — the app lives at `app.inspectorhub.io`. This is the managed edition of this exact codebase (there is a free plan, no card needed), pre-loaded with starter templates so you can click through a real inspection immediately. You can download your data from Settings, Data (JSON and CSV). A hosted workspace can be moved into a self-hosted deployment with the desktop app's full data package; the JSON/CSV download alone cannot do it.

### 2. Deploy to Cloudflare (one-click)

1. Click the **Deploy to Cloudflare** button above and follow the wizard. The DEPLOY was verified end-to-end on the Cloudflare Workers **Free** plan (2026-05-31), and the wizard's "Workers Paid" notice banner is **non-blocking** — the deploy completes. ⚠️ That verified the install, not the running application: under real traffic the free plan's CPU ceiling returns HTTP 1102 on ordinary pages (observed 2026-09-05). Plan for a paid Workers plan before putting it in front of clients.
2. Cloudflare reads the committed `wrangler.jsonc` (which carries **placeholder IDs only**) and **auto-provisions and binds** the required resources — D1 (`DB`), KV (`TENANT_CACHE` and `OAUTH_KV`), R2 (`PHOTOS`), the two queues (`CRON_QUEUE`, `WORD_EXPORT_QUEUE`), the `BROWSER` binding, the Durable Objects and the Workflow — injecting the real resource IDs for you. There is no manual ID editing.
3. After the deploy finishes, visit `/setup` on your new Worker URL and enter your **`SETUP_CODE`** to create the first admin account. For the zero-setup path, the wizard reads [`.dev.vars.example`](.dev.vars.example) and surfaces `SETUP_CODE` as a secret field you fill in **during** the deploy — that is the value you type at `/setup`. It must be any value of at least 6 characters. `/setup` is gated solely on this secret: if `SETUP_CODE` is unset the endpoint refuses to proceed, so an unprovisioned Worker can't be claimed. You can change it later in the dashboard under **Settings → Variables and Secrets**.

Deep dive: [`docs/operate/deploy.md`](docs/operate/deploy.md).

### 3. Deploy with the CLI (automated setup)

```bash
git clone https://github.com/InspectorHub/OpenInspection
cd OpenInspection
npm install
npm run setup -- cloudflare    # provisions D1/KV (incl. OAUTH_KV)/R2/queues + writes real IDs to a gitignored wrangler.local.jsonc
npm run deploy              # full react-router build, then wrangler deploy
```

- `npm run setup -- cloudflare` (`scripts/setup-cloudflare.js`) provisions the Cloudflare resources and writes their real IDs into a gitignored `wrangler.local.jsonc` (bootstrapped from the committed placeholder `wrangler.jsonc`). If you first deployed with the one-click wizard, the same command **can adopt those resources, but only by name**: it looks for the default names and creates new resources when they do not match (a new `OAUTH_KV` would lose existing OAuth grants). Pass the wizard's names with `--name` / `--db-name` / `--kv-name` / `--oauth-kv-name` and check the setup output — see [Switching between setup paths](docs/operate/deploy.md#switching-between-setup-paths).
- Use `npm run deploy`, **not** raw `wrangler deploy` — the npm script runs the full `react-router build` (bundling `server/` API + `app/` SSR into one worker) before deploying. Its tail then runs idempotent ensure-steps that provision the JWT keypair and **print the `SETUP_CODE` in the deploy output** if one is not already set (it never overwrites an existing value). Visit `/setup` with that code for your first login.
- `setup -- cloudflare` also creates the two background queues (`openinspection-cron`, `openinspection-word-export`) on first run and reuses them afterwards — no manual queue command needed. They are account-shared, so a second deployment in the same account uses the existing ones; details in the deploy guide.
- For local development, use `npm run dev:hmr` (Vite dev server with hot module replacement, port 5173) for the fast iteration loop, or `npm run dev` (build-based — `react-router build` then `wrangler dev` on port 8787) to run the real bundled worker.

### 4. Deploy from a fork (GitHub Actions)

For ongoing deploys you have two choices: `npm run deploy` locally, or the
GitHub Actions path below. If you would rather run the build and deploy on
GitHub's runners, fork this repository and use its `Deploy` workflow. It runs
only when you trigger it by hand and deploys your own instance
(`target=standalone`). One local command is still required: `npm run
setup -- cloudflare`, whose generated config you paste into the fork's
`WRANGLER_LOCAL_JSONC` secret — the workflow deploys, it does not provision
resources. Set `SETUP_CODE` yourself with `wrangler secret put SETUP_CODE`
before the first dispatch: the workflow never generates it, because a public
fork's Actions logs are world-readable and a generated code would be exposed.
CI is checked, the code is deployed first, and migrations are applied only
after the workflow's safety gates pass.

Full setup — secrets, dispatch inputs, and how the order differs from
`npm run deploy` — is in
[Deploy via GitHub Actions (fork-friendly)](docs/operate/deploy.md#deploy-via-github-actions-fork-friendly).

Architecture overview: [`docs/develop/architecture.md`](docs/develop/architecture.md).

## Documentation

**[`docs/README.md`](docs/README.md) is the map.** The most-used entries:

- [Deploy](docs/operate/deploy.md) — two first-time setup paths (browser-only zero setup, automated CLI), two ways to deploy updates (local command, GitHub fork workflow), and how to switch between paths
- [Upgrading](docs/operate/upgrade.md) — upgrade an existing deployment to a newer release
- [User guide](https://inspectorhub.io/docs) — the inspection workflow end to end, for hosted and self-hosted alike
- [Architecture](docs/develop/architecture.md) — module map, request flow, cost model
- [Design System](docs/develop/design-system.md) — tokens, shared-ui components, dark mode, `gate -- ds`
- [Contributing](CONTRIBUTING.md) — code conventions and PR process, including the [Versioning & Deprecation Policy](CONTRIBUTING.md#versioning--deprecation-policy)
- [Community](docs/community.md) — Discussions categories and where to talk

## Tech stack

- **Cloudflare Workers**: edge runtime (single Worker — Hono entry mounts the API in-process + delegates page routes to React Router SSR)
- **React Router v8** + React 19: frontend SSR on Workers
- **Hono** + Zod OpenAPI: typed API layer
- **Drizzle ORM** + Cloudflare D1: SQLite at the edge
- **Cloudflare R2 / KV**: object storage and config cache
- **Tailwind CSS**: v4 only (via `@tailwindcss/vite`, design system tokens + utility CSS)
- **Optional**: any OpenAI-compatible AI endpoint, Stripe Connect, email (Resend / SendGrid / Postmark / Mailgun), SMS (Twilio / Telnyx), QuickBooks Online, Google or Apple calendar, Google Places

## Community

- 💬 [Q&A](https://github.com/InspectorHub/OpenInspection/discussions/categories/q-a)
- 📣 [Roadmap & releases](https://github.com/InspectorHub/OpenInspection/discussions/categories/announcements)
- 💡 [Ideas & feature requests](https://github.com/InspectorHub/OpenInspection/discussions/categories/ideas)
- 🐛 [Issue tracker](https://github.com/InspectorHub/OpenInspection/issues)

## Hosted version

Prefer not to run it yourself? InspectorHub runs OpenInspection for you at [inspectorhub.io](https://inspectorhub.io): sign up and start inspecting, with no servers to set up or keep updated. It is the same open-source software, and there is a free plan to try it. Current plans, limits and terms are on the site. For what differs between the hosted service and a copy you run yourself, see [Deployment modes](https://github.com/InspectorHub/OpenInspection/blob/main/docs/reference/deployment-modes.md).

## License

[GNU Affero General Public License v3.0](LICENSE). An additional permission
for single-tenant self-hosted deployments applies — see
[ADDITIONAL-PERMISSION.md](ADDITIONAL-PERMISSION.md).
