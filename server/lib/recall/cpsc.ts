/**
 * CPSC SaferProducts REST access: URL building, fetching, shape validation.
 *
 * Two measured properties of this API shape everything here:
 *  - Unknown query parameters are silently ignored and the FULL corpus
 *    (~10k notices, ~28 MB) comes back. So the URL is built from a fixed
 *    parameter allowlist, never from caller input, and every response is
 *    size- and count-checked before it is trusted.
 *  - On a provider error it answers HTTP 200 with a one-element array whose
 *    record has RecallID 0 and an error string as its Title. Shape
 *    validation must reject that record, or a bad day at CPSC would be
 *    stored as a recall notice.
 */
import { readBoundedResponseBytes } from '../bounded-response';
import type { CpscRecord } from './extract';

export const CPSC_ENDPOINT = 'https://www.saferproducts.gov/RestWebServices/Recall';

/**
 * Largest response body one invocation will JSON.parse. Measured average
 * record size is ~2.8 KB, so this is roughly 90 notices — a month window
 * (~15-50 notices, 40-140 KB) fits, a year window (~800 KB) does not and is
 * split by date instead of parsed. JSON.parse is CPU, and the Workers Free
 * ceiling is 10 ms per invocation: the cap is what keeps parse cost bounded
 * before the deterministic record caps even start.
 *
 * The unit is UTF-16 code units (`text.length`), not bytes: parse cost
 * scales with the string the parser walks, and the name says which
 * quantity is capped so nobody "fixes" the comparison into a byte count
 * the budget was never measured against.
 */
export const MAX_PAYLOAD_CODE_UNITS = 256 * 1024;

/**
 * A window returning more notices than this is not a window — it is the
 * full corpus leaking through an ignored parameter, or a source-side
 * change. Fail without writing rather than importing it.
 */
const MAX_WINDOW_RECORDS = 2000;

class CpscFetchError extends Error {
    constructor(message: string, readonly kind: 'http' | 'shape' | 'absurd-count' | 'network') {
        super(message);
        this.name = 'CpscFetchError';
    }
}

function isoDate(ms: number): string {
    return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Build a window URL. Only known parameters, ever: `format` plus one date
 * range. `LastPublishDate` for incremental sync (CPSC revises old notices;
 * RecallDate does not move when they do), `RecallDate` for backfill and
 * reconciliation walks.
 */
export function buildCpscUrl(
    dateField: 'LastPublishDate' | 'RecallDate',
    startMs: number,
    endMs: number,
): string {
    const params = new URLSearchParams({
        format: 'json',
        [`${dateField}Start`]: isoDate(startMs),
        [`${dateField}End`]: isoDate(endMs),
    });
    return `${CPSC_ENDPOINT}?${params.toString()}`;
}

export type FetchFn = (url: string) => Promise<Response>;

/**
 * Fetch a window body as text. The caller checks the length BEFORE
 * parsing: an oversized body is split by date and re-fetched smaller, so
 * its parse cost is never paid.
 */
export async function fetchCpscText(
    fetchFn: FetchFn,
    dateField: 'LastPublishDate' | 'RecallDate',
    startMs: number,
    endMs: number,
): Promise<{ text: string; truncated: boolean }> {
    const url = buildCpscUrl(dateField, startMs, endMs);
    let response: Response;
    try {
        response = await fetchFn(url);
    } catch (err) {
        throw new CpscFetchError(
            `CPSC fetch failed: ${err instanceof Error ? err.message : String(err)}`,
            'network',
        );
    }
    if (!response.ok) {
        throw new CpscFetchError(`CPSC fetch returned HTTP ${response.status}`, 'http');
    }
    // Bound the read itself, not just the parse: a body far past the
    // parse cap must not be consumed whole before the caller can split
    // the window. Four bytes per code unit is the UTF-8 worst case, so
    // a body that fits the code-unit cap always fits this byte cap.
    const { bytes, truncated } = await readBoundedResponseBytes(
        response, MAX_PAYLOAD_CODE_UNITS * 4 + 1,
    );
    return { text: new TextDecoder().decode(bytes), truncated };
}

/** A consumed text field: absent, null, or a string — nothing else. */
function isTextField(value: unknown): boolean {
    return value === undefined || value === null || typeof value === 'string';
}

/** A consumed array field: absent, null, or objects with text fields. */
function isObjectArrayField(value: unknown, textFields: string[]): boolean {
    if (value === undefined || value === null) return true;
    if (!Array.isArray(value)) return false;
    return value.every((entry) => entry !== null && typeof entry === 'object'
        && !Array.isArray(entry)
        && textFields.every((field) => isTextField(
            (entry as Record<string, unknown>)[field],
        )));
}

/**
 * Every field extraction consumes, checked at the boundary. A record that
 * passes RecallID/Title but carries Products: [null] or a numeric
 * Description would otherwise throw inside extraction — after earlier
 * records in the window had already committed. Nullable forms the
 * CpscRecord interface allows stay allowed; absent fields stay allowed
 * (extraction treats them as empty).
 */
function isValidRecord(record: unknown): boolean {
    if (record === null || typeof record !== 'object' || Array.isArray(record)) return false;
    const r = record as Record<string, unknown>;
    if (typeof r.RecallID !== 'number' || !Number.isInteger(r.RecallID) || r.RecallID <= 0) {
        return false;
    }
    if (typeof r.Title !== 'string' || r.Title.trim().length === 0) return false;
    if (/^error retrieving recalls/i.test(r.Title)) return false;
    for (const field of [
        'RecallNumber', 'RecallDate', 'LastPublishDate', 'Description',
        'URL', 'ConsumerContact',
    ]) {
        if (!isTextField(r[field])) return false;
    }
    return isObjectArrayField(r.Products, ['Name', 'Model', 'Type'])
        && isObjectArrayField(r.Manufacturers, ['Name'])
        && isObjectArrayField(r.Hazards, ['Name'])
        && isObjectArrayField(r.Remedies, ['Name'])
        && isObjectArrayField(r.Images, ['Caption']);
}

/**
 * Parse and shape-validate a window body. Every record is checked before
 * any is handed to the writer, so a malformed tail cannot leave a
 * half-imported window behind a cursor that then advances past it.
 */
export function parseCpscText(text: string, maxRecords: number = MAX_WINDOW_RECORDS): CpscRecord[] {
    let data: unknown;
    try {
        data = JSON.parse(text);
    } catch {
        throw new CpscFetchError('CPSC response was not valid JSON', 'shape');
    }
    if (!Array.isArray(data)) {
        throw new CpscFetchError('CPSC response was not an array', 'shape');
    }
    if (data.length > maxRecords) {
        throw new CpscFetchError(
            `CPSC window returned ${data.length} records (cap ${maxRecords}); refusing to import`,
            'absurd-count',
        );
    }
    for (const record of data as unknown[]) {
        if (!isValidRecord(record)) {
            throw new CpscFetchError(
                'CPSC response contained a malformed or error record; refusing the whole window',
                'shape',
            );
        }
    }
    return data as CpscRecord[];
}
