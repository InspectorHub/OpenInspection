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
import { parseManufactureCell } from './health-canada-manufacture';

/** Decode the small entity set detail pages actually use, in one pass:
 * `&amp;lt;` is the literal text `&lt;`, never a second decoding. */
function decodeEntities(text: string): string {
    const named: Record<string, string> = {
        nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
        ndash: '–', mdash: '—', minus: '-', hellip: '…',
        lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
    };
    return text.replace(
        /&(#\d+|#x[0-9a-f]+|nbsp|amp|lt|gt|quot|apos|ndash|mdash|minus|hellip|lsquo|rsquo|ldquo|rdquo);/gi,
        (whole, body: string) => {
            if (body.startsWith('#')) {
                const code = body[1] === 'x' || body[1] === 'X'
                    ? Number.parseInt(body.slice(2), 16)
                    : Number(body.slice(1));
                return Number.isInteger(code) && code >= 0 && code <= 0x10ffff
                    ? String.fromCodePoint(code) : whole;
            }
            return named[body.toLowerCase()] ?? whole;
        },
    );
}

/** HTML to readable text: tags become spaces, scripts/styles drop out. */
function hcHtmlToText(html: string): string {
    return decodeEntities(html
        .replace(/<script\b[^>]*>[\s\S]*?(?:<\/script\s*>|$)/gi, ' ')
        .replace(/<style\b[^>]*>[\s\S]*?(?:<\/style\s*>|$)/gi, ' ')
        .replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
}

interface HcTableRow { cells: string[]; table: number }

/**
 * Every table row on the page, cells as plain text, tagged with the
 * table it came from: a header from one table must never govern the
 * rows of the next, or an unrelated table invents models and ranges.
 */
function tableRows(html: string): HcTableRow[] {
    const tables = [...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table\s*>/gi)]
        .map((m) => m[1]);
    const segments = tables.length > 0 ? tables : [html];
    const rows: HcTableRow[] = [];
    segments.forEach((segment, table) => {
        for (const rowMatch of segment.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
            const cells = [...rowMatch[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]\s*>/gi)]
                .map((cell) => hcHtmlToText(cell[1]));
            if (cells.length > 0) rows.push({ cells, table });
        }
    });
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
    // Serial scope per model row: a range stated for one model must
    // never confirm another. `unrestricted` survives only when every
    // row for the model states no restriction (All / N/A / None).
    const modelScopes = new Map<string, {
        ranges: Array<{ from: string; to: string }>;
        unrestricted: boolean;
        unparsed: boolean;
        sawRow: boolean;
        manufactureWindows: Array<{ from: string; to: string }>;
        manufactureUnparsed: boolean;
        manufactureUnrestricted: boolean;
    }>();
    // A serial restriction on a row naming no plausible model cannot be
    // attributed: it downgrades the whole notice, never a guessed model.
    let unattributableSerial = false;
    let sawSerialColumn = false;
    let sawManufactureColumn = false;

    let header: {
        brand: number; model: number; serial: number; manufacture: number;
    } | null = null;
    let headerTable = -1;
    for (const row of rows) {
        if (row.table !== headerTable) {
            header = null;
            headerTable = row.table;
        }
        const lower = row.cells.map((c) => c.toLowerCase());
        const modelCol = lower.findIndex((c) => /\bmodel\b/.test(c));
        if (modelCol >= 0 && lower.some((c) => /\b(brand|serial|upc|product)\b/.test(c))) {
            header = {
                brand: lower.findIndex((c) => /\bbrand\b/.test(c)),
                model: modelCol,
                serial: lower.findIndex((c) => /\bserial\b/.test(c)),
                manufacture: lower.findIndex((c) =>
                    /manufactur|production date|date of production/.test(c)),
            };
            if (header.serial >= 0) sawSerialColumn = true;
            if (header.manufacture >= 0) sawManufactureColumn = true;
            continue;
        }
        if (!header) continue;
        const modelCell = row.cells[header.model] ?? '';
        const rowModels: string[] = [];
        // A model cell may list several models; split like prose lists.
        for (const token of modelCell.split(/[,;]|\band\b/i)) {
            const raw = token.trim().replace(/^[("“']+|[)"”'.,;:]+$/g, '');
            if (!raw || !plausibleTableModel(raw)) continue;
            const normalized = normalizeModel(raw);
            if (!models.has(normalized)) {
                models.set(normalized, { raw, normalized, kind: 'exact' });
            }
            if (!rowModels.includes(normalized)) rowModels.push(normalized);
        }
        if (header.brand >= 0) {
            const brand = (row.cells[header.brand] ?? '').trim();
            if (brand && brand.length <= 80) brandNames.add(brand);
        }
        if (header.serial < 0 && header.manufacture < 0) continue;
        const serialCell = header.serial >= 0
            ? (row.cells[header.serial] ?? '').trim() : '';
        // Classify the cell: explicit no-restriction, a range, one
        // listed serial, or a shape this parser does not claim to
        // understand. An empty cell states nothing, so it is unparsed
        // for its models rather than unrestricted. No serial column
        // states no serial restriction in the table at all.
        let cell: 'unrestricted' | 'unparsed'
            | { from: string; to: string } = header.serial < 0
            ? 'unrestricted' : 'unparsed';
        if (header.serial >= 0 && /^(all|n\/?a|none|-)$/i.test(serialCell)) {
            cell = 'unrestricted';
        } else if (serialCell) {
            const range = serialCell.match(
                /^([A-Za-z0-9][A-Za-z0-9-]*)\s*(?:to|through|–|—|-)\s*([A-Za-z0-9][A-Za-z0-9-]*)$/i,
            );
            if (range) {
                const from = normalizeModel(range[1]);
                const to = normalizeModel(range[2]);
                if (from && to && from <= to) cell = { from, to };
            } else if (/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(serialCell)) {
                const serial = normalizeModel(serialCell);
                cell = { from: serial, to: serial };
            }
        }
        // The manufacture cell belongs to this row's models only.
        const manufactureCell = header.manufacture >= 0
            ? (row.cells[header.manufacture] ?? '').trim() : '';
        let manufacture: 'none' | 'unrestricted' | 'unparsed'
            | { from: string; to: string } = header.manufacture < 0
            ? 'none' : 'unparsed';
        if (header.manufacture >= 0
            && /^(all|n\/?a|none|-)$/i.test(manufactureCell)) {
            manufacture = 'unrestricted';
        } else if (manufactureCell) {
            const parsed = parseManufactureCell(manufactureCell);
            if (parsed) manufacture = parsed;
        }
        if (rowModels.length === 0) {
            if (cell !== 'unrestricted' || manufacture === 'unparsed'
                || (typeof manufacture === 'object')) {
                unattributableSerial = true;
            }
            continue;
        }
        for (const normalized of rowModels) {
            let scope = modelScopes.get(normalized);
            if (!scope) {
                scope = {
                    ranges: [], unrestricted: true, unparsed: false,
                    sawRow: false, manufactureWindows: [],
                    manufactureUnparsed: false,
                    manufactureUnrestricted: false,
                };
                modelScopes.set(normalized, scope);
            }
            scope.sawRow = true;
            if (manufacture === 'unrestricted') {
                scope.manufactureUnrestricted = true;
            } else if (manufacture === 'unparsed') {
                scope.manufactureUnparsed = true;
            } else if (manufacture !== 'none'
                && !scope.manufactureWindows.some((w) =>
                    w.from === manufacture.from && w.to === manufacture.to)) {
                scope.manufactureWindows.push(manufacture);
            }
            if (cell === 'unrestricted') continue;
            scope.unrestricted = false;
            if (cell === 'unparsed') scope.unparsed = true;
            else if (!scope.ranges.some((r) => r.from === cell.from && r.to === cell.to)) {
                scope.ranges.push(cell);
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
    // Prose outside the tables: a serial restriction stated there
    // ("only serials beginning with 15") beside a serial column is a
    // notice-wide remainder the per-model table cannot attribute, and
    // manufacture windows stated there are not table-cell dates.
    const outsideText = hcHtmlToText(
        html.replace(/<table\b[^>]*>[\s\S]*?<\/table\s*>/gi, ' '),
    );
    const outsideScope = extractSerialScope(outsideText);
    const outsideHasSerial = outsideScope.serialRanges.length > 0
        || outsideScope.serialPrefixes.length > 0
        || (outsideScope.serialPrefixRanges?.length ?? 0) > 0
        || outsideScope.serialSuffixes.length > 0
        || outsideScope.unparsedSerialScope;
    // With a model table, only outside-prose windows are notice-wide;
    // table-cell dates belong to their rows, never the whole notice.
    const manufactureSource = tableModels > 0 ? outsideScope : proseScope;
    const manufacture = {
        manufactureFrom: manufactureSource.manufactureFrom,
        manufactureTo: manufactureSource.manufactureTo,
        ...(manufactureSource.manufactureWindows
            ? { manufactureWindows: manufactureSource.manufactureWindows } : {}),
        ...(manufactureSource.statedManufactureWindowCount
            ? {
                statedManufactureWindowCount:
                    manufactureSource.statedManufactureWindowCount,
            } : {}),
    };
    // When the table supplied the models and a serial column, the column
    // is the serial authority, kept per model: prose extraction over the
    // flattened page would read the table headers themselves as an
    // unparsed restriction. Without a serial column the prose serial
    // scope is the only statement there is, so it is kept whole —
    // dropping it would call a prose-restricted notice unrestricted.
    let serialScope: SerialScope;
    if (models.size === 0) {
        serialScope = { ...EMPTY_SCOPE, unparsedSerialScope: true };
    } else if (tableModels > 0 && sawSerialColumn) {
        const perModel: NonNullable<SerialScope['modelSerialScopes']> = {};
        const unionRanges: Array<{ from: string; to: string }> = [];
        for (const [normalized, scope] of modelScopes) {
            perModel[normalized] = {
                ranges: scope.ranges,
                unrestricted: scope.unrestricted && !scope.unparsed,
                unparsed: scope.unparsed,
                ...(!scope.manufactureUnrestricted
                    && scope.manufactureWindows.length > 0
                    ? { manufactureWindows: scope.manufactureWindows } : {}),
                ...(scope.manufactureUnparsed && !scope.manufactureUnrestricted
                    ? { manufactureUnparsed: true } : {}),
            };
            for (const range of scope.ranges) {
                if (!unionRanges.some((r) => r.from === range.from && r.to === range.to)) {
                    unionRanges.push(range);
                }
            }
        }
        // A table model with no serial row at all (its rows sat under a
        // header without a serial column) states nothing: unparsed.
        for (const normalized of models.keys()) {
            if (!perModel[normalized]) {
                perModel[normalized] = { ranges: [], unrestricted: false, unparsed: true };
            }
        }
        serialScope = {
            serialRanges: unionRanges,
            serialPrefixes: [],
            serialSuffixes: [],
            ...manufacture,
            modelSerialScopes: perModel,
            unrestricted: Object.values(perModel).every((s) => s.unrestricted)
                && !outsideHasSerial,
            unparsedSerialScope: unattributableSerial || outsideHasSerial,
        };
    } else if (tableModels > 0) {
        const proseHasSerial = proseScope.serialRanges.length > 0
            || proseScope.serialPrefixes.length > 0
            || (proseScope.serialPrefixRanges?.length ?? 0) > 0
            || proseScope.serialSuffixes.length > 0;
        // Per-model manufacture windows attach only when no prose
        // serial restriction would be bypassed by the per-model
        // serial verdict; otherwise the table restriction stays
        // undecidable rather than dropped.
        const perModelManufacture: NonNullable<
            SerialScope['modelSerialScopes']> = {};
        if (sawManufactureColumn && !proseHasSerial
            && !proseScope.unparsedSerialScope) {
            for (const normalized of models.keys()) {
                const scope = modelScopes.get(normalized);
                perModelManufacture[normalized] = {
                    ranges: [], unrestricted: true, unparsed: false,
                    ...(scope && !scope.manufactureUnrestricted
                        && scope.manufactureWindows.length > 0
                        ? { manufactureWindows: scope.manufactureWindows }
                        : {}),
                    ...(!scope || (scope.manufactureUnparsed
                        && !scope.manufactureUnrestricted)
                        ? { manufactureUnparsed: true } : {}),
                };
            }
        }
        serialScope = {
            serialRanges: proseScope.serialRanges,
            serialPrefixes: proseScope.serialPrefixes,
            ...(proseScope.serialPrefixRanges
                ? { serialPrefixRanges: proseScope.serialPrefixRanges } : {}),
            serialSuffixes: proseScope.serialSuffixes,
            ...manufacture,
            ...(Object.keys(perModelManufacture).length > 0
                ? { modelSerialScopes: perModelManufacture } : {}),
            unrestricted: proseScope.unrestricted
                || (!proseHasSerial && !proseScope.unparsedSerialScope),
            unparsedSerialScope: proseScope.unparsedSerialScope
                || unattributableSerial
                || (sawManufactureColumn
                    && Object.keys(perModelManufacture).length === 0),
        };
    } else {
        serialScope = proseScope;
    }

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

