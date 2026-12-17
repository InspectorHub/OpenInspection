# Local development setup

Getting the worker running on your machine, and the conventions for adding to it.
Read [`../../CONTRIBUTING.md`](../../CONTRIBUTING.md) for the PR process and
[`../../CLAUDE.md`](../../CLAUDE.md) for the rules the gates enforce.

## Run it

```bash
npm install
npm run db:migrate      # apply D1 migrations locally
npm run dev:hmr         # Vite dev server with HMR — the fast iteration loop
```

`npm run dev` is the other one: it runs the full `react-router build` and then
`wrangler dev` against the real bundled worker. No HMR, but it is
production-shaped, so use it to verify built behaviour before you push.

`npm run dev:tunnel` is `dev` plus a Cloudflare Quick Tunnel. You need it to
exercise the collaborative-editing WebSockets: the session cookie is `Secure`,
and a page served over `http://localhost` opens `ws://`, which browsers do not
treat as a secure scheme — so the cookie is withheld and the handshake 401s.
Over the tunnel both presence and Y.Doc sync work. The tunnel URL is a new
origin (log in again there) and it is **public while running** — stop it when
you are done.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Build + run the real bundled worker locally |
| `npm run dev:hmr` | Vite dev server with HMR |
| `npm run dev:tunnel` | `dev` over a public Cloudflare Quick Tunnel (needed for WebSockets) |
| `npm run build` | `react-router build` — bundles `server/` + `app/` into one worker |
| `npm run deploy` | standalone, via `scripts/deploy.mjs`: build → `db:migrate -- remote` → `db:lag` → `wrangler deploy` → `jwt:ensure` → `setup-code:ensure` |
| `npm run deploy:saas` | saas, via `scripts/deploy.mjs`: build → `db:lag -- saas` → `wrangler deploy` with `wrangler.saas.jsonc` → `jwt:ensure` (no migration or setup-code step) |
| `npm run db:lag` | Migration-lag check (`scripts/check-migration-lag.mjs`): aborts when the database and this checkout disagree about applied migrations; the deploy chain runs it before deploying |
| `npm run type-check` | Full: typegen, then app + api + e2e + tests passes, serially |
| `npm run type-check -- api` | The `server/` program only — the fastest loop for API work |
| `npm run type-check -- app` | The app/worker program (brings the api project up to date first) |
| `npm run lint` | ESLint + every conformance gate |
| `npm run gate -- <name>` | One conformance gate by name (`--list` prints them all) |
| `npm run test:unit` | API unit tests (`vitest.api.config.ts`) |
| `npm run test:web` | Web unit tests (`vitest.config.ts`) |
| `npm run test:workers` | Real-workerd tests (`vitest.workers.config.ts`) |
| `npm run test:e2e` | Playwright |
| `npm run db:schema -- generate` | Generate a forward migration from schema changes |
| `npm run db:migrate` | Apply migrations to local D1 |
| `npm run db:schema -- check` | Drift gate — schema and `migrations/` must agree |

Do not hand-run what the pre-commit hook already runs. The hook does a tiered
type-check, `lint-staged`, and every conformance gate declared at the
`precommit` rung in `scripts/lib/gate-registry.mjs` — two dozen of them, run in
one node process by `scripts/run-gates.mjs`, not the three this paragraph used
to name. Commits with no staged `.ts`/`.tsx` skip the type-check entirely. Run
the full suite once before pushing, not after every edit.

That registry is the list; do not maintain a copy of it here. `npm run lint`
(and CI's `lint-gates` job, via `npm run gate -- gates-full`) runs every gate, at both
rungs. The pre-push hook runs no gate.

### Scripts

Every live entry point under `scripts/` is reachable by name — run it as
`npm run <name> -- <args>`, not by path. Related variants share one dispatcher
entry point with the variant as an argument: gates (`npm run gate -- <name>`,
names declared in `scripts/lib/gate-registry.mjs`), generated docs
(`npm run docs -- schema|modes|env|shots`), database jobs (`db:migrate`,
`db:lag`, `db:schema` with the environment as an argument), test suites
(variants as flags), type-check programs, package staging/release checks, and
wipe/setup/teardown targets. The files under `scripts/` with no name of their
own are deliberately unregistered, in four groups: helpers under `scripts/lib/`
that entry points import; the gate check modules the registry names and the
dispatcher resolves; sub-checks and parsers that a combined gate imports (for
example the checks behind `gate -- copy-policy`, `gate -- schema-conventions`,
`gate -- test-isolation`, `gate -- tree-hygiene` and `gate -- converters`);
and baseline/config JSON plus the probe fixtures under `scripts/fixtures/`.
A new top-level script that a person or a workflow runs directly gets a name
in the same change — a gate name in the registry, or an npm script — and a
one-off script with no remaining references is deleted rather than left to
rot. Hook and CI steps may still invoke a registered script by path where
they need the file itself (`.githooks/commit-msg`, the publish workflows).

## Project structure

```
workers/app.ts        Single-worker entry: Hono mounts the API in-process and
                      delegates page routes to React Router SSR
server/               Hono API — business logic, D1, R2
  api/                route modules
  lib/validations/    Zod schemas (never inline in a handler)
  lib/db/schema/      Drizzle schema — the source of truth for migrations
  services/           business logic
app/                  React Router web UI (SSR on Workers)
  routes/             page + resource routes, registered in app/routes.ts
packages/shared-ui/   Design System 0523 components
packages/hub-ui/      Inspection-hub surfaces (wizard, contacts, calendar, detail cards, send, messages, signing, payments)
packages/field-ui/    Field inspection editor and its host contract
packages/offline-package/  Offline inspection package format
packages/data-package/     Workspace data-package format
packages/api-types/   Hono app type re-export for end-to-end type safety
migrations/           D1 SQL, generated by drizzle-kit
messages/             i18n catalogue (paraglide)
tests/                unit / workers / e2e — see develop/testing.md
scripts/              setup, seed, backup, key rotation, and the conformance gates
```

## Adding a page

1. Create the route module in `app/routes/`.
2. Register it in `app/routes.ts` — placement matters: the auth layout, the
   settings layout, and the library layout each wrap their children.
3. Load data in the route's `loader`, calling the in-process API through
   `createApi(context)`. **Client code must never `fetch('/api/...')`** — that
   request carries no session and is unauthenticated.
4. Build the UI from `packages/shared-ui` and Design System tokens
   (`bg-ih-primary`, `text-ih-fg-1`). Raw palette utilities fail `gate -- ds`.

## Adding an API endpoint

1. Add or extend a route module under `server/api/`.
2. Put the Zod schema in `server/lib/validations/` — every endpoint that takes
   user input validates with Zod. TypeScript generics on `c.req.json<T>()` are
   not validation.
3. Business logic goes in `server/services/`, using `ScopedDB` so the tenant
   filter cannot be forgotten.
4. Register the route in `server/index.ts`.
5. Declare route metadata — see
   [`conventions/route-metadata.md`](conventions/route-metadata.md). The gate
   fails the build without it.

## Adding a mode-dependent behaviour

Read a capability off the deployment profile; never branch on `env.APP_MODE`
yourself. The seam is `server/lib/deployment-profile.ts` and there is a gate
that keeps it the only reader. See
[`../reference/deployment-modes.md`](../reference/deployment-modes.md).

## Further reading

- [`architecture.md`](architecture.md) — single-worker architecture and request flow
- [`testing.md`](testing.md) — which suite a spec belongs to, and how to run it
- [`design-system.md`](design-system.md) — tokens, components, dark mode
- [`../reference/database.md`](../reference/database.md) — schema-first migration flow
