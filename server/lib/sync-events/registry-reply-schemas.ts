import { z } from 'zod';

/**
 * The reply + migration `data` schemas for the sync-events seam, split out
 * of `registry.ts` when that file crossed the 400-line gate. Pure movement:
 * the schema definitions are byte-identical, only exported now.
 *
 * ⚠️ THE REGISTRY IS STILL ONE LIST. `SCHEMAS` / `DATA_SCHEMAS` stay in
 * `registry.ts` — this file only holds the per-event shapes those two lists
 * point at, so a registered type still has exactly one declaration.
 */
export const replyTenantUpdatedDataSchema = z.object({
    tenantId: z.string(),
    correlationId: z.string(),
    replyto: z.string(),
    result: z.enum(['applied', 'duplicate', 'stale', 'stale-credential-applied']),
});

/** A-21 batch 3 — export finished: the ZIP is at `r2Key` in the shared
 *  EXPORTS_BUCKET; manifest mirrors DataExportService.ExportManifest. */
export const replyTenantExportCompletedDataSchema = z.object({
    tenantId: z.string(),
    correlationId: z.string(),
    replyto: z.string(),
    r2Key: z.string(),
    manifest: z.object({
        rows: z.number(),
        photos: z.number(),
        photosEmbedded: z.number(),
    }),
});

/** A-21 batch 3 — purge finished: destruction counts (A-20 compliance; core
 *  also keeps the durable tenant_destruction_records row). */
export const replyTenantPurgedDataSchema = z.object({
    tenantId: z.string(),
    correlationId: z.string(),
    replyto: z.string(),
    rows: z.number(),
    r2: z.number(),
    r2Bytes: z.number(),
    kv: z.number(),
});

/**
 * Privacy P3 — the COVERAGE DISCLOSURE that rides `reply.subject.erased`.
 *
 * Portal cannot compute this. The erasure catalogue lives in this repo and is
 * not importable across the submodule boundary, so the disclosure exists only if
 * it arrives on the wire — and portal refuses to mark a DSAR `completed` without
 * it, because writing "completed" with nothing behind it is an affirmative claim
 * that everything belonging to the subject was erased.
 *
 * Every field is REQUIRED for the same reason: an optional field is one a future
 * refactor drops without anything going red, and the record silently reverts to
 * a bare "completed".
 *
 * The two halves describe DIFFERENT things and must never be conflated:
 *   - `executedTables` is what THIS RUN actually touched, derived from the run's
 *     own decisions — not from the catalogue, and not from what it could have
 *     reached had there been rows.
 *   - `manifestRuleCount` / `outOfScopeCount` describe the CATALOGUE, a parallel
 *     document rather than the code path that ran. Hence the literal
 *     `catalogueIsAdvisory` flag: a UI cannot present one as the other.
 *   - `pendingRules` are catalogued-but-not-yet-enforced. A flat covered-count
 *     would report them as covered, which is the same false record in a new
 *     place, so the identifiers travel alongside their count.
 *
 * No count is validated against a literal here or on the portal side. Those
 * numbers move whenever the catalogue does; a baked-in expectation would be
 * stale within the month and is precisely the trap this disclosure closes. The
 * one thing asserted is INTERNAL CONSISTENCY — a disclosure whose `pendingRules`
 * and `pendingEnforcementCount` disagree is not a disclosure, so portal refuses
 * it and the reply parks for a human. Builder: `erasure-coverage.ts`.
 */
const coverageDisclosureSchema = z.object({
    manifestRuleCount: z.number(),
    outOfScopeCount: z.number(),
    pendingEnforcementCount: z.number(),
    pendingRules: z.array(z.string()),
    executedTables: z.array(z.string()),
    catalogueIsAdvisory: z.literal(true),
    subjectAxis: z.string(),
}).refine(
    (c) => c.pendingRules.length === c.pendingEnforcementCount,
    { message: 'coverage disclosure is internally inconsistent: pendingRules.length !== pendingEnforcementCount' },
);

/** P3 — the subject SAR ZIP landed at `r2Key` in the shared EXPORTS_BUCKET.
 *  `r2Key` is what core WROTE, not an echo of what it was asked to write. */
export const replySubjectExportedDataSchema = z.object({
    tenantId: z.string(),
    correlationId: z.string(),
    replyto: z.string(),
    r2Key: z.string(),
    manifest: z.object({
        rows: z.number(),
        photos: z.number(),
        photosEmbedded: z.union([z.number(), z.boolean()]),
    }),
});

/**
 * P3 — a subject erasure was answered. TWO SHAPES, discriminated by `outcome`.
 *
 * This is the wire declaration of `SubjectErasedReply`
 * (`server/portal/apply-subject-commands.ts`), and it must not say less than
 * that type does. It once did: the applier gained a second ending — a run that
 * executed and PRESERVED the data because a preservation order covers it — and
 * this schema went on describing only the first. Nothing validates a payload
 * against this registry at emit time, so the producer outgrew its own published
 * contract in silence, and the only party that noticed was the consumer, by
 * refusing every held reply that reached it.
 *
 * `coverage` is what a completion is MADE OF, so it lives on the `erased`
 * branch and nowhere else: a preserved run cannot be misread as a completed one
 * by a consumer that reads the payload, because the payload does not contain
 * it. `reason` is required on `held` for the mirror-image reason — it is the
 * sentence the data subject is given, and a held answer without one says "your
 * data was kept" and stops there.
 *
 * There is no third member, and the omission is load-bearing. A run that could
 * not complete — a step that threw, an unreadable holds table — emits NO reply
 * at all: it retries, and an exhausted retry becomes a dead command the console
 * shows. A member here for that ending would give it a shape a reader could
 * mistake for one of the two real answers.
 */
export const replySubjectErasedDataSchema = z.discriminatedUnion('outcome', [
    z.object({
        tenantId: z.string(),
        correlationId: z.string(),
        replyto: z.string(),
        outcome: z.literal('erased'),
        anonymizedCount: z.number(),
        deletedCount: z.number(),
        retainedCount: z.number(),
        decisions: z.array(z.unknown()),
        coverage: coverageDisclosureSchema,
    }),
    z.object({
        tenantId: z.string(),
        correlationId: z.string(),
        replyto: z.string(),
        outcome: z.literal('held'),
        /** How many scopes were preserved. Tenant-wide today, so 1 or 0. */
        preserved: z.number(),
        /** The sentence the subject receives, not an internal code. */
        reason: z.string().min(1),
        /** The exception record: what was kept, and on what grounds. */
        decisions: z.array(z.unknown()),
    }),
]);

/**
 * A correction command was answered. TWO SHAPES, discriminated by `outcome`,
 * and the discrimination is the whole point of the schema.
 *
 * The receiver writes an answer against a request that carries a statutory
 * deadline, and only one of these two endings may be recorded as done. So the
 * numbers that make a completion — the version published and the version it
 * supersedes — exist on the `corrected` branch and NOWHERE ELSE, and the
 * sentence a person is owed exists on the `refused` branch and is required
 * there. A refusal therefore cannot be misread as a completion by a consumer
 * reading the payload: it does not contain the thing a completion is made of.
 *
 * There is no third member and there must not be one. A run that neither
 * corrected nor refused — a transient fault — emits no reply at all; it retries
 * and, on exhaustion, becomes a visible dead command. Any value here would be
 * read as one of the two answers above.
 */
export const replyReportCorrectedDataSchema = z.discriminatedUnion('outcome', [
    z.object({
        tenantId: z.string(),
        correlationId: z.string(),
        replyto: z.string(),
        inspectionId: z.string(),
        field: z.string(),
        outcome: z.literal('corrected'),
        versionNumber: z.number(),
        supersedes: z.number(),
    }),
    z.object({
        tenantId: z.string(),
        correlationId: z.string(),
        replyto: z.string(),
        inspectionId: z.string(),
        field: z.string(),
        outcome: z.literal('refused'),
        /** The refusal in its own words. Required — a refusal with no stated
         *  ground is indistinguishable from a request nobody looked at. */
        reason: z.string().min(1),
    }),
]);

/**
 * Core-managed messaging-compliance state (10DLC brand/campaign, toll-free
 * verification) crossing to portal, which renders it read-only.
 *
 * `complianceStatus` is `z.string()` and not an enum on purpose: the vocabulary
 * is the upstream carrier's, and portal already logs-and-stores an unrecognised
 * value rather than rejecting it — an enum here would make the producer stricter
 * than the consumer, backwards for a tolerant-reader seam. `rejectionReason` is
 * nullable because an approval has no reason and `undefined` is dropped by
 * JSON.stringify, turning an explicit "no reason" into a missing key.
 */
export const tenantComplianceStatusUpdatedDataSchema = z.object({
    tenantId: z.string(),
    complianceStatus: z.string(),
    rejectionReason: z.string().nullable(),
    /** Epoch SECONDS — both emitters divide by 1000. */
    updatedAt: z.number(),
});

/**
 * The operator's answer to a waiting import run, coming back the other way.
 *
 * THREE replies rather than one with an `outcome`, unlike the DSAR and
 * correction replies next door, and the difference is real: those two model ONE
 * request with two possible endings, where a consumer reading the payload must
 * not be able to mistake a refusal for a completion. These are three DIFFERENT
 * commands a person chose between. `acknowledged` in particular is not an ending
 * at all — the run stays waiting and the deadline keeps running — so folding it
 * into a union with `delivered` would give a consumer a shape in which "somebody
 * said hello" and "somebody finished" are the same field.
 *
 * `batchId` is on all three even though `replyto` already encodes it
 * (`import:<batchId>`). The correlation handle is an opaque string by contract,
 * and a consumer that had to parse it to find the row would be reading a
 * routing detail as data.
 */
const migrationReplyBase = {
    tenantId: z.string(),
    correlationId: z.string(),
    replyto: z.string(),
    batchId: z.string(),
};

/** `rows` is how many entries the run now carries. A delivery of nothing is
 *  refused by the stager, so it is never zero on a reply that exists. */
export const replyMigrationDeliveredDataSchema = z.object({ ...migrationReplyBase, rows: z.number() });

/** `reason` is the refusal in its own words. Required for the same reason the
 *  command's copy is: a refusal with no stated ground reads as nobody looked. */
export const replyMigrationDeclinedDataSchema = z.object({ ...migrationReplyBase, reason: z.string().min(1) });

export const replyMigrationAcknowledgedDataSchema = z.object(migrationReplyBase);

/**
 * An import run has stopped and is waiting for a person at the deployment
 * operator to open its file and convert it by hand.
 *
 * ── Why an event rather than a query ────────────────────────────────────────
 * Everything else this pipeline sends goes to the WORKSPACE — "we received your
 * file", "it is ready", "it is about to expire". Nothing went the other way, so
 * the only way for the operator to discover a waiting run was to go looking for
 * one. This event is the other direction, and it is also what lets an operator
 * console list waiting runs without a cross-service query on every page load.
 *
 * ── Why `expiresAt` is on it ────────────────────────────────────────────────
 * A waiting run has a deadline, and a console that shows the queue without the
 * clock makes "nobody looked" indistinguishable from "nothing is due". The
 * number is EPOCH MILLISECONDS, matching the column it is read from — the
 * sibling tenant event carries SECONDS, which is exactly the kind of quiet
 * disagreement a golden fixture exists to pin.
 *
 * ── Why `vendor` is nullable, and not a guess ───────────────────────────────
 * Nothing has read this file. What may be carried is the operator's OWN
 * declaration of where the export came from; where they could not name one —
 * the entry point for "I have an export and do not know what it is" — this is
 * null. The stored row carries a placeholder vendor for schema reasons, and
 * putting that on the wire would publish a guess as a fact.
 *
 * ── Why `secondaryUseAuthorised` travels with the event ─────────────────────
 * The console has to SHOW it, and reading it later would be a second
 * cross-service call for something that was already true when this was written.
 * See `secondaryUseAuthorisedFor` in services/migration-intake/staff-access.ts
 * for what it can be and why.
 */
export const migrationAssistanceRequestedDataSchema = z.object({
    tenantId: z.string(),
    batchId: z.string(),
    /** The operator's own declaration, or null when they could not name one. */
    vendor: z.string().nullable(),
    /** Epoch MILLISECONDS — when the file arrived. */
    uploadedAt: z.number(),
    /** Epoch MILLISECONDS — when the file and the run stop being kept. */
    expiresAt: z.number(),
    /** Whether anything authorises using the file's contents beyond this run. */
    secondaryUseAuthorised: z.boolean(),
});
