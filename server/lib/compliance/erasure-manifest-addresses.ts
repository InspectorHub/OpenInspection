import type { ErasureRule } from './erasure-manifest';

/**
 * The property-address family: retained under Art. 17(3)(e) (see the
 * reasoning in the block below — the address identifies which property a
 * report describes, and the report is the inspector's defence against a
 * negligence claim). Split out of `./erasure-manifest.ts` for line-count
 * reasons and spread back into `ERASURE_MANIFEST` in file order.
 */
export const PROPERTY_ADDRESS_ERASURE_RULES: ErasureRule[] = [
    // ── the property address family ───────────────────────────────────────────
    // A property address is not automatically non-personal data: on a
    // residential inspection ordered by the buyer or the homeowner it is where a
    // person lives, held against a named client through `inspection_people`.
    // Declaring the family out of scope as "property data" was considered and
    // REJECTED — it was the cheapest way back to green and the one a red gate
    // pushes you toward, which is why it was not ours to decide alone.
    //
    // RETAINED under Art. 17(3)(e) instead: the address identifies which
    // property a report describes, and the report is the inspector's defence
    // against a negligence claim. One entry per column, no wildcard — an auditor
    // reads this file, and a wildcard hides what was actually considered.
    //
    // Retained means FOR A PERIOD. The bound is the tenant's existing
    // `tenant_configs.agreement_retention_years` (default 6, hence 'P6Y'), NOT a
    // second retention column: both windows answer the same question — how long
    // a professional record must survive — for the same tenant under the same
    // state rules and the same E&O cover, and two clocks that start equal drift.
    //
    // ⚠️ NOT YET ENFORCED — deadline 2027-02-01, carried on every rule below as
    // `enforcementStatus: 'pending'` so nothing can read them as implemented.
    // `retention-sweep.ts` reaches `agreement_requests` and `agreement_signers`
    // only; nothing expires an inspection address today, so these rules record a
    // decision no code acts on yet. That gap is the distance between the rule as
    // written and the rule as honoured — NOT a licence to read 'retain' as
    // 'forever', which is the rejected exclusion under another name.
    //
    // Why that date, so the next reader can argue with it rather than inherit
    // it. The sweep is not a patch: `inspections` has no purge marker (the
    // agreement pass keys on `signedAt` + `purged_at IS NULL`, and there is no
    // equivalent here), so an idempotent sweep needs a schema change and a
    // migration first; and nobody has yet chosen which column starts the clock
    // for an inspection. Two quarters covers that work with review, and is short
    // enough to land on someone who still holds the context. It is NOT derived
    // from when the first address actually falls due — that is not computable
    // until the clock column exists, which is precisely why the date has to come
    // from review discipline instead.
    //
    // Two mechanisms keep this honest. The gate refuses any pending rule that is
    // not on its checked-in list, and FAILS outright once the deadline passes.
    // The tripwire in `tests/unit/privacy/erasure-manifest-coverage.spec.ts`
    // fails the day the sweep learns about `inspections`, so this notice cannot
    // outlive its gap either. A DIFFERENT question about the two coordinate columns — whether they are statutory precise geolocation under §1798.140(w), answered NO on the ground that the definition reaches only data derived from a device — is recorded with its trip-wire in `STATUTORY_CLASSIFICATIONS`, in the out-of-scope companion file. It is kept out of `ErasureRule` on purpose: `category` above is our own label and may not be cited as a legal determination, while that entry is one.
    { table: 'inspections', column: 'property_address',  category: 'user.address',  action: 'retain', legalBasis: 'art_17_3_e', retention: 'P6Y', enforcementStatus: 'pending', enforcementDeadline: '2027-02-01' },
    { table: 'inspections', column: 'address_place_id',  category: 'user.address',  action: 'retain', legalBasis: 'art_17_3_e', retention: 'P6Y', enforcementStatus: 'pending', enforcementDeadline: '2027-02-01' },
    { table: 'inspections', column: 'address_street',    category: 'user.address',  action: 'retain', legalBasis: 'art_17_3_e', retention: 'P6Y', enforcementStatus: 'pending', enforcementDeadline: '2027-02-01' },
    { table: 'inspections', column: 'address_city',      category: 'user.address',  action: 'retain', legalBasis: 'art_17_3_e', retention: 'P6Y', enforcementStatus: 'pending', enforcementDeadline: '2027-02-01' },
    { table: 'inspections', column: 'address_state',     category: 'user.address',  action: 'retain', legalBasis: 'art_17_3_e', retention: 'P6Y', enforcementStatus: 'pending', enforcementDeadline: '2027-02-01' },
    { table: 'inspections', column: 'address_zip',       category: 'user.address',  action: 'retain', legalBasis: 'art_17_3_e', retention: 'P6Y', enforcementStatus: 'pending', enforcementDeadline: '2027-02-01' },
    { table: 'inspections', column: 'address_county',    category: 'user.address',  action: 'retain', legalBasis: 'art_17_3_e', retention: 'P6Y', enforcementStatus: 'pending', enforcementDeadline: '2027-02-01' },
    { table: 'inspections', column: 'address_lat',       category: 'user.location', action: 'retain', legalBasis: 'art_17_3_e', retention: 'P6Y', enforcementStatus: 'pending', enforcementDeadline: '2027-02-01' },
    { table: 'inspections', column: 'address_lng',       category: 'user.location', action: 'retain', legalBasis: 'art_17_3_e', retention: 'P6Y', enforcementStatus: 'pending', enforcementDeadline: '2027-02-01' },
    // The booking request the inspection was converted from. Its client_name /
    // client_email / client_phone are already cleared in place above while the
    // ROW survives, so the address is the one part of that record still
    // standing — the same question, answered the same way rather than
    // differently by omission.
    { table: 'inspection_requests', column: 'property_address', category: 'user.address', action: 'retain', legalBasis: 'art_17_3_e', retention: 'P6Y', enforcementStatus: 'pending', enforcementDeadline: '2027-02-01' },
];
