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
import type { CpscRecord } from './extract';

export const CPSC_ENDPOINT = 'https://www.saferproducts.gov/RestWebServices/Recall';

/**
 * Largest response body one invocation will JSON.parse. Measured average
 * record size is ~2.8 KB, so this is roughly 90 notices — a month window
 * (~15-50 notices, 40-140 KB) fits, a year window (~800 KB) does not and is
 * split by date instead of parsed. JSON.parse is CPU, and the Workers Free
 * ceiling is 10 ms per invocation: the cap is what keeps parse cost bounded
 * before the adaptive record budget even starts.
 */
export const MAX_PAYLOAD_BYTES = 256 * 1024;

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
 * Fetch a window body as text. The caller checks the byte length BEFORE
 * parsing: an oversized body is split by date and re-fetched smaller, so
 * its parse cost is never paid.
 */
export async function fetchCpscText(
    fetchFn: FetchFn,
    dateField: 'LastPublishDate' | 'RecallDate',
    startMs: number,
    endMs: number,
): Promise<string> {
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
    return response.text();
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
    for (const record of data as Array<Record<string, unknown>>) {
        const valid = record !== null && typeof record === 'object'
            && typeof record.RecallID === 'number' && record.RecallID > 0
            && typeof record.Title === 'string' && record.Title.trim().length > 0
            && !/^error retrieving recalls/i.test(record.Title);
        if (!valid) {
            throw new CpscFetchError(
                'CPSC response contained a malformed or error record; refusing the whole window',
                'shape',
            );
        }
    }
    return data as CpscRecord[];
}
