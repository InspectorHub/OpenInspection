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
import { extractSerialScope, type SerialScope } from './serial-scope';

export { extractSerialScope, type SerialScope };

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
