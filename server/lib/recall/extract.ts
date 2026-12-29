/**
 * Turning one CPSC notice into library rows: models, manufacturer aliases,
 * and the serial/manufacture-date scope.
 *
 * ── The structured model field is empty ─────────────────────────────────────
 * Measured on the full corpus (10,144 notices, 11,908 products): every
 * `Products[].Model` is an empty string. The models an inspector needs are
 * in the description prose ("The affected model numbers are GFE26JYMKFFS,
 * …") and occasionally in image captions. So extraction is text parsing,
 * and it is deliberately conservative: a token becomes a model only when
 * the sentence structure names it as one. A missed model downgrades a check
 * to brand-level possible/quiet; an invented model manufactures a recall
 * verdict for equipment the notice never covered. The second failure is
 * worse, so every pattern below is anchored on the word "model" (or a
 * model-table header), never on "looks like a model number" alone.
 *
 * The same conservatism applies to serial scope: only clearly stated
 * ranges, prefixes and manufacture-date windows are parsed. A notice that
 * restricts by serial in a way we cannot parse sets `unparsedSerialScope`,
 * and matching answers possible — it never guesses the boundary.
 */
import {
    equipmentTypesFor, manufacturerAliases, normalizeModel, titleBrandAliases,
    type EquipmentType,
} from './normalize';

/** One CPSC SaferProducts record, as the REST endpoint returns it. */
export interface CpscRecord {
    RecallID: number;
    RecallNumber: string | null;
    RecallDate: string | null;
    LastPublishDate: string | null;
    Title: string;
    Description: string | null;
    URL: string | null;
    ConsumerContact: string | null;
    Products?: Array<{ Name?: string; Model?: string; Type?: string }> | null;
    Manufacturers?: Array<{ Name?: string }> | null;
    Hazards?: Array<{ Name?: string }> | null;
    Remedies?: Array<{ Name?: string }> | null;
    Images?: Array<{ Caption?: string }> | null;
    [key: string]: unknown;
}

export interface ExtractedModel {
    raw: string;
    normalized: string;
    kind: 'exact' | 'prefix';
}

export interface SerialScope {
    /** Inclusive serial ranges, normalized. */
    serialRanges: Array<{ from: string; to: string }>;
    /** Serial opening characters the notice restricts to, normalized. */
    serialPrefixes: string[];
    /** Serial closing characters, when the notice states them ("ends with P"). */
    serialSuffixes: string[];
    /** Manufacture window, ISO dates (YYYY-MM-DD), when clearly stated. */
    manufactureFrom: string | null;
    manufactureTo: string | null;
    /** The notice says all serial numbers are included: no serial restriction. */
    unrestricted: boolean;
    /** The notice restricts by serial in a form we did not parse: possible, never definite. */
    unparsedSerialScope: boolean;
}

export interface ExtractedRecall {
    sourceId: string;
    recallNumber: string | null;
    recallDateMs: number | null;
    title: string;
    hazard: string | null;
    remedy: string | null;
    consumerContact: string | null;
    url: string | null;
    products: Array<{ name: string; type: string; equipmentTypes: EquipmentType[] }>;
    equipmentTypes: EquipmentType[];
    manufacturerNames: string[];
    manufacturerAliases: string[];
    models: ExtractedModel[];
    serialScope: SerialScope;
    /** Slimmed source record for raw_json (see schema comment). */
    raw: Record<string, unknown>;
}

const MODEL_STOPWORDS = new Set([
    'number', 'numbers', 'serial', 'series', 'beginning', 'begins', 'begin',
    'included', 'includes', 'include', 'following', 'located', 'printed',
    'label', 'plate', 'rating', 'nameplate', 'information', 'identification',
    'are', 'is', 'the', 'and', 'with', 'for', 'below', 'above', 'chart',
    'table', 'prefix', 'prefixes', 'range', 'ranges', 'only', 'certain',
]);

/**
 * Is this token a plausible model string in a position the sentence already
 * named as a model? Exact models must carry a digit (a letters-only token
 * in prose is a word until proven otherwise); series/prefix names may be
 * letters-only when they are printed in capitals ("FTVN model series").
 */
function plausibleModel(token: string, kind: 'exact' | 'prefix', minLength = 3): boolean {
    const t = token.replace(/^[("“']+|[)"”'.,;:]+$/g, '');
    if (t.length < minLength || t.length > 24) return false;
    if (!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(t)) return false;
    if (MODEL_STOPWORDS.has(t.toLowerCase())) return false;
    const normalized = normalizeModel(t);
    if (normalized.length < minLength) return false;
    if (/^\d+$/.test(normalized)) {
        // Pure numbers: short ones are counts/widths, 12-digit ones are UPCs,
        // 19xx/20xx are years. A long numeric model (Kenmore-style) survives.
        if (normalized.length < 5 || normalized.length === 12) return false;
        if (/^(19|20)\d\d$/.test(normalized)) return false;
        return true;
    }
    if (/\d/.test(normalized)) return true;
    return kind === 'prefix' && t === t.toUpperCase() && normalized.length >= minLength;
}

function addModel(
    into: Map<string, ExtractedModel>, token: string, kind: 'exact' | 'prefix', minLength = 3,
): void {
    const raw = token.replace(/^[("“']+|[)"”'.,;:]+$/g, '');
    if (!plausibleModel(raw, kind, minLength)) return;
    const normalized = normalizeModel(raw);
    const key = `${kind}:${normalized}`;
    if (!into.has(key)) into.set(key, { raw, normalized, kind });
    // An exact hit supersedes a prefix row for the same string.
    if (kind === 'exact') into.delete(`prefix:${normalized}`);
}

/** Tokens of a list segment ("GFE26JYMKFFS, GNE27EYMKFFS and GNE27JYMNFFS"). */
function addModelList(into: Map<string, ExtractedModel>, segment: string, kind: 'exact' | 'prefix'): void {
    for (const chunk of segment.split(/[,;]|\band\b|\bor\b/i)) {
        const words = chunk.trim().split(/\s+/).filter(Boolean);
        // A chunk is usually one model; table-flattened chunks carry a brand
        // word first ("Café C2S900P"). Take every digit-bearing word, plus a
        // lone word even without a digit (series names in an explicit list).
        if (words.length === 1) addModel(into, words[0], kind);
        else for (const w of words) if (/\d/.test(w)) addModel(into, w, kind);
    }
}

export function extractModels(description: string, captions: string[]): ExtractedModel[] {
    const models = new Map<string, ExtractedModel>();
    const text = description.replace(/\s+/g, ' ');

    // "The affected model numbers are X, Y and Z." / "The models are …" /
    // "model numbers include: …" — an explicit list, read to sentence end.
    for (const m of text.matchAll(/\bmodels?(?:\s+numbers?)?\s+(?:are|include[sd]?|involved)\s*:?\s*([^.]{1,800})/gi)) {
        addModelList(models, m[1], 'exact');
    }
    // "The following model numbers … are included in this recall: <table>".
    // The flattened table interleaves models, UPCs and serial ranges; the one
    // reliable anchor is a model token immediately followed by its 12-digit
    // UPC. Without a UPC column this pattern adds nothing, by design.
    for (const m of text.matchAll(/\bmodel numbers?\b[^:.]{0,120}:\s*([^.]{1,1200})/gi)) {
        const tokens = m[1].split(/\s+/).filter(Boolean);
        let upcAnchored = 0;
        for (let i = 0; i + 1 < tokens.length; i++) {
            if (/^\d{12}$/.test(tokens[i + 1].replace(/\D/g, '')) && tokens[i + 1].replace(/\D/g, '').length === 12) {
                addModel(models, tokens[i], 'exact');
                upcAnchored++;
            }
        }
        // "Brand Model Serial Number GE Profile WPGT9350 WPGT9360 …" — after a
        // Model/Serial header, digit-bearing tokens that are not serial
        // ranges are the models. Only when the header names both columns.
        if (upcAnchored === 0
            && (/\bmodel\b[^:.]{0,40}\bserial\b/i.test(m[0]) || /\bserial\b[^:.]{0,40}\bmodel\b/i.test(m[0]))) {
            for (let i = 0; i < tokens.length; i++) {
                const token = tokens[i];
                if (!/\d/.test(token) || token.includes('-')) continue;
                if (tokens[i - 1] === '-' || tokens[i + 1] === '-') continue;
                addModel(models, token, 'exact');
            }
        }
    }
    // "the following model and serial number ranges: Brand Model Serial
    // Number GE Profile WPGT9350 WPGT9360 … All serial numbers included" —
    // digit-bearing tokens after the header, minus range endpoints.
    for (const m of text.matchAll(/\bmodel and serial number ranges?:\s*([^.]{1,800})/gi)) {
        const tokens = m[1].split(/\s+/).filter(Boolean);
        for (let i = 0; i < tokens.length; i++) {
            const token = tokens[i];
            if (!/\d/.test(token) || token.includes('-')) continue;
            if (tokens[i - 1] === '-' || tokens[i + 1] === '-') continue;
            addModel(models, token, 'exact');
        }
    }
    // "model number X" / "model X" / "with model number X, and UPC …".
    for (const m of text.matchAll(/\bmodel(?:\s+number|\s+no\.?|\s*#)?\s+["“]?([A-Za-z0-9][A-Za-z0-9-]{2,})/gi)) {
        addModel(models, m[1], 'exact');
    }
    // "in the FTVN and TFTN model series" — a series name is a family prefix.
    for (const m of text.matchAll(/\b([A-Z][A-Za-z0-9-]{2,})\s+model series\b/g)) {
        addModel(models, m[1], 'prefix');
    }
    for (const m of text.matchAll(/\bmodel series\s+([A-Z][A-Za-z0-9-]{2,})/g)) {
        addModel(models, m[1], 'prefix');
    }
    for (const m of text.matchAll(/\bin the ([A-Z][A-Za-z0-9-]{2,}) and ([A-Z][A-Za-z0-9-]{2,}) model series\b/g)) {
        addModel(models, m[1], 'prefix');
        addModel(models, m[2], 'prefix');
    }
    // "a model number beginning with PB" / "Model No. begins: <table>".
    for (const m of text.matchAll(/\bmodel numbers?\s+beginning with\s+["“]?([A-Za-z0-9]{2,})/gi)) {
        // The notice itself defines this family, however short ("PB"): the
        // usual 3-character floor would drop exactly the stated prefix.
        addModel(models, m[1], 'prefix', 2);
    }
    for (const m of text.matchAll(/\bmodel (?:no\.?|number) begins?(?: with)?:?\s*([^.]{1,800})/gi)) {
        addModelList(models, m[1], 'prefix');
    }
    // "Model Number Begins With: … GLC4, GLD4, …" prefix lists.
    for (const m of text.matchAll(/\bmodel numbers? begins? with:?\s*([^.]{1,800})/gi)) {
        addModelList(models, m[1], 'prefix');
    }
    // Image captions name the pictured unit: "… Range- Model AEL361DF".
    for (const caption of captions) {
        for (const m of caption.matchAll(/\bmodel[:\s#-]*([A-Za-z0-9][A-Za-z0-9-]{2,})/gi)) {
            addModel(models, m[1], 'exact');
        }
    }
    return [...models.values()].slice(0, 200);
}

const MONTHS: Record<string, number> = {
    january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
    july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

function parseMonthYear(month: string, day: string | undefined, year: string, endOfMonth: boolean): string | null {
    const m = MONTHS[month.toLowerCase()];
    const y = Number(year);
    if (!m || !Number.isInteger(y)) return null;
    const d = day ? Number(day) : (endOfMonth ? new Date(Date.UTC(y, m, 0)).getUTCDate() : 1);
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const MONTH_TOKEN = 'JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUN(?:E)?|JUL(?:Y)?|AUG(?:UST)?|SEP(?:T(?:EMBER)?)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?';

/**
 * A manufacture-date code printed as one token ("01Jan2014", "Jan2014",
 * "2014Jan01"). Notices tabulate these beside the serial ranges, and they
 * mix letters and digits exactly like serial bounds — but they are dates,
 * and treating them as serial bounds excludes every real serial.
 */
function isDateCodeToken(normalized: string): boolean {
    return new RegExp(`^(?:\\d{1,2})?(?:${MONTH_TOKEN})(?:19|20)\\d\\d$`).test(normalized)
        || new RegExp(`^(?:19|20)\\d\\d(?:${MONTH_TOKEN})(?:\\d{1,2})?$`).test(normalized);
}

export function extractSerialScope(description: string): SerialScope {
    const text = description.replace(/\s+/g, ' ');
    const scope: SerialScope = {
        serialRanges: [], serialPrefixes: [], serialSuffixes: [],
        manufactureFrom: null, manufactureTo: null,
        unrestricted: false, unparsedSerialScope: false,
    };

    if (/\ball serial numbers?\s+(?:are\s+)?included\b/i.test(text)) scope.unrestricted = true;

    // Explicit ranges "LT081195Q - LT081286Q". Both ends must mix letters and
    // digits — that is what separates a serial range from "36- and 48-inch"
    // and from a year span. Only read where the surrounding text is about
    // serial numbers, so a model-number span is not taken for a serial span.
    for (const m of text.matchAll(/\b([A-Za-z0-9]{4,})\s*[-–—]\s*([A-Za-z0-9]{4,})\b/g)) {
        const [whole, from, to] = m;
        if (!(/[A-Za-z]/.test(from) && /\d/.test(from) && /[A-Za-z]/.test(to) && /\d/.test(to))) continue;
        const context = text.slice(Math.max(0, (m.index ?? 0) - 240), (m.index ?? 0) + whole.length + 40);
        if (!/serial/i.test(context)) continue;
        const range = { from: normalizeModel(from), to: normalizeModel(to) };
        if (isDateCodeToken(range.from) || isDateCodeToken(range.to)) {
            // A date-code span in serial context: the notice restricts by
            // manufacture date in a form we do not convert to a serial
            // bound, so the scope stays unknown rather than wrong.
            scope.unparsedSerialScope = true;
            continue;
        }
        if (range.from <= range.to && !scope.serialRanges.some((r) => r.from === range.from && r.to === range.to)) {
            scope.serialRanges.push(range);
        }
    }

    // "serial numbers beginning with prefixes LT, MT, RT or ST" /
    // "serial numbers begin with one of the following two letter
    // combinations: DR, FR, …" / "starts with "HS" and ends with "P"".
    const prefixPatterns = [
        /serial numbers?\s+(?:beginning with|begin with|starting with|starts with)\s+(?:prefixes?\s+)?([^.]{1,300})/gi,
        // "serial numbers beginning 0712, 0801, and 0802" (no "with").
        /serial numbers?\s+beginning\s+(?=\d)([^.]{1,200})/gi,
        /serial numbers?[^:.]{0,80}begin with one of the following[^:]{0,60}:\s*([^.]{1,300})/gi,
        /serial number prefixes?\s*(?:are|:)\s*([^.]{1,200})/gi,
    ];
    for (const pattern of prefixPatterns) {
        for (const m of text.matchAll(pattern)) {
            for (const token of m[1].split(/[,;]|\band\b|\bor\b/i)) {
                const t = token.trim().replace(/^["“']|["”']$/g, '').split(/\s+/)[0];
                if (/^[A-Za-z0-9]{1,6}$/.test(t) && t === t.toUpperCase()) {
                    const normalized = normalizeModel(t);
                    if (!scope.serialPrefixes.includes(normalized)) scope.serialPrefixes.push(normalized);
                }
            }
        }
    }
    const startEnd = text.match(
        /serial number that starts with\s+(?:either\s+)?["“]([A-Za-z0-9]+)["”](?:\s+or\s+["“]([A-Za-z0-9]+)["”])?\s+and ends with\s+["“]([A-Za-z0-9]+)["”]/i,
    );
    if (startEnd) {
        for (const raw of [startEnd[1], startEnd[2]]) {
            if (!raw) continue;
            const prefix = normalizeModel(raw);
            if (!scope.serialPrefixes.includes(prefix)) scope.serialPrefixes.push(prefix);
        }
        scope.serialSuffixes.push(normalizeModel(startEnd[3]));
    }

    // "serial numbers beginning as follows are included: Beginning of
    // Serial Number on Rating Label 1001 1002 1003 ..." — the table header
    // is followed by the bare prefix list.
    const beginningList = text.match(
        /beginning of (?:the )?serial number[^0-9]{0,60}((?:\d{3,6}\s+){1,}\d{3,6})/i,
    );
    if (beginningList) {
        for (const token of beginningList[1].split(/\s+/)) {
            if (!scope.serialPrefixes.includes(token)) scope.serialPrefixes.push(token);
        }
    }

    // A summary prefix that the notice then narrows to specific ranges
    // ("beginning with prefixes LT, MT, RT or ST" followed by LT ranges
    // per model) is not sufficient evidence on its own: the ranges decide
    // for that prefix, and because the model association is not parsed,
    // a serial outside them stays possible instead of excluded. Prefixes
    // with no ranges (MT, RT, ST above) keep their plain meaning.
    if (scope.serialRanges.length > 0 && scope.serialPrefixes.length > 0) {
        const covered = scope.serialPrefixes.filter((prefix) =>
            scope.serialRanges.some((r) => r.from.startsWith(prefix) || r.to.startsWith(prefix)));
        if (covered.length > 0) {
            scope.serialPrefixes = scope.serialPrefixes.filter((p) => !covered.includes(p));
            scope.unparsedSerialScope = true;
        }
    }

    // "manufactured from July 2022 through September 2022" /
    // "manufactured between March 19, 2025 and July 24, 2026".
    const window = text.match(
        /\b(?:manufactured|produced)\s+(?:from|between)\s+([A-Za-z]+)\s+(?:(\d{1,2}),?\s+)?(\d{4})\s+(?:through|to|and|until)\s+([A-Za-z]+)\s+(?:(\d{1,2}),?\s+)?(\d{4})/i,
    );
    if (window) {
        scope.manufactureFrom = parseMonthYear(window[1], window[2], window[3], false);
        scope.manufactureTo = parseMonthYear(window[4], window[5], window[6], true);
        if (scope.manufactureFrom && scope.manufactureTo && scope.manufactureFrom > scope.manufactureTo) {
            scope.manufactureFrom = null;
            scope.manufactureTo = null;
        }
    }

    const restrictsBySerial =
        /\bserial numbers?\s+beginning\s+as\s+follows\b/i.test(text)
        || /\bbeginning of (?:the )?serial number\b/i.test(text)
        || /\bonly (?:some|certain) serial\b/i.test(text)
        || /\bserial numbers?\s+(?:listed|below|in the (?:chart|table))\b/i.test(text)
        || /\bspecific serial numbers?\b/i.test(text)
        || /\bserial number ranges?\s+(?:are\s+)?included\b/i.test(text)
        || /\bfollowing models? and serial number ranges?\b/i.test(text);
    if (restrictsBySerial && scope.serialRanges.length === 0 && scope.serialPrefixes.length === 0 && !scope.unrestricted) {
        scope.unparsedSerialScope = true;
    }
    return scope;
}

/** CPSC dates arrive timezone-less ("2026-09-10T00:00:00"); they are calendar dates, read as UTC. */
export function parseCpscDate(raw: string | null | undefined): number | null {
    if (!raw) return null;
    const ms = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw}Z`);
    return Number.isFinite(ms) ? ms : null;
}

function joinNames(items: Array<{ Name?: string }> | null | undefined): string | null {
    const names = (items ?? []).map((i) => i.Name?.trim()).filter((n): n is string => !!n);
    return names.length > 0 ? names.join('; ') : null;
}

/**
 * Extract one notice, or null when it is outside the equipment scope.
 * `raw` keeps the fields a future parser improvement would need and drops
 * the rest (images, injuries, retailers, importers) — roughly a quarter of
 * the bytes, none of them read by matching.
 */
export function extractRecall(record: CpscRecord): ExtractedRecall | null {
    const products = (record.Products ?? []).map((p) => ({
        name: p.Name?.trim() ?? '',
        type: p.Type?.trim() ?? '',
    }));
    const equipmentTypes = equipmentTypesFor(
        record.Title,
        products.flatMap((p) => [p.name, p.type]),
    );
    if (equipmentTypes.length === 0) return null;

    const description = record.Description ?? '';
    const captions = (record.Images ?? []).map((i) => i.Caption ?? '').filter(Boolean);
    const models = extractModels(description, captions);
    // Structured model, if the source ever starts populating it.
    for (const p of record.Products ?? []) {
        const model = p.Model?.trim();
        if (model && plausibleModel(model, 'exact')) {
            const normalized = normalizeModel(model);
            if (!models.some((m) => m.normalized === normalized)) {
                models.push({ raw: model, normalized, kind: 'exact' });
            }
        }
    }

    const manufacturerNames = (record.Manufacturers ?? [])
        .map((m) => m.Name?.trim())
        .filter((n): n is string => !!n);
    const aliases = new Set<string>();
    for (const name of manufacturerNames) for (const a of manufacturerAliases(name)) aliases.add(a);
    for (const a of titleBrandAliases(record.Title)) aliases.add(a);

    const raw: Record<string, unknown> = { ...record };
    for (const key of [
        'Images', 'Injuries', 'Retailers', 'Importers', 'Distributors',
        'Inconjunctions', 'ManufacturerCountries', 'ProductUPCs',
    ]) delete raw[key];

    return {
        sourceId: String(record.RecallID),
        recallNumber: record.RecallNumber?.trim() || null,
        recallDateMs: parseCpscDate(record.RecallDate),
        title: record.Title.trim(),
        hazard: joinNames(record.Hazards),
        remedy: joinNames(record.Remedies),
        consumerContact: record.ConsumerContact?.trim() || null,
        url: record.URL?.trim() || null,
        products: products.map((p) => ({ ...p, equipmentTypes })),
        equipmentTypes,
        manufacturerNames,
        manufacturerAliases: [...aliases],
        models,
        serialScope: extractSerialScope(description),
        raw,
    };
}
