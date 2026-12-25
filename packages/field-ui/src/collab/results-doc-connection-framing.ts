/**
 * Framing constants, persistence naming and the lineage-write warning for
 * the results-doc connection (`results-doc-connection.ts`). Split out for
 * line-count reasons; behaviour is unchanged — this module only names
 * values the connection factory reads.
 */

// ─── Constants ────────────────────────────────────────────────────────────────

/** Framing prefix byte for y-protocols/sync messages (mirrors the DO constant). */
export const MSG_SYNC = 0;

/**
 * Framing byte for the restore control frame (a bare signal, no body). The DO
 * sends this after a version restore; on receipt the client drops its local
 * state (Y.Doc + IndexedDB) and resyncs from scratch. The literal `2` is
 * duplicated DO-side in `server/durable-objects/inspection-doc.ts` (MSG_RESTORE)
 * — there is no shared package; keep the two in sync (mirrors the duplicated
 * MSG_SYNC = 0 pattern).
 */
export const MSG_RESTORE = 2;

// ─── Persistence naming ──────────────────────────────────────────────────────────

/**
 * The persistence name for one report's results doc. The host's persistence
 * factory decides what to do with it; the web host uses it verbatim as the
 * IndexedDB database name. The primary report (no `reportId` named) keeps
 * the historical `results-<inspectionId>` name, so existing offline data
 * keeps loading; a named ancillary report gets its own store, or its
 * offline edits would merge into the primary report's document.
 */
export function resultsDocName(inspectionId: string, reportId?: string): string {
    // The double dash separates the report suffix from the inspection id:
    // a single dash would let one inspection's ancillary store collide with
    // another inspection's primary store when ids contain hyphens.
    return reportId ? `results-${inspectionId}--${encodeURIComponent(reportId)}` : 'results-' + inspectionId;
}

/** WebSocket close code the results document uses for "this report is published" (the socket twin of HTTP 409 REPORT_PUBLISHED). */
export const REPORT_PUBLISHED_CLOSE_CODE = 4409;

export { reconnectDelayMs } from './results-doc-backoff';

/** A lineage-store failure never blocks the connection; the guard just loses that one write. */
export function warnLineage(): void {
    console.warn('Results document: the lineage record could not be written on this device.');
}
