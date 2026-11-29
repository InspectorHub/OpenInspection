// Erasure decision/summary types + the anonymized report title. Extracted
// verbatim from ./erasure-orchestrator (this file sits on the size ratchet).
// Behavior-preserving: byte-identical moves; the orchestrator re-exports
// the types so existing import sites keep working.

import type { DrizzleD1Database } from 'drizzle-orm/d1';

/**
 * What a report title becomes. Not blank: a reader of the version chain needs
 * to see that a document existed and was deliberately cleared, not wonder
 * whether the field was never filled in.
 */
export const ANONYMIZED_TITLE = 'Inspection Report (details removed)';

/**
 * A single recorded erasure decision (serialized into `decisions_json`).
 *
 * @declarationEmit Exported so the emitted `.d.ts` can NAME it: it surfaces in
 * an `AdminService` member's inferred return type, and a composite project
 * cannot reference an unexported alias there (TS4053).
 */
export interface ErasureDecision {
    table: string;
    action: 'delete' | 'null' | 'erase_in_place' | 'preserve';
    count: number;
    legalBasis?: 'art_17_3_b' | 'art_17_3_e';
    /** Unix-MS integer: signedAt + retentionYears. Present on in-place erasures. */
    retentionExpiry?: number;
    /** Set when this step threw (fail-closed accountability). */
    error?: string;
    /** Set on `preserve` only: why this was kept. */
    holdReason?: string;
}

export interface RunErasureInput {
    tenantId: string;
    subjectEmail: string;
    retentionYears: number;
    requestedBy?: string;
    identityBasis?: string;
}

export interface ErasureSummary {
    /** `held` is NOT a flavour of `refused`: refused means we could not act,
     *  held means we deliberately did not. See `erasure-hold-gate.ts`. */
    status: 'completed' | 'partially_completed' | 'refused' | 'held';
    anonymizedCount: number;
    deletedCount: number;
    retainedCount: number;
    /** Scopes kept because a legal hold covers them — a different ground from
     *  `retainedCount`, which counts rows kept under an Art. 17(3) exemption. */
    preservedCount: number;
    decisions: ErasureDecision[];
    logId: string;
}

// Accept either the D1 drizzle type (prod) or the better-sqlite3 test db.
// Both expose the same query-builder surface used here.
export type AnyDb = DrizzleD1Database<Record<string, unknown>> | { [k: string]: unknown };
