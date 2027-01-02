/**
 * Health Canada detail-page parsing: the "Affected products" model table
 * and its serial scope. Split from `health-canada.ts` (index records and
 * extraction) for the size ratchet; `health-canada.ts` re-exports the
 * parser so the sync keeps one import site.
 *
 * Conservatism is the same rule as the index half: a missed model
 * downgrades a check to brand-level possible; an invented model
 * manufactures a recall verdict. A page whose model table cannot be
 * parsed yields no models, so matching can only ever answer
 * possible/quiet for it — never a definite recall.
 */
import { normalizeModel } from './normalize';
import { extractModels, type ExtractedModel } from './extract';
import { extractSerialScope, type SerialScope } from './serial-scope';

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
function hcHtmlToText(html: string): string {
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

export const EMPTY_SCOPE: SerialScope = {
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

