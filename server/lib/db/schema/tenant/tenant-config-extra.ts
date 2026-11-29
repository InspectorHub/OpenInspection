// `tenant_configs` columns appended at the table end (D1 add-column-at-end
// rule). Extracted verbatim from ./core (this file sits on the size ratchet)
// and spread back into the `tenantConfigs` table literal there, in the same
// order — column order in the generated DDL is unchanged. Behavior-preserving:
// byte-identical moves; no column added, removed, renamed or reordered.

import { text, integer, real } from 'drizzle-orm/sqlite-core';
import type { CancellationPolicy } from '../../../billing/cancellation-policy';
import type { DepositPolicy } from '../../../billing/deposit-policy';

/** Columns appended at the end of `tenant_configs`, in declaration order. */
export const tenantConfigExtraColumns = {
    // IA-100 — when true, archiving a contact ALSO revokes every live report
    // link that contact still holds.
    //
    // Default OFF, which is the surprising-looking choice, so: archiving is a
    // list-management act ("stop offering this person in pickers"), and a
    // buyer's agent whose deal closed should not lose the report they were
    // legitimately given. Silently cutting access on archive would break that
    // for every tenant that archives as routine hygiene. Tenants who treat
    // archive as offboarding turn this on; either way the archive dialog now
    // states the live-link count, so nobody is deciding blind.
    // Appended at table end for D1 rebuild safety.
    archiveRevokesAccess: integer('is_archive_revoking_access', { mode: 'boolean' }).notNull().default(false),
    // Tenant Privacy / Terms for public footers + SMS/TFV filings.
    // `hosted` = OI pages at /legal/:slug/privacy|terms (optional body overrides).
    // `custom` = tenant's own website URLs (both required when custom).
    legalMode: text('legal_mode', { enum: ['hosted', 'custom'] }).notNull().default('hosted'),
    customPrivacyUrl: text('custom_privacy_url'),
    customTermsUrl: text('custom_terms_url'),
    // Optional full-page body for hosted mode; null = built-in template.
    privacyBody: text('privacy_body'),
    // Whitespace-only is stored as NULL. Every PATCH that mentions this column
    // also records a legal-version publish row (content-hash de-duped, non-fatal
    // if it fails), and THAT registry — not this row's updated_at — is the "Last
    // updated" the public /legal/:tenant/terms page shows.
    termsBody: text('terms_body'),
    // #270 — display SHAPE, independent of language. A US user wanting a
    // 24-hour clock has no locale that expresses it: en-US implies 12h, en-GB
    // implies 24h but also DD/MM and British spellings. NULL is not allowed
    // here — the tenant default is the bottom of the resolution chain.
    // Appended at END of the table per the D1 add-column-at-end rule.
    dateFormat: text('date_format', { enum: ['us', 'iso', 'eu'] }).notNull().default('us'),
    // Becomes `hourCycle` h23/h12 in the shared date formatter. `users.time_format`
    // overrides it for workspace CHROME only; inspection, report and appointment
    // times resolve from the tenant value alone, so an edit here changes the clock
    // every party reads off the same document.
    timeFormat: text('time_format', { enum: ['12h', '24h'] }).notNull().default('12h'),
    // How internal scheduling treats a DOUBLE-BOOKING — the same inspector
    // already busy at the proposed instant. Sibling of `holidayInternalPolicy`,
    // which answers the same question for a closed DAY; the two are independent
    // (a tenant may block holidays but tolerate overlaps, or the reverse).
    // `advisory` = warn and save (today's behavior everywhere, so it is the
    // default); `block` = refuse the write. Read by the reschedule endpoint and
    // by the dispatch board, which shows the conflict list either way.
    // Appended at END of the table per the D1 add-column-at-end rule.
    bookingConflictPolicy: text('booking_conflict_policy', {
        enum: ['advisory', 'block'],
    }).notNull().default('advisory'),
    // The tenant's cancellation ladder. NULL = no policy configured, which is
    // how every workspace ships: the platform charges nothing and cancellations
    // are free until the tenant says otherwise. There is no default policy and
    // no model clause — both are the tenant's, because the agreement is the
    // tenant's content and it is the agreement that governs.
    //
    // ⚠️ WRITE PATH IS LOAD-BEARING. The only legitimate writer of this column
    // is `BrandingService.updateBranding`, which refuses a fee-bearing policy
    // unless the attestation below is present AND still matches the agreement
    // it was made against. That gate compares DB state, so no Zod schema can
    // express it and no constraint enforces it — it lives in the writer.
    // `tenant_configs` has ~19 write sites across 11 files; a second writer of
    // THIS column would bypass the gate in silence and charge a fee the
    // contract may not support. Route new writes through that method, or move
    // the gate somewhere both writers can see it.
    // Appended at END of the table per the D1 add-column-at-end rule
    // (tenant_configs is FK-referenced).
    cancellationPolicy: text('cancellation_policy', { mode: 'json' }).$type<CancellationPolicy>(),
    // The tenant's confirmation that their OWN agreement contains a
    // cancellation clause covering those fees. Recorded as the agreement
    // template id plus the VERSION attested, never a bare timestamp:
    // `agreements` is multi-row per tenant with a per-row version, so a bare
    // timestamp lets a commercial template's edit void a residential
    // attestation — and, worse, lets an attestation outlive the very clause it
    // attested to. Storing id + version makes invalidation an equality check
    // instead of an event somebody has to remember to fire.
    cancellationClauseAgreementId: text('cancellation_clause_agreement_id'),
    cancellationClauseVersion: integer('cancellation_clause_version'),
    cancellationClauseAttestedAt: integer('cancellation_clause_attested_at', { mode: 'timestamp_ms' }),
    // Tier 1 of the booking deposit: what the workspace asks for up front on
    // any service that does not say otherwise. NULL = no deposit anywhere,
    // which is how every workspace ships — nothing changes for an existing
    // tenant until they opt in.
    //
    // Tier 2 is the same shape on `services`; tier 3 is
    // `inspections.deposit_required_cents` + `deposit_overridden`. The
    // arithmetic that combines them is `lib/billing/deposit-policy.ts`, and it
    // is pure precisely so the number a client is quoted and the number they
    // are charged come from one function.
    // Appended at END of the table per the D1 add-column-at-end rule
    // (tenant_configs is FK-referenced).
    depositPolicy: text('deposit_policy', { mode: 'json' }).$type<DepositPolicy>(),
    // How the server chooses WHICH qualified inspector gets an auto-assigned
    // booking. 'first_available' is the shipped behaviour (stable name sort)
    // and stays the default, so nothing changes until a workspace opts in.
    //
    // The other two can be INAPPLICABLE to a given request — `least_loaded`
    // when nothing in the ISO week is dated, `closest` when the property or
    // every candidate lacks coordinates. When that happens the server falls
    // back to first_available and RECORDS the substitution with a named reason
    // (see server/lib/booking/routing.ts). A strategy that silently degrades
    // into first_available is indistinguishable from one that works.
    bookingRoutingStrategy: text('booking_routing_strategy', {
        enum: ['first_available', 'least_loaded', 'closest'],
    }).notNull().default('first_available'),
    // Minimum hours between NOW and the start of a bookable slot. 0 (the
    // default) preserves the prior behaviour of accepting any future slot.
    bookingMinLeadHours: integer('booking_min_lead_hours').notNull().default(0),
    // Wall-clock `HH:MM` in the TENANT timezone after which today's remaining
    // slots stop being offered. NULL = no cutoff. Deliberately a civil time,
    // not an instant: "no same-day after 3pm" is a statement about the office
    // clock and must survive DST without anyone editing it.
    bookingSameDayCutoffTime: text('booking_same_day_cutoff_time'),
    // Coordinates of `company_address`, resolved ONCE through the Places
    // details path when an admin saves the address. They are the default
    // service origin for every inspector who has not set their own, which is
    // what makes `closest` usable for a single-office workspace with no
    // per-inspector setup at all. NULL = never geocoded (or the lookup failed);
    // `closest` treats that as "this workspace has no anchor", not as (0,0).
    companyLat: real('company_lat'),
    // Both coordinates must be `typeof number` before `closest` anchors anything
    // — a lone lat is no anchor — and 0 is a legitimate longitude, which is why
    // the routing check is a typeof and never truthiness. Written only as a pair,
    // by the company-geocode endpoint.
    companyLng: real('company_lng'),
    companyGeocodedAt: integer('company_geocoded_at', { mode: 'timestamp_ms' }),
    // #275 — quick-insert phrases for repair-request notes, maintained by the
    // tenant. Same shape and storage idiom as `custom_referral_sources` above.
    // NULL = never configured (seeded defaults shown); [] = the tenant removed
    // them all and wants no buttons. Collapsing the two with `?? DEFAULTS` takes
    // away the only off switch, and the defaults look intentional, so nobody
    // notices. Appended at END per the D1 add-column-at-end rule.
    repairQuickPhrases: text('repair_quick_phrases', { mode: 'json' }).$type<string[]>(),
    /**
     * The registered legal entity, as it appears on the licence — distinct
     * from `companyName`, which is the trading brand / DBA.
     *
     * NULLABLE and meant to stay that way. A sole proprietor trading under
     * their own registered name has ONE name and must not be made to type it
     * twice; NULL means "same as companyName" and the fallback lives in
     * BrandingService.getBrand so no call site carries it.
     *
     * Appears ONLY on agreements, signature certificates, the invoice "from"
     * party, and the TCPA disclosure. It is NOT what `{{company_name}}`
     * resolves to. Appended at END per the D1 add-column-at-end rule
     * (tenant_configs is FK-referenced).
     */
    legalName: text('legal_name'),
    /**
     * The last invoice number handed out for this tenant. Default 1000, so the
     * first invoice is **1001**;
     * starting at 1 tells a homebuyer they are this company's first customer.
     *
     * A COUNTER, not a `MAX(invoice_number) + 1` scan. D1 has no interactive
     * transaction, so read-then-write races two concurrent creates onto one
     * number and `uq_invoices_tenant_number` then refuses the second invoice at
     * the point of sale. Allocation is one atomic `UPDATE … RETURNING`.
     * Appended at END per the D1 add-column-at-end rule.
     */
    invoiceSeq: integer('invoice_seq').notNull().default(1000),
    /**
     * Years a rendered report PDF is kept. `0` = indefinite, which is an
     * explicit controller instruction the platform executes rather than an
     * absence of a setting.
     *
     * The default of 7 is a disclosed PLATFORM default and is never presented
     * as a statutory requirement — the "longest statutory period" framing this
     * number used to carry was struck. The wording a customer sees,
     * and the machine-readable taxonomy that keeps the distinction from resting
     * on prose, live in `lib/compliance/report-pdf-retention.ts`.
     *
     * Appended at END per the D1 add-column-at-end rule.
     */
    reportPdfRetentionYears: integer('report_pdf_retention_years').notNull().default(7),
    /**
     * Whether this workspace counts report opens. Default FALSE.
     *
     * The legitimate-interests assessment for report-view counting
     * assigned the interest to the inspection company — a company that could
     * not enable the processing, could not disable it, and could not see that
     * it was happening. A legitimate interest may not be a mask for processing
     * its supposed beneficiary cannot decline, so the assessment did not hold
     * until this column existed.
     *
     * Default false rather than true, and that is the whole point: the
     * defensible starting position is the one where nobody is counted until
     * somebody chose it. Nothing is lost by it — no production row exists.
     *
     * Read by `shouldCountReportView`, which checks it FIRST.
     * Appended at END per the D1 add-column-at-end rule.
     */
    reportViewCountingEnabled: integer('is_report_view_counting_enabled', { mode: 'boolean' })
        .notNull().default(false),
    // Native clients lock their local data after this many days without a
    // successful refresh. Enforced on the device; the server only publishes it.
    // Appended at END per the D1 add-column-at-end rule (tenant_configs is FK-referenced).
    offlineMaxDays: integer('offline_max_days').notNull().default(30),
    // Whether an inspector invited from now on starts able to see every inspection in the company
    // (true) or only the ones assigned to them (false). Read once, when an invite is created, and
    // copied onto that invite; changing it never touches an existing member or invite. Appended at
    // END per the D1 add-column-at-end rule (tenant_configs is FK-referenced).
    newInspectorsViewAll: integer('is_new_inspectors_view_all', { mode: 'boolean' }).notNull().default(true),
};
