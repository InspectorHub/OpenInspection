# Database Schema

**This page holds the rules; [`database-schema.md`](database-schema.md) holds the
facts.** Anything countable — how many tables, which ones lack `tenant_id`, how
many timestamp columns and in what unit — is generated there from the migration
chain and the Drizzle definitions, and `npm run gate -- schema-doc` fails if the
committed copy has fallen behind. Nothing countable is written here, because this
page had four such claims and every one of them was wrong by the time anyone
read it.

What is here instead: why the schema is the way it is, how to change it safely,
and what an audit of every table concluded.

Cloudflare D1 (SQLite). Migrations are **drizzle-kit schema-first**: the Drizzle ORM
schema is the source of truth, and `db:schema -- generate` diffs against it.

Generated SQL is the starting point, not the rule. Drop migrations here are
**hand-written**, and it is worth being exact about why, because the reason
recorded for years was wrong.

The old rationale was that `db:schema -- generate` emits a twelve-step table rebuild for a
`DROP COLUMN` — copy the table, retire the original, rename the copy — which needs
`PRAGMA foreign_keys=OFF` outside a transaction and would lose referenced rows on
D1. **On drizzle-kit 0.31.10 it does not.** Tested three ways against this schema:
a plain column, a column carrying a unique index, and both on `agreement_requests`,
which other tables reference. Every time the output was the native form — a
`DROP INDEX` where one was needed, then `ALTER TABLE … DROP COLUMN` — with none of
the rebuild's signature. Five such drops have been applied to production.

So the rule survives on a different ground: a migration is where the reasoning
lives, and a generated one-liner carries none. The migrations in this directory
explain what they are doing and what they refuse to guess, which is the point of
writing them by hand. The rebuild-signature grep in the Schema Rules stays too —
not because generation is presumed dangerous, but because a future version could
change its mind and the check costs nothing.

## Source of truth

- **Drizzle schema**: `server/lib/db/schema/` — TypeScript table definitions (the source of truth)
- **Baseline migration**: `migrations/0000_baseline.sql` — the full baseline schema, plus indexes.
  The table and column counts live in [`database-schema.md`](database-schema.md), which is
  generated and gated; repeating them here would only give them somewhere to drift.
- **Schema re-export**: `server/lib/db/schema/index.ts`

## Running migrations

```bash
# Generate a forward migration from schema changes (drizzle-kit diff vs migrations/meta/)
npm run db:schema -- generate

# Apply migrations to local D1 (D1 emulator); wrangler owns the d1_migrations table
npm run db:migrate

# Apply migrations to remote D1
npm run db:migrate -- remote

# Drift gate: schema vs migrations/ must match (run in CI)
npm run db:schema -- check
```

Migrations are applied with wrangler (`wrangler d1 migrations apply`), not `drizzle-kit migrate` — wrangler owns the `d1_migrations` bookkeeping table. `npm run db:schema -- generate` only emits the forward SQL.

`db:schema -- check` compares two things that both live in the repo, so it can be green while a database runs a schema older than the code about to be deployed onto it. `npm run db:lag` closes that gap: it asks a database what it has applied and prints that count beside the repo's. The `deploy` and `deploy:saas` scripts run it before `wrangler deploy`. Both comparisons are by **filename** — neither can see a migration whose contents were rewritten in place.

`scripts/migration-lag-baseline.json` is the one escape hatch for `db:lag`. When a baseline rebuild removes forward files, their names stay in `d1_migrations` forever (Wrangler never deletes a row), and this file declares those names per database so the gate can subtract them. The SaaS ledger intentionally retains two names folded into the 2026-10-13 baseline and fifteen more folded into the 2026-11-22 baseline; the `saas` list records all seventeen. The other configured databases were reconciled and have empty lists. An allowlisted name silences the filename comparison but does not reconcile a schema: self-hosters upgrading across the rebuild must follow [`operate/upgrade.md`](../operate/upgrade.md).

## Key tables

| Table | Purpose |
|---|---|
| `tenants` | One row per workspace (subdomain, tier, status) |
| `users` | Inspectors, admins, agents (PBKDF2-SHA256 password hash) |
| `templates` | JSON-schema inspection checklists (v2 canonical format) |
| `inspections` | Inspection jobs with status, pricing, scheduling |
| `inspection_results` | Field data collected per inspection (JSON map of item → values) |
| `services` | Bookable inspection services with pricing |
| `contacts` | Client and agent contact records |
| `invoices` | Billing with optional QuickBooks sync |
| `agreements` / `agreement_requests` | E-sign workflow with Ed25519 audit chain |
| `comments` | Canned comment library (250+ seed comments) |
| `marketplace_libraries` | A curated first-party catalogue beside the tenant's own templates (not community-contributed; the browsing UI is SaaS-only) |
| `availability` / `availability_overrides` | Inspector scheduling (weekly + date overrides) |
| `tenant_configs` | Per-tenant settings, encrypted integration secrets |
| `audit_logs` / `esign_audit_logs` | Immutable audit trail |
| `tenant_destruction_records` | Durable, non-personal proof a tenant was purged during offboarding (no FK to `tenants` so it outlives the deletion) |
| `tenant_data_jobs` | The lease and progress ledger for one export or import of a company's data package. The desktop client owns the work; the server records the client-reported stage, a resumable checkpoint (`cursor`, for display and cross-device hints only), package id, client-declared byte count and checksum, per-table counts, a fixed error code, the client platform (`client_kind`) and a non-PII device label (`lease_holder`). `lease_expires_at` is when the lease lapses and another device may take the job (the client renews it in >=5-minute writes); the expiry sweep marks the job `expired`. At most one job per company may be `queued` or `running` (a partial unique index); a terminal status (`complete`, `failed`, `cancelled`, `expired`) frees the slot. `cursor` and `counts` are capped at 4096 characters by a CHECK constraint. Holds ids, counts and sizes only; a tenant purge removes the rows with the company. |
| `recalls` / `recall_models` / `recall_manufacturers` / `recall_sync_state` | The equipment recall library: public CPSC notices (major appliances, HVAC, water heating) replicated per deployment, with normalized model/manufacturer indexes for matching and one sync-state row per source. Global reference data with no `tenant_id` — the notices are identical for every workspace. Seeded by migration so a fresh deployment starts populated without parsing the full CPSC corpus in a Worker; kept current by the daily `recall-sync` cron job in bounded chunks. Withdrawn notices are marked, never deleted. |
| `video_uploads` / `video_upload_parts` | The ledger of a chunked video upload: size, part size, stored key and type, state, and each received part. Short-lived operational state: the upload sweep removes a row a day after its token expired, and a tenant purge removes it (and aborts the unfinished storage upload) with the company. `state` is `open`, `completing`, `completed`, `aborted` or `failed`; `completing_at` marks when a completion started. |

For the complete schema — every table, every column, with types, nullability,
defaults, enum vocabularies, keys and indexes — see
[`database-schema.md`](database-schema.md). It is GENERATED from the migration
chain and the Drizzle definitions by `npm run docs -- schema`, and
`npm run gate -- schema-doc` (part of `npm run lint`) fails if the committed copy
has fallen behind the schema. Regenerate it in the same commit as a schema
change; do not edit it by hand.

The sources it derives from remain the authority if the two ever disagree:
`migrations/` for structure, `server/lib/db/schema/` for meaning.

Cloudflare D1 also limits a query result to **100 columns**. A join that selects
whole rows can exceed that limit even when each table is valid on its own; use
an explicit Drizzle projection for joined reads. The automation flush keeps a
budget under that cap in `tests/unit/automations/flush-column-budget.spec.ts`.

## What a 2026-08 audit of every table concluded

Recorded here because the answers cost real measurement and would otherwise be
re-derived from scratch by the next person to ask.

**Do not merge tables to make queries faster.** The obvious candidates —
`report_pdfs` with `report_exports`, the several artifact tables — share a shape
but not a lifecycle, and merging them trades a join nobody was waiting on for a
wider row that every reader then pays for. The list endpoint's cost was never the
join count: it was selecting 76 columns to publish 9, which is a projection
problem and was fixed as one. Measure the query before reshaping the schema.

**Prefix-redundant indexes are dead weight, but prove it per index.** Seventeen
went: two exact duplicates and fifteen strict left-prefixes of a wider index.
The theory that a narrower index scans fewer pages and may still be preferred is
real, so each was checked with `EXPLAIN QUERY PLAN` rather than reasoned about.
One caveat cost an hour and is worth passing on: sqlite3 caches statements, so an
"after" plan read on the same connection can still name an index that has already
been dropped. Read it on a fresh connection.

**Every tenant-scoped table has a `(tenant_id, key)` index.** A full read of one tenant, paged by key (`WHERE tenant_id = ? AND id > ? ORDER BY id LIMIT n`), must cost the size of that tenant, not of the database. A `(tenant_id)` index forces a sort per page and the primary key walks every tenant, so each table carries an index whose leading columns are `(tenant_id, <paging key>)`; a composite primary key that already leads with `tenant_id` and the one-row-per-tenant tables need none. `esign_audit_logs` also has `(tenant_id, created_at)` for its chain-order `(created_at, rowid)` read. `tests/unit/db/tenant-export-indexes.spec.ts` enumerates the schema, checks the replayed migrations and asserts the plan (`SEARCH ... USING INDEX`, no temp b-tree), so a new tenant table without the index fails. Each index adds one written row per insert, update of an indexed column and delete. Where a table also had a single-column `(tenant_id)` index, that older index was dropped: the wider index leads with `tenant_id`, so SQLite seeks on it for every query the narrow one served, and the narrow one only cost a written row per insert and delete. Each drop was checked against the table's own replacement index (same table, `tenant_id` as the leading column, not unique and not partial) and against the code for any reference by name or `INDEXED BY`. The retired names are listed in the spec so they cannot return unnoticed.

**A dead column is not the same as an unused one.** Ten came out on the first
pass; the ones that survived it did so because a name search made them look alive.
`commercial_subtypes` (the table) matched only because a template-schema FIELD
shares its name; `agreement_requests.token` looked like a throwaway handle because
that is what the code wrote, while production still held real tokens from before
that code shipped. Compare against a sibling that IS alive, and check the data,
not only the code.

**The schema reference is generated for this reason.** Hand-written schema facts
drift silently — this file claimed 95 tables and universal `tenant_id` while
neither was true. Facts that can be derived should be derived, and the ones that
cannot (why a column exists) belong in a comment next to the column, where they
travel with it.

## Drizzle ORM usage

```typescript
import { drizzle } from 'drizzle-orm/d1';
import { inspections } from '../lib/db/schema';
import { eq } from 'drizzle-orm';

const db = drizzle(c.env.DB);
const results = await db.select()
  .from(inspections)
  .where(eq(inspections.tenantId, tenantId));
```

## Conventions

- **Any table holding tenant data carries `tenant_id`.** A table may omit it only by
  not being *about* a tenant. Which tables those are is listed in the generated
  reference, and `npm run gate -- tenant-scope` is the gate; if a table you just added
  turns up on that list, the table is the bug.
- Primary keys are random text IDs, never auto-increment. One table breaks it and
  should be read as the exception rather than the pattern: `sms_disclosure_versions`
  is keyed by its integer version number, because the version IS the identity there.
- **Timestamps are epoch milliseconds** — `integer(..., { mode: 'timestamp_ms' })`,
  never seconds. The two are one multiplication apart and the mistake reads as a date
  tens of thousands of years out. A calendar date with no time component may be
  `YYYY-MM-DD` TEXT if its comment says so. The current census is in the generated
  reference.
- JSON columns stored as `TEXT` (D1 has no native JSON type)
- Indexes are prefixed by intent: `idx_` for a plain index, `uq_` for a unique one.
  Roughly a fifth carry the `uq_` form, so `idx_` is not universal and a grep for it
  will miss them. Names drizzle generated itself (`<table>_<column>_unique`) are
  legacy — do not add more.
