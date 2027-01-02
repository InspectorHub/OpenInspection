/**
 * Health Canada recall source: open-data filtering and detail-page parsing.
 *
 * ── Why this source is shaped differently from CPSC ─────────────────────────
 * CPSC publishes structured records; Health Canada's open data (the
 * "Recalls and Safety Alerts" dataset, daily, no key, Open Government
 * Licence – Canada) carries only ten fields — NID, Title, URL, Organization,
 * Product, Issue, "What you should do", Category, Recall class, Last
 * updated, Archived. There is no structured brand/model/serial. The models
 * live on each notice's detail page, in an "Affected products" table
 * (Brand Name / Model Number / UPC, or Model Number + Serial Numbers).
 * So ingestion is two steps: filter the open-data index to consumer-product
 * equipment notices, then fetch each candidate's detail page and parse its
 * model table. The sync chunking lives in `health-canada-sync.ts`; this
 * file is the pure half — index records in, extracted notices out — so the
 * whole path is fixture-testable without the network.
 *
 * ── Conservatism ────────────────────────────────────────────────────────────
 * The same rule as CPSC extraction: a missed model downgrades a check to
 * brand-level possible; an invented model manufactures a recall verdict.
 * A notice whose detail page cannot be fetched or whose model table cannot
 * be parsed is stored with NO models, so matching can only ever answer
 * possible/quiet for it — never a definite recall. Serial scope follows the
 * same rule: a serial column we cannot parse sets `unparsedSerialScope`.
 *
 * ── Licence ─────────────────────────────────────────────────────────────────
 * Open Government Licence – Canada: commercial use allowed, attribution
 * required. `HEALTH_CANADA_ATTRIBUTION` is the sentence surfaces show
 * wherever Health Canada notices appear.
 */
import {
    equipmentTypesFor, manufacturerAliases, normalizeModel, titleBrandAliases,
    type EquipmentType,
} from './normalize';
import { extractModels, type ExtractedModel, type ExtractedRecall } from './extract';
import { extractSerialScope, type SerialScope } from './serial-scope';

export const HEALTH_CANADA_SOURCE = 'health_canada' as const;

/** Daily open-data index (English). No key, no registration. */
export const HEALTH_CANADA_OPEN_DATA_URL =
    'https://recalls-rappels.canada.ca/sites/default/files/opendata-donneesouvertes/HCRSAMOpenData.json';

/** OGL–Canada attribution, shown wherever Health Canada notices surface. */
export const HEALTH_CANADA_ATTRIBUTION =
    'Contains information licensed under the Open Government Licence – Canada (Health Canada recalls and safety alerts).';

/**
 * The site answers plain script user agents with HTTP 418; a browser-shaped
 * UA is the documented workaround. Identification stays honest in the
 * product token — this is a daily incremental reader, not a scraper fleet.
 */
export const HEALTH_CANADA_USER_AGENT =
    'Mozilla/5.0 (compatible; OpenInspectionRecallSync/1.0; +https://inspectorhub.io)';

/** One open-data index record, normalized from the dataset's field names. */
export interface HcIndexRecord {
    /** Dataset row id. */
    nid: string;
    title: string;
    /** Canonical detail-page URL. */
    url: string;
    organization: string;
    product: string;
    issue: string;
    whatYouShouldDo: string;
    category: string;
    recallClass: string;
    /** "Last updated" as published (date or datetime text). */
    lastUpdated: string;
    archived: boolean;
}

function textField(record: Record<string, unknown>, names: string[]): string {
    for (const name of names) {
        const value = record[name];
        if (typeof value === 'string') return value.trim();
        if (typeof value === 'number') return String(value);
    }
    return '';
}

/** Normalize one raw open-data record; null when it lacks title or URL. */
export function normalizeHcIndexRecord(raw: unknown): HcIndexRecord | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const r = raw as Record<string, unknown>;
    const title = textField(r, ['Title', 'title']);
    const url = textField(r, ['URL', 'Url', 'url']);
    if (!title || !url) return null;
    const archivedRaw = r.Archived ?? r.archived;
    return {
        nid: textField(r, ['NID', 'Nid', 'nid', 'ID', 'id']),
        title,
        url,
        organization: textField(r, ['Organization', 'Organisation', 'organization']),
        product: textField(r, ['Product', 'product']),
        issue: textField(r, ['Issue', 'issue']),
        whatYouShouldDo: textField(r, ['What you should do', 'WhatYouShouldDo', 'whatYouShouldDo']),
        category: textField(r, ['Category', 'category']),
        recallClass: textField(r, ['Recall class', 'RecallClass', 'recallClass']),
        lastUpdated: textField(r, ['Last updated', 'LastUpdated', 'lastUpdated']),
        archived: archivedRaw === true || archivedRaw === 1
            || (typeof archivedRaw === 'string' && /^(1|true|yes)$/i.test(archivedRaw.trim())),
    };
}

/** Equipment categories this notice belongs to, or [] when out of scope. */
export function hcEquipmentTypes(record: HcIndexRecord): EquipmentType[] {
    return equipmentTypesFor(record.title, [record.product, record.category]);
}

/**
 * Is this index record a candidate for the library? Consumer-product-safety
 * notices only (the dataset also carries food, vehicles and drugs), not
 * archived, and inside the equipment scope the library covers — the same
 * category filter CPSC notices pass, so both sources answer for the same
 * equipment.
 */
export function isHcCandidate(record: HcIndexRecord): boolean {
    if (record.archived) return false;
    if (!/consumer product/i.test(record.organization)) return false;
    return hcEquipmentTypes(record).length > 0;
}

/** The public identification number (RA-xxxxx) when the record carries one. */
export function hcRecallNumber(record: HcIndexRecord): string | null {
    const match = `${record.url} ${record.title} ${record.product}`
        .match(/\bRA-\d{4,}\b/i);
    return match ? match[0].toUpperCase() : null;
}

/** Stable source id: the RA number when present, else the dataset NID. */
export function hcSourceId(record: HcIndexRecord): string {
    return hcRecallNumber(record) ?? (record.nid || record.url);
}

/** "Last updated" as epoch ms; date-only values read as UTC calendar dates. */
export function parseHcDate(raw: string): number | null {
    if (!raw) return null;
    const ms = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw}Z`);
    return Number.isFinite(ms) ? ms : null;
}

/**
 * Scan complete top-level objects out of a slice of the open-data JSON
 * array. The full index is tens of thousands of records — far beyond one
 * invocation's CPU budget to parse — so the sync reads it in byte-range
 * slices and this scanner extracts the objects that complete inside a
 * slice, reporting how many leading characters it consumed. The caller
 * carries the unconsumed tail into the next slice; an object split across
 * slices is parsed whole, never in halves. String contents (braces,
 * escapes) are tracked so a `}` inside a title cannot end an object early.
 */
export function scanHcIndexObjects(text: string): { records: unknown[]; consumed: number } {
    const records: unknown[] = [];
    let i = 0;
    let consumed = 0;
    while (i < text.length) {
        const ch = text[i];
        if (ch === '[' || ch === ']' || ch === ',' || /\s/.test(ch)) { i++; consumed = i; continue; }
        if (ch !== '{') break;
        let depth = 0;
        let inString = false;
        let escaped = false;
        let j = i;
        for (; j < text.length; j++) {
            const c = text[j];
            if (inString) {
                if (escaped) escaped = false;
                else if (c === '\\') escaped = true;
                else if (c === '"') inString = false;
                continue;
            }
            if (c === '"') inString = true;
            else if (c === '{' || c === '[') depth++;
            else if (c === '}' || c === ']') {
                depth--;
                if (depth === 0) { j++; break; }
            }
        }
        if (depth !== 0) break; // incomplete object: the tail carries over
        try {
            records.push(JSON.parse(text.slice(i, j)) as unknown);
        } catch {
            // A malformed object is skipped, not fatal: one bad row must not
            // block the whole index. It is consumed either way so the scan
            // cannot wedge on it.
        }
        i = j;
        consumed = i;
    }
    return { records, consumed };
}

/** Decode the small entity set detail pages actually use. */
function decodeEntities(text: string): string {
    return text
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#0?39;|&apos;/gi, "'")
        .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)));
}

/** HTML to readable text: tags become spaces, scripts/styles drop out. */
export function hcHtmlToText(html: string): string {
    return decodeEntities(html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
}

interface HcTableRow { cells: string[] }

/** Every table row on the page, cells as plain text. */
function tableRows(html: string): HcTableRow[] {
    const rows: HcTableRow[] = [];
    for (const rowMatch of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
        const cells = [...rowMatch[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)]
            .map((cell) => hcHtmlToText(cell[1]));
        if (cells.length > 0) rows.push({ cells });
    }
    return rows;
}

/**
 * A token from a model column: digit-bearing, not a 12-digit UPC, not a
 * year. The column header already named it a model; this only refuses the
 * shapes that are certainly something else.
 */
function plausibleTableModel(token: string): boolean {
    const normalized = normalizeModel(token);
    if (normalized.length < 3 || normalized.length > 24) return false;
    if (!/\d/.test(normalized)) return false;
    if (/^\d{12}$/.test(normalized)) return false;
    if (/^(19|20)\d\d$/.test(normalized)) return false;
    return true;
}

export interface HcDetailParse {
    /** True when a model table (or explicit model prose) yielded models. */
    parseOk: boolean;
    models: ExtractedModel[];
    /** Brand names from the table's brand column, verbatim. */
    brandNames: string[];
    serialScope: SerialScope;
    /** The page says this is a joint recall with the U.S. CPSC. */
    jointWithCpsc: boolean;
    /** Identification number (RA-xxxxx) printed on the page, when present. */
    recallNumber: string | null;
    /** Page text, for prose extraction and the stored raw record. */
    text: string;
}

const EMPTY_SCOPE: SerialScope = {
    serialRanges: [], serialPrefixes: [], serialSuffixes: [],
    manufactureFrom: null, manufactureTo: null,
    unrestricted: false, unparsedSerialScope: false,
};

/**
 * Parse one detail page. The model table is the primary source: a header
 * row naming a model column, with brand/serial/UPC columns read by header
 * position. Serial cells become exact ranges (a listed serial) or
 * from–to ranges; a serial cell in any other shape marks the scope
 * unparsed rather than guessing. Without a usable table, explicit model
 * prose ("model numbers are …") is the fallback — the same anchored
 * extraction CPSC descriptions get. No table and no prose: parseOk false,
 * no models, and the notice can only ever match at brand level.
 */
export function parseHcDetailHtml(html: string): HcDetailParse {
    const text = hcHtmlToText(html);
    const jointWithCpsc = /joint recall/i.test(text)
        || /u\.?s\.? consumer product safety commission/i.test(text);
    const rows = tableRows(html);

    const models = new Map<string, ExtractedModel>();
    const brandNames = new Set<string>();
    const serialRanges: Array<{ from: string; to: string }> = [];
    let serialUnparsed = false;
    let sawSerialColumn = false;

    let header: { brand: number; model: number; serial: number } | null = null;
    for (const row of rows) {
        const lower = row.cells.map((c) => c.toLowerCase());
        const modelCol = lower.findIndex((c) => /\bmodel\b/.test(c));
        if (modelCol >= 0 && lower.some((c) => /\b(brand|serial|upc|product)\b/.test(c))) {
            header = {
                brand: lower.findIndex((c) => /\bbrand\b/.test(c)),
                model: modelCol,
                serial: lower.findIndex((c) => /\bserial\b/.test(c)),
            };
            if (header.serial >= 0) sawSerialColumn = true;
            continue;
        }
        if (!header) continue;
        const modelCell = row.cells[header.model] ?? '';
        // A model cell may list several models; split like prose lists.
        for (const token of modelCell.split(/[,;]|\band\b/i)) {
            const raw = token.trim().replace(/^[("“']+|[)"”'.,;:]+$/g, '');
            if (!raw || !plausibleTableModel(raw)) continue;
            const normalized = normalizeModel(raw);
            if (!models.has(normalized)) {
                models.set(normalized, { raw, normalized, kind: 'exact' });
            }
        }
        if (header.brand >= 0) {
            const brand = (row.cells[header.brand] ?? '').trim();
            if (brand && brand.length <= 80) brandNames.add(brand);
        }
        if (header.serial >= 0) {
            const serialCell = (row.cells[header.serial] ?? '').trim();
            if (serialCell && !/^(all|n\/?a|none|-)$/i.test(serialCell)) {
                const range = serialCell.match(
                    /^([A-Za-z0-9][A-Za-z0-9-]*)\s*(?:to|through|–|—|-)\s*([A-Za-z0-9][A-Za-z0-9-]*)$/i,
                );
                if (range) {
                    const from = normalizeModel(range[1]);
                    const to = normalizeModel(range[2]);
                    if (from && to && from <= to) serialRanges.push({ from, to });
                    else serialUnparsed = true;
                } else if (/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(serialCell)) {
                    const serial = normalizeModel(serialCell);
                    serialRanges.push({ from: serial, to: serial });
                } else {
                    // A list, a prefix statement, prose — shapes this parser
                    // does not claim to understand.
                    serialUnparsed = true;
                }
            }
        }
    }

    const tableModels = models.size;
    if (models.size === 0) {
        for (const model of extractModels(text, [])) {
            models.set(model.normalized, model);
        }
    }

    const proseScope = extractSerialScope(text);
    // When the table supplied the models, its serial column is the serial
    // authority: prose extraction over the flattened page would read the
    // table headers themselves as an unparsed restriction and downgrade
    // every table notice to possible. Manufacture windows still come from
    // prose; serial ranges come from the column alone.
    const serialScope: SerialScope = models.size === 0
        ? { ...EMPTY_SCOPE, unparsedSerialScope: true }
        : tableModels > 0
            ? {
                serialRanges,
                serialPrefixes: [],
                serialSuffixes: [],
                manufactureFrom: proseScope.manufactureFrom,
                manufactureTo: proseScope.manufactureTo,
                ...(proseScope.manufactureWindows
                    ? { manufactureWindows: proseScope.manufactureWindows } : {}),
                ...(proseScope.statedManufactureWindowCount
                    ? {
                        statedManufactureWindowCount:
                            proseScope.statedManufactureWindowCount,
                    } : {}),
                unrestricted: !sawSerialColumn,
                unparsedSerialScope: serialUnparsed
                    || (sawSerialColumn && serialRanges.length === 0),
            }
            : proseScope;

    const raMatch = text.match(/\bRA-\d{4,}\b/i);
    return {
        parseOk: models.size > 0,
        recallNumber: raMatch ? raMatch[0].toUpperCase() : null,
        models: [...models.values()].slice(0, 200),
        brandNames: [...brandNames],
        serialScope,
        jointWithCpsc,
        text,
    };
}

/**
 * One index record (+ its parsed detail page, when fetched) as a library
 * notice. `detail` null means the page was not fetched or failed: the
 * notice is still stored — brand/title matching can raise it as possible —
 * but with no models it can never produce a definite recall.
 */
export function extractHealthCanada(
    record: HcIndexRecord,
    detail: HcDetailParse | null,
): ExtractedRecall {
    const equipmentTypes = hcEquipmentTypes(record);
    const manufacturerNames = detail?.brandNames ?? [];
    const aliases = new Set<string>();
    for (const name of manufacturerNames) {
        for (const alias of manufacturerAliases(name)) aliases.add(alias);
    }
    for (const alias of titleBrandAliases(record.title)) aliases.add(alias);

    return {
        // The dataset NID is the stable id: the RA number often appears
        // only on the detail page, so keying rows by it would mint a
        // second row the first time a detail fetch succeeds after failing.
        sourceId: record.nid || hcSourceId(record),
        recallNumber: detail?.recallNumber ?? hcRecallNumber(record),
        recallDateMs: parseHcDate(record.lastUpdated),
        title: record.title,
        hazard: record.issue || null,
        remedy: record.whatYouShouldDo || null,
        consumerContact: null,
        url: record.url,
        products: [{
            name: record.product || record.title,
            type: record.category,
            equipmentTypes,
        }],
        equipmentTypes,
        manufacturerNames,
        manufacturerAliases: [...aliases],
        models: detail?.parseOk ? detail.models : [],
        serialScope: detail?.parseOk
            ? detail.serialScope
            : { ...EMPTY_SCOPE, unparsedSerialScope: true },
        raw: {
            nid: record.nid,
            organization: record.organization,
            product: record.product,
            category: record.category,
            recallClass: record.recallClass,
            lastUpdated: record.lastUpdated,
            detailParsed: detail?.parseOk ?? false,
            jointWithCpsc: detail?.jointWithCpsc ?? false,
            attribution: HEALTH_CANADA_ATTRIBUTION,
        },
    };
}
