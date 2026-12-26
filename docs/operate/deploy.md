# Deploying OpenInspection

This guide covers self-hosted production deploys — what every adopter does to run the engine for their own inspection business.

---

## Architecture overview

OpenInspection deploys as a single Cloudflare Worker (the cloudflare/react-router-hono-fullstack-template shape):

- **`workers/app.ts`** — a Hono entry that mounts the full API (`server/`, Hono + Drizzle + D1) in-process for API-owned paths and delegates all other (page) routes to React Router v8 SSR (`app/`, React 19 + Tailwind v4).
- React Router loaders/actions call the API DIRECTLY through an injected in-process `API_WORKER` self-binding — no network hop, no second worker, no Service Binding between workers.

One deployable; `npm run deploy` builds and ships it.

---

## Self-hosted production deploy

There are two ways to set up a new instance, and two ways to deploy updates to
an instance you already have.

| Stage | Method | Who it's for | Resources provisioned by | Where it's documented |
|---|---|---|---|---|
| First-time setup | **Zero setup** — Deploy to Cloudflare button | Inspectors; no terminal, no code | the deploy wizard: D1, KV, R2, the queues, the Durable Objects and the Workflow | [README quick start §2](../../README.md#2-deploy-to-cloudflare-one-click) |
| First-time setup | **Automated setup** — `npm run setup -- cloudflare` | Developers; one command provisions everything | the script — D1, both KV namespaces, R2 and the two queues | [README quick start §3](../../README.md#3-deploy-with-the-cli-automated-setup) |
| Ongoing deploys | **Local command** — `npm run deploy` | Developers; pull a release, then run one command | nothing — deploys to the resources your instance already uses | [Keep your instance updated](#keep-your-instance-updated) below |
| Ongoing deploys | **GitHub Actions** — deploy from a fork | Developers; CI checks, build and deploy on GitHub's runners | nothing — the workflow only deploys; the resources must already exist | [Deploy via GitHub Actions (fork-friendly)](#deploy-via-github-actions-fork-friendly) below |

> **Upgrading across releases?** Before either update path, read [`upgrade.md`](upgrade.md) — migrations are forward-only, and it covers backups, one-time reconciles and verifying the deployed version.

### Required Cloudflare resources

| Resource         | Binding         | Purpose                                                    |
|------------------|-----------------|------------------------------------------------------------|
| Worker           | (one worker)    | Single Worker (API in-process + React Router SSR).        |
| D1 database      | `DB`            | All structured data (inspections, users, comments, ...).   |
| R2 bucket        | `PHOTOS`        | All object storage — field-form photos, pre-rendered report/certificate PDFs, and e-sign evidence packs. |
| KV namespace     | `TENANT_CACHE`  | Branding + tenant-config 1-hour cache.                     |
| Browser binding  | `BROWSER`       | PDF rendering for reports + e-sign certificates.           |
| Images binding   | `IMAGES` (optional) | Downscales Appendix B photos before embedding them in Word (.docx) exports. |
| Workflow         | `SIGN_COMPLETION_WORKFLOW` | Async e-sign pipeline (Spec 5H).                           |
| Durable Objects  | `INSPECTION_PRESENCE`, `TENANT_PRESENCE` | Live presence for the editor.               |
| Durable Object   | `INSPECTION_DOC` | The collaborative results document (Yjs CRDT). Absent → the editor's collab routes return `501` and collaborative editing does not engage. |
| Durable Object   | `INSPECTOR_MCP`  | Retired. The remote MCP endpoint is a stateless request handler and nothing routes to this class; the binding stays only until the migration that deletes it ships. Do not remove it from an existing deployment's config on your own: deleting a Durable Object class takes a dedicated migration step. (`NATIVE_CLIENT_ENABLED` enables native app sign-in on the same OAuth provider; see [`../develop/native-clients.md`](../develop/native-clients.md).) |
| KV namespace     | `OAUTH_KV`       | OAuth grants (MCP and native app sign-in). The binding NAME is fixed by `@cloudflare/workers-oauth-provider`. |
| Queue            | `CRON_QUEUE`     | **Background jobs run on this queue, one job per invocation.** With it unbound the tick logs `CRON_QUEUE is not bound — no job will run` and every sweep, reminder and retention job stops. |
| Queue            | `WORD_EXPORT_QUEUE` | Async `.docx` export. |
| Stream binding   | `STREAM` (optional) | Cloudflare Stream video backend. Absent → video stays on R2, which is the default. |
| Rate-limit bindings | `RATE_LIMITER`, `QBO_WEBHOOK_RATE_LIMITER`, `STRIPE_WEBHOOK_RATE_LIMITER`, `OAUTH_TOKEN_RATE_LIMITER` (optional) | Per-source ceilings for sensitive routes and inbound webhooks. Absent → that ceiling is silently skipped, with no error. See [Rate limiting](#rate-limiting-and-the-emailed-confirmation-code). |

`npm run setup -- cloudflare` provisions the D1 database, **both** KV namespaces
(`TENANT_CACHE` and `OAUTH_KV`), the `PHOTOS` R2 bucket and the two background
queues (`openinspection-cron`, `openinspection-word-export`), and writes their
real IDs **and names** into a gitignored `wrangler.local.jsonc` (bootstrapped
from the committed placeholder `wrangler.jsonc`). Queues are account-shared:
setup creates only the ones missing from the account and reuses the rest, so a
separate `npx wrangler queues create` step is no longer needed.

The setup script patches the config by binding name, so custom resource names
flow through: `npm run setup -- cloudflare --name my-inspection` provisions
`my-inspection-db`, `my-inspection-tenant-cache`, `my-inspection-oauth` and
`my-inspection-photos`, and writes all four names/IDs into
`wrangler.local.jsonc`. Override individually with `--db-name`, `--kv-name`,
`--oauth-kv-name`. Queue names are deliberately account-shared and stay the
same for every deployment.

Who creates the queues, per path: the deploy wizard provisions them along with
everything else — Cloudflare's Deploy to Cloudflare provisioning covers queues
declared in the config, and the committed config declares both a producer and a
consumer for each queue under those fixed default names. `setup -- cloudflare` now
does the same, creating only the queues missing from the account. The GitHub
Actions workflow provisions nothing — it deploys to resources that already
exist.

Durable Objects, the Workflow, `BROWSER`, `IMAGES` and `STREAM` are name-only
bindings — declaring them in the config is all the provisioning they need.

> **`IMAGES` is optional.** The committed `wrangler.jsonc` declares it (an
> account-scoped, name-only binding). If your account has **Images →
> Transformations** enabled (the Free plan includes 5,000 transformations/month),
> Word exports embed downscaled ~960px JPEGs. If it is not enabled, the deploy
> still succeeds, `env.IMAGES` is simply unset, and the Word-export consumer
> embeds originals up to a hard byte budget (photos beyond it are omitted) so a
> large report never exceeds the isolate memory limit.

### Minimum secrets

| Secret            | When required                                       |
|-------------------|-----------------------------------------------------|
| `JWT_SECRET`      | Always — must be >= 32 random characters.            |
| `SETUP_CODE`      | First-run setup only — any value >= 6 characters; gates `/setup` (fail-closed if unset). |
| `RESEND_API_KEY`  | Optional, only if you want outbound email.          |
| `SENDER_EMAIL`    | Required when `RESEND_API_KEY` is set.              |
| `GEMINI_API_KEY`  | Not a deployment secret. It is the name of each company's own AI key, saved encrypted via Settings → Advanced → AI; setting it as a Worker secret does not configure AI. In `saas` mode only, a deployment-provided key is `AI_MANAGED_API_KEY` instead. |
| `AI_MODEL`        | Required only for AI calls that take the deployment's model (deployment-provided key, or a company key with no model saved) — the model id every AI call uses, in the chosen backend's own naming. Through an AI gateway that is `{provider}/{model}`. There is no compiled-in default; unset means AI fails closed with a 503. A company may override it for itself. |
| `AI_BASE_URL`     | Required only for AI calls that take the deployment's endpoint — the root of the OpenAI-compatible API every AI call posts to. Point it at a hosted provider, at an AI gateway, or at an address on your own network running Ollama or vLLM. No compiled-in default; unset fails closed. A company may override it for itself. See [AI](../integrations/ai.md). |
| `AI_MANAGED_API_KEY` | Optional, `saas` only — a deployment-provided AI key for tenants the deployment grants managed access to. A standalone deploy has no managed path and ignores it. |
| `KEY_ENCRYPTION_SECRET` | Optional — dedicated secret encrypting each company's signing-key private half at rest. Unset, it falls back to `JWT_SECRET`. If set, keep it stable: keys wrapped under it cannot be opened by `JWT_SECRET` afterwards. |
| `STREAM_CUSTOMER_SUBDOMAIN` | Optional — only with the `STREAM` binding, for Stream playback/thumbnail URLs (e.g. `customer-xxxx`). No fallback; unset, video stays on R2 and Stream URLs fail closed. |
| `TURNSTILE_SECRET_KEY` | Optional but recommended for the public booking page. Set the matching real `TURNSTILE_SITE_KEY` too: `wrangler.jsonc` ships the test site key, which a real secret rejects (see [Turnstile](../integrations/turnstile.md)). |

Set them via `wrangler secret put SECRET_NAME` or through the Cloudflare dashboard.

### Deploy the Worker

```bash
npm install
npm run setup -- cloudflare   # provisions D1/KV/R2 + writes real IDs to wrangler.local.jsonc
npm run deploy             # build + wrangler deploy (uses wrangler.local.jsonc)
```

`npm run deploy` is the whole chain, in this order: `build` → `db:migrate -- remote` → `db:lag` → `wrangler deploy` → `jwt:ensure` → `setup-code:ensure`. So **remote D1 migrations are applied by the deploy itself** — you do not need a separate `npm run db:migrate -- remote` first, though running it on its own is a way to read the migration output before the build starts. `db:lag` sits between the migration and the deploy and aborts if the database and this checkout disagree about what has been applied. The build bakes whichever wrangler config wins (`WRANGLER_CONFIG` env > `wrangler.local.jsonc` > committed `wrangler.jsonc`).

> **Migrations must be applied before the code that reads them.** Migration `0006` (inspection tombstones) and `0007` (the chunked video upload ledger) each add tables the new Worker reads on ordinary requests. `npm run deploy` applies them first. If you deploy the Worker by another route (a pipeline that only runs `wrangler deploy`), run `npm run db:migrate -- remote` before it; a Worker started against a database that lacks them answers errors on those routes until the migration lands.

> **Zero setup**: the committed `wrangler.jsonc` carries placeholder IDs; the README's *Deploy to Cloudflare* button provisions resources and injects real IDs automatically — no `setup -- cloudflare` needed for that path.

### Switching between setup paths

**Deploy wizard → local commands.** The wizard provisions the resources but leaves
you with no local config. In a local checkout, run `npm run setup -- cloudflare`
once: it detects existing resources by name and reuses them, writes
`wrangler.local.jsonc` with their real IDs, and applies pending migrations to
the remote D1. It needs a local `wrangler login`. By default it looks for
`openinspection-db`, `openinspection-tenant-cache`, `openinspection-oauth` and
`openinspection-photos`; if your deploy-wizard resources use other names, pass the
matching ones with `--name`, `--db-name`, `--kv-name` and `--oauth-kv-name`.
A name mismatch creates new resources instead — including a new `OAUTH_KV`,
which loses the existing OAuth grants — so check the setup output before you
deploy. Once the reused IDs are in the config, `npm run deploy` targets the
same instance.

**Local commands → deploy wizard.** This is not a conversion. The Deploy to
Cloudflare button reads the committed `wrangler.jsonc` (placeholder IDs) and
provisions a fresh set of resources; it cannot adopt the resources or data of
an existing local deployment. Going back to a deploy-wizard instance means
deploying a new one and moving data with the
[`move-to-self-host.md`](move-to-self-host.md) data-package flow; inspection
history is not imported automatically. For updates, keep using `npm run deploy`
or the GitHub Actions workflow below.

### Keep your instance updated

Once your instance is running, there are two ways to move to a newer release.
Read [`upgrade.md`](upgrade.md) before either one: migrations are forward-only,
and a rebuilt migration baseline may need a one-time reconcile that a plain
deploy silently skips.

**Local command.** From a local checkout of the newer release, deploy with:

```bash
git pull
npm run deploy
```

`npm run deploy` builds, applies remote migrations, checks migration lag and
only then deploys the Worker — see [Deploy the Worker](#deploy-the-worker). It
is not a raw `wrangler deploy`.

**GitHub Actions.** Trigger this repository's `Deploy` workflow in your fork;
`target` defaults to `standalone`, your own instance. The next section covers
the one-time secrets and variables a fork must supply; the workflow deploys
the code first and applies migrations afterwards, behind safety gates.

### Deploy via GitHub Actions (fork-friendly)

This is the second way to deploy an update: run the build and deploy on GitHub's runners instead of your own machine. Fork this repository and use its `Deploy` workflow (`.github/workflows/deploy.yml`). It runs only when you trigger it by hand — never automatically.

**The workflow deploys; it provisions nothing.** The D1 database, both KV namespaces, the R2 bucket and the two queues must already exist in your Cloudflare account before the first dispatch. Get them with one local run of `npm run setup -- cloudflare`, which provisions the resources and the two queues.

**One-time setup in your fork:**

1. Enable Actions. The workflow declares the token permissions it needs in the file; public forks get read-only tokens by default, so check that Actions has write access if the CI gate complains.
2. Add repository secrets (**Settings → Secrets and variables → Actions → Secrets**):
   - `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` — your own Cloudflare credentials. The token also needs to write Worker secrets, because the deploy chain's ensure steps put the JWT keyring (and, when missing, `SETUP_CODE`) through `wrangler secret put`.
   - `WRANGLER_LOCAL_JSONC` — required for a standalone dispatch, not optional: the full contents of the `wrangler.local.jsonc` holding your real D1/KV/R2 ids (generate it with the one local `npm run setup -- cloudflare` run above). The committed placeholder ids are only provisioned at deploy time by the Deploy to Cloudflare button, not by the plain `wrangler deploy` this workflow runs — a dispatch without this secret fails on the placeholder D1 id.
3. Add repository variables (**Settings → Secrets and variables → Actions → Variables**) so dispatches need no input changes: `DEPLOY_DB_NAME` — your D1 database name bound as `DB` (e.g. `my-inspections-db`); `DEPLOY_STATUS_URL` — your deployed Worker's `/status`, e.g. `https://inspect.example.com/status`. These two are your instance's own values, so the workflow has no built-in default for them: a standalone dispatch that finds neither the variable nor the matching dispatch input stops immediately, before anything is built or deployed, and says which one is missing.
4. Set the first-run gate on the Worker yourself, locally: `wrangler secret put SETUP_CODE`. **Never let a workflow generate one for you** — a public fork's Actions logs are world-readable, so a generated code would be exposed to anyone. The workflow deliberately never generates or prints it; until you set it, `/setup` stays closed. See [First-run setup code](#first-run-setup-code).
5. Commit your config to `main` through a pull request and let CI go green. The workflow refuses commits with no merged PR or with any failing check run.

**Dispatch** (*Actions → Deploy → Run workflow*). `target` defaults to `standalone` (your own instance); the other choice, `saas`, is this project's hosted deployment and resolves to its production values with no further input. The five remaining inputs default blank and are resolved per target — fill one in only to override the resolved value for a single dispatch:

| Input | Blank resolves to (standalone) | Override when |
|---|---|---|
| `db_name` | The `DEPLOY_DB_NAME` repository variable (required: input or variable) | Deploying a different database than the variable names |
| `status_url` | The `DEPLOY_STATUS_URL` repository variable (required: input or variable) | The Worker's `/status` moved |
| `baseline_key` | `local-d1` — correct for a fresh database with only `0000_baseline.sql` | Your database has its own entry in `scripts/migration-lag-baseline.json` (see below) |
| `wrangler_config` | `wrangler.local.jsonc` | Your config file has another name |
| `migrate_cmd` | `db:migrate -- remote` | Migrations apply through a different npm script invocation |

**How this differs from `npm run deploy`:** the workflow deploys the code **first**, then a guarded migration step checks lag and SOP §3 ordering (the commit introducing each migration must already be in the deployed worker) before applying migrations. This avoids running a contract migration against old code. Local `npm run deploy` keeps the simpler build → migrate → deploy order for single-operator use.

**Migration baseline:** a fresh database's `d1_migrations` contains only `0000_baseline.sql`, which `local-d1` covers. If your database has migration names the repo no longer contains, add an entry under your own key in `scripts/migration-lag-baseline.json` with those names in `acceptedExtra` and pass that key as `baseline_key`.

### First-run setup code

First-run `/setup` is gated **solely** on the `SETUP_CODE` secret — the server reads `c.env.SETUP_CODE` and refuses to proceed when it is unset, so an unprotected Worker can't be claimed. It is any value >= 6 characters (compared for exact equality — no digit/charset constraint). Where the value comes from depends on how you deployed:

- **Automated setup** (`npm run deploy`): the final `setup-code:ensure` step (`scripts/ensure-setup-code.mjs`) generates a random `SETUP_CODE` and **prints it in the deploy output** — but only when the secret is MISSING. It never overwrites an existing value, so re-deploys keep your code. Provide your own first with `wrangler secret put SETUP_CODE` if you prefer.
- **Zero setup**: the wizard reads `.dev.vars.example` and surfaces `SETUP_CODE` as a secret field you fill in during deploy.
- **GitHub Actions**: set the secret yourself with `wrangler secret put SETUP_CODE` before the first dispatch. The workflow's ensure step never generates or prints a code — a public fork's Actions logs are world-readable, so an auto-generated code would publish the gate — it only respects a value that already exists. Until you set one, `/setup` stays closed.

Then visit `https://<your-worker>.workers.dev/setup` and enter that value to bootstrap your first admin account. On a standalone deployment that has not been set up yet, visiting the site root or `/login` sends you to `/setup` on its own — there is no account to sign in with yet. (Hosted/SaaS deployments have no local setup wizard; workspaces are created on the portal, so `/login` there bounces to the portal sign-in instead.)

By default a new workspace is given the starter content: sample inspection
templates, canned comments, an agreement template and services. Tick **Start
without the starter content** on the setup form (or send `"startEmpty": true` to
`POST /api/auth/setup`) to create only the owner account instead, for example
when you are about to load your own data. Role profiles and the default email
automations are still created, because the People section and lifecycle emails
need them. A workspace started this way is left alone by the post-upgrade
content sweep; you can still add the starter content later from **Settings →
Data → Install what's new**, after which later releases' content is delivered
automatically again. Tags, rating systems and defect categories still appear
the first time they are used.

### Check a new deployment (preflight)

Before you load any data into a freshly deployed instance, run the preflight script from the repository checkout you deployed from. It needs only Node, and no data in the instance:

```bash
npm run preflight:self-host -- --url https://inspect.example.com
npm run --silent preflight:self-host -- --url https://inspect.example.com --json   # one JSON document
```

It reads your wrangler config (`WRANGLER_CONFIG`, else `wrangler.local.jsonc`, else `wrangler.jsonc`; override with `--config`), calls `GET /status`, and runs `npx wrangler` for the two checks that need your Cloudflare account, so it uses your existing wrangler login. The config path may contain only letters, digits and `. _ - ~ / \ :` (no spaces), and may not start with `-`. The R2 probe runs with its temporary directory as the working directory and names the file `probe.txt`, so no temporary path is on the command line. On Windows the script starts the wrangler installed in this checkout's `node_modules` directly with Node. If that wrangler is not found it falls back to `npx.cmd` through a shell and refuses any argument with a space or other shell character (for example a checkout path with a space); the check then fails with "wrangler could not be started safely on this machine" and does not touch your account. Run the script from the repository checkout after `npm ci` to avoid this. Error text from wrangler or from parsing your config is never printed, only an exit status and an error code such as `ETIMEDOUT`. Run it with `--skip-wrangler` if you have none; those checks then report "need attention" instead of passing.

What it checks, and nothing more:

| Check | What it actually does |
|---|---|
| `status` | `GET /status` answers 200 with a health body and a version; `--min-version x.y.z` fails an older one |
| `base-url` | The URL is https and not a `workers.dev` host (a warning otherwise) |
| `config` | The wrangler config file parses |
| `binding-*` | `DB`, `PHOTOS`, `TENANT_CACHE` and `CRON_QUEUE` are declared (a missing one or a placeholder id fails); `OAUTH_KV`, `WORD_EXPORT_QUEUE`, `BROWSER`, `SIGN_COMPLETION_WORKFLOW` and `INSPECTION_DOC` are declared (a warning otherwise). It reads the config file, so it cannot tell that a declared queue or namespace really exists in your account |
| `cron` | The `*/5 * * * *` trigger is declared, and the `CRON_QUEUE` queue has a producer and a consumer. It does not check that a tick has fired, nor that the queues exist in your account — it reads declarations, and the deploy wizard is the only path that creates them for you |
| `jwt-keyring` | By secret name only: `JWT_SECRET` and the private and public key for the `JWT_CURRENT_KID` in your config exist. The keys are not read or validated |
| `photos-write` | Writes one small object under `preflight/` in the bucket named in **your local config** (not necessarily the bucket the live Worker is bound to) with `wrangler r2 object put --remote`, then deletes it. A bucket pinned to a jurisdiction is reported as not found by this command, so that probe fails even though the bucket exists. If the write or the delete fails (including a timeout), it tries a cleanup delete and names the key and the command to remove it by hand. The bucket name must be 3 to 63 lowercase letters, digits and hyphens |
| `turnstile` | A Turnstile secret is set and the site key is not the public test key (a warning otherwise). It cannot tell whether the two belong together |
| `email` | `RESEND_API_KEY` and `SENDER_EMAIL` are set (a warning otherwise; a company can still configure its own email in Settings) |

It prints `N passed, N need attention, N failed` together, and a run that evaluates no checks is a failure, not a pass. Exit code `0` means no check failed, `1` means at least one failed, `2` means a usage error. It prints secret names, never values, and never requests them.

Two things cannot be read from outside your account, so the script only asks: whether the Cloudflare account is on the Workers paid plan (the free plan's CPU limit stops long jobs with error 1102), and whether the D1 free-tier daily write quota is enough for what you plan to load.

### Publish the agent terms

The agent portal is **off until the deployment publishes a document written for
agents**, and nothing inside the product turns it on. A deployment that has not
published such a document cannot record anyone's agreement to one, so
`POST /api/agent-signup` refuses and the signup page closes itself. This is a
deployment-level document (`deployment_legal_versions`, doc `agent_terms`), not a
per-workspace one: no workspace administrator can supply it, and the gate does not
branch on `APP_MODE`, so a `saas` deploy needs it exactly as a self-hosted one does.

```bash
npm run agent-terms:publish -- --version YYYY-MM-DD            # local D1
npm run agent-terms:publish -- --version YYYY-MM-DD --remote   # remote D1
```

The tracked `app/content/legal/agent-terms.md` is a **template**: §1 names the
counterparty as "{{OPERATOR_NAME}} … which operates this deployment", and who that
is differs for every deployment. Write your own body to
`app/content/legal/agent-terms.local.md` instead — it is gitignored beside
`wrangler.*.jsonc` and `.dev.vars*` for the same reason, and the publisher prefers
it when present:

```bash
cp app/content/legal/agent-terms.md app/content/legal/agent-terms.local.md
# fill the operator fields, clear the draft status line, then publish
```

Editing the tracked template instead would make every deployment built from this
repository publish terms naming whoever edited it, and leave you carrying the
change as a permanent local diff. The header line the publisher prints names
whichever file it actually read, so a publish never leaves you guessing which text
was hashed.

`--version` is the date the text was **approved**, not today: it is shown to every
signer and stored on every acceptance, so deriving it from the clock would stamp
the deploy date onto a document approved on another day.

The script refuses rather than publish something half-finished. It strips HTML
comments first (the review status and the open questions live in comments so they
travel with the text under review without reaching a signer), then rejects a body
that still contains a `{{PLACEHOLDER}}`, or whose status line still says draft.
A liability cap reading `{{LIABILITY_FLOOR}}` is worse than no cap, because it
reads as a term. Publishing is idempotent on the **content hash**: the same words
published twice return the existing version, and changing the body under an
already-published version string is refused, because a version people accepted
cannot come to mean different words.

> **Symptom if you skip this**: everything else works and nothing logs an error,
> but agents reach *"Agent sign-up is not available yet"* with no way forward, and
> the agent portal stays unreachable for every workspace on the deployment.

### How the single worker is wired

The Worker entry at `workers/app.ts` is a Hono app. It routes API-owned paths (`/api/*`, `/status`, `/sign/*`, …) to the API app (`server/`) in-process, and sends every other path to React Router via `createRequestHandler` with `import("virtual:react-router/server-build")`, passing `{ cloudflare: { env, ctx } }` as the `AppLoadContext`. Before delegating to SSR it injects an in-process `API_WORKER` self-binding so React Router loaders/actions call the API app directly — no network hop, no second worker. `@cloudflare/vite-plugin` integrates the React Router SSR build with wrangler, so the standard `wrangler deploy` pipeline ships everything.

### Rate limiting and the emailed confirmation code

Sensitive owner actions (company data export and import) ask the owner to confirm again before they run. An owner who signed up only through an external sign-in has no password, so the confirmation is a six-digit code emailed to the address on their account. That is a weaker check than a password: it proves control of the mailbox.

The code is valid for ten minutes, allows five wrong tries and three sends per ten minutes. These caps are kept in the cache namespace, which cannot update a counter atomically, so a burst of parallel guesses can exceed them. What holds the line is the `RATE_LIMITER` rate-limit binding (see `wrangler.jsonc`). If you deploy without that binding, or set `DISABLE_RATE_LIMIT=1`, the protection against guessing the code is weaker. Keep the binding in place on any deployment that is reachable from the internet.

All four rate-limit bindings are optional at runtime, and a missing one is not an error: the code allows the request and that ceiling simply does not exist (`server/lib/rate-limit.ts`). Nothing warns you at deploy time — the only trace is a one-time log warning when the OAuth token endpoint is hit without its binding — so check the deployed config rather than assuming.

| Binding | Ceiling in the committed `wrangler.jsonc` | Guards |
|---|---|---|
| `RATE_LIMITER` | 10 / 60s | Login, setup, booking, step-up confirmation and other sensitive routes, per source |
| `QBO_WEBHOOK_RATE_LIMITER` | 120 / 60s | Inbound QuickBooks webhooks, per source |
| `STRIPE_WEBHOOK_RATE_LIMITER` | 300 / 60s | Inbound Stripe webhooks, per source |
| `OAUTH_TOKEN_RATE_LIMITER` | 120 / 60s | The OAuth token endpoint, per source |

The committed standalone config numbers these namespaces `1001`–`1004`. Those ids are this deployment's own: a `namespace_id` names a counter namespace within one Cloudflare account, so a separately operated deployment using different ids (for example `1003`–`1006`) is independent by design, not out of sync with this template. The only collision that matters is inside a single account — two Workers there must not reuse a `namespace_id` for different ceilings, or they share one counter. Deploying a second Worker into the same account means renumbering that Worker's bindings, not copying these.

### Local development

```bash
npm run dev:hmr      # Vite dev server with HMR (react-router dev, port 5173) — fast iteration
npm run dev          # build-based: react-router build + wrangler dev (one worker, port 8787)
```

`npm run dev:hmr` is the everyday loop: instant hot updates for `app/` edits, and `server/` changes load through the worker entry's lazy API import. `npm run dev` is build-based (no HMR) and runs the real bundled worker on workerd — use it to verify production-shape behavior. Apply local D1 migrations first with `npm run db:migrate`. Note for contributors touching `workers/app.ts`: the entry must keep its top-level import graph tiny (the API is dynamically imported) — a static server import breaks the Vite dev runtime's export-type evaluation.

## Data retention & R2 lifecycle

OpenInspection is designed as a long-term evidence archive for inspectors — there is **no automatic deletion** of inspection data. Physical deletion happens only when an operator/integration explicitly purges a tenant (see *Tenant offboarding* below). To keep long-tail storage cheap without losing data, configure an R2 **lifecycle rule** on the `PHOTOS` bucket that transitions objects to the **Infrequent Access** storage class once they age past 365 days. This is a deploy-time/dashboard operation — no application code is involved.

- **Effect**: objects ≥ 365 days old move to Infrequent Access (~⅓ the storage cost). Reads still work transparently (a per-GB retrieval fee applies, latency is unchanged).
- **No expiry rule**: do NOT add a delete/expiry lifecycle action — that would erase evidence. Only the *transition* action is wanted.
- **D1 is untouched**: D1 has no storage classes and the row volume is small, so no lifecycle is needed there.

Configure it once per environment:

```bash
# Dashboard: R2 → PHOTOS bucket → Settings → Object lifecycle rules → Add rule
#   Action: "Transition to Infrequent Access", Age: 365 days, scope: whole bucket.

# Or via Wrangler:
wrangler r2 bucket lifecycle add PHOTOS ia-after-365d \
  --ia-transition-days 365
```

**Unfinished chunked video uploads.** A native client uploads a large video in parts. The engine aborts the uploads that were abandoned (a scheduled sweep aborts each one on its next run after the upload's expiry, which is the token's expiry plus an hour, and deletes the ledger row a day after that), and the object store itself aborts any unfinished upload after seven days. To shorten that backstop you may add a rule that aborts incomplete multipart uploads, for example `wrangler r2 bucket lifecycle add PHOTOS abort-unfinished-uploads --abort-multipart-days 2`. This rule only affects **unfinished** uploads: it never deletes a completed object, so it does not conflict with the *No expiry rule* above.

> A hosted/managed deployment runs the same rule on its own `PHOTOS` bucket. Self-hosters who do not want Infrequent Access can simply skip this step — it is a cost optimization, not a correctness requirement.

### Deleting an inspection

Deleting an inspection removes its database rows, its objects in the `PHOTOS` bucket and, when the `INSPECTION_DOC` Durable Object is bound, the collaborative document storage behind each of its reports. The Durable Object step runs last and is best effort: if it fails the inspection is still deleted, a warning naming the inspection id appears in the Worker logs, and the `inspection.delete` audit event carries `collabPurge: "failed"` (`"ok"` on success, `"skipped"` when the binding is absent or the inspection had no report). There is no automatic retry.

Two things to know when you operate native clients:

- **Local copies on devices.** The native client removes its copy of a deleted inspection when it next reconciles with the server (the device side is implemented by the native client, not by this repository), so the guarantee starts at that device's next successful connection. A device that stays offline keeps its copies until it connects or until it locks after `offline_max_days`. A copy holding unuploaded data is quarantined for export or removal instead of being deleted. Screenshots, the camera roll and exported packages are outside what the app can remove. See [`../develop/native-clients.md`](../develop/native-clients.md).
- **Known leftover.** Collaborative document storage of inspections deleted before this purge existed may remain. Durable Objects cannot be enumerated and the report ids of those deletions were not recorded, so it cannot be swept.

### Importing an offline package

When a device cannot sync, the native app can export what it holds as a `.zip`
package. An owner or a manager brings it in on **Settings → Offline packages**
(`/settings/offline-packages`). The page works with the ordinary web session and
does not need `NATIVE_CLIENT_ENABLED`. An inspector imports from the native app
instead, which signs in with the `native` scope and therefore needs that switch (see
[`../develop/native-clients.md`](../develop/native-clients.md), section 1).

1. Choose the file. The page reads a summary in the browser (inspections, queued
   changes, photos, who exported it and when) and tells you whether the package was
   exported for this company. Nothing is uploaded yet.
2. Review and confirm. The package is then sent in as many requests as it needs;
   keep the page open until it finishes.
3. Read the result: how many inspections were imported, how many queued changes
   were skipped because they had been applied before, and which inspections were
   left behind.

**Importing is safe to repeat.** Send the same file again and anything already
applied is skipped, so an interrupted import, a retry after fixing a cause and a
second person importing the same file all end in the same state. A queued change is
applied only once; a later edit made in the meantime is not overwritten by a repeat.

**Why an inspection is left behind.** A refusal about one inspection does not stop
the others. The page lists each inspection that was not imported with the reason and
the status and code of the answer behind it:

| Reason shown | Meaning | Next step |
|---|---|---|
| Not found | The inspection does not exist in this company and the package does not create it | Check that it was not removed; keep the downloaded part |
| Not allowed | The signed-in person cannot edit that inspection | Have an owner or manager who can open it import that part |
| Different report | The report in the package is not the report the inspection has now | Have the person who exported it check which report is current, then import again |
| Deleted | The inspection was deleted after the package was exported | Nothing to import; keep the part only if you still need its data |
| Change refused | The server could not apply the inspection's data or one of its queued changes | Import the part again later; if it keeps failing, give the part and the answer shown to whoever runs the deployment |
| Not confirmed | The server did not confirm the part in time | Nothing was lost; import the same file again |
| Too large | The inspection alone is larger than the server accepts in one request | Export it again from the app with fewer photos |
| Package refused | The package as a whole was refused: another company, older than the age limit, dated ahead of the server clock, or an expired session | Fix the cause (sign in to the right company, correct the device clock, export again) and import again |

A queued change that the server refuses inside an accepted package is listed
separately as a refused change: the inspection's results and photos were still
imported, and the change is not sent again.

Every left-behind inspection, and every group of them, can be downloaded as a
package of its own. The file you chose is never changed, so nothing is lost by a
failed import.

**A package is plaintext.** It is not encrypted and it holds client personal
information: names, addresses, contact details and photos. Whoever holds the file
is responsible for keeping it safe and for deleting it once it has been imported
(and any downloaded part once it is no longer needed). Treat it like an export of
the client list: keep it off shared drives and out of email.

**Size limits.** One request carries a bounded amount of work, set by the
`NATIVE_IMPORT_*` variables (inspections, queued changes, photos, entries and bytes
per request; defaults and allowed ranges are in the table in
[`../develop/native-clients.md`](../develop/native-clients.md), section 10). The page
cuts a larger package into parts that fit and sends them one at a time, so you do
not need to split a file by hand. A file larger than the most the request-size
limit can ever be raised to (the top of the `NATIVE_IMPORT_MAX_COMPRESSED_BYTES`
range in that table) is refused in the browser before it is sent;
a smaller one that is over your deployment's limit is cut into parts. Keep the defaults unless you have checked
the platform's current CPU-time and subrequest limits for your plan.

A package older than `PACKAGE_MAX_AGE_DAYS` (stated in the same
[`../develop/native-clients.md`](../develop/native-clients.md) table), or dated
more than a day ahead of the server clock, is refused whatever its size.

### Tenant offboarding (export then purge)

Offboarding is triggered by the hosting operator, not by a tenant from the app; there is no tenant self-serve control for it. When a tenant is offboarded, the platform first builds a **full data export** ZIP (CSV/JSON of inspections, templates and agreements **plus the photo bytes themselves** under `photos/`, size-bounded so large tenants stay within Worker memory limits; any object beyond the budget is listed in `photos-manifest.json` with `included: false`), then purges all tenant rows, R2 objects and KV keys. The purge writes a durable, non-personal **destruction record** (`tenant_destruction_records`: tenant id, row/object/byte counts, timestamp) that intentionally has no foreign key to `tenants` so it survives the deletion as compliance proof. These run via the integration endpoints `POST /api/platform/tenants/:slug/data-export` and `.../purge`.
