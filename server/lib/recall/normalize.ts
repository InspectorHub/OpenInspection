/**
 * Nameplate/recall string normalization and the equipment-category filter.
 *
 * Pure functions, no I/O: the sync service, the seed generator and the
 * matching endpoint all read these, so a model normalized at seed time is
 * normalized identically at check time. That identity is the whole point of
 * keeping them in one module — a second implementation in the generator
 * script would drift and silently un-match seeded rows.
 */

/**
 * Model normalization: uppercase, separators stripped, suffix kept.
 * "JP3030-DJ4BB", "jp3030 dj4bb" and "JP3030DJ4BB" are one model; the
 * trailing letters are colour/finish codes on many brands and are NOT
 * stripped, because notices name them and stripping would widen an exact
 * hit to models the notice never listed.
 */
export function normalizeModel(raw: string): string {
    return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Serial normalization, same rule as models: case and separators are not identity. */
export function normalizeSerial(raw: string): string {
    return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

const CORPORATE_SUFFIXES = new Set([
    'inc', 'llc', 'ltd', 'limited', 'corp', 'corporation', 'company', 'co',
    'gmbh', 'bv', 'sa', 'srl', 'plc', 'lp', 'llp', 'industries', 'group',
    'holdings', 'international', 'usa', 'america', 'americas', 'north',
]);

/**
 * Brand aliases that token rules cannot derive: the nameplate spelling and
 * the notice spelling share no leading token. Applied to both sides (stored
 * manufacturer aliases and the checked brand), so either spelling matches.
 */
const BRAND_CANONICAL: Record<string, string> = {
    generalelectric: 'ge',
    geappliances: 'ge',
    geappliance: 'ge',
    aosmith: 'aosmith',
    whirlpoolcorporation: 'whirlpool',
    electroluxhomeproducts: 'electrolux',
    lgappliances: 'lg',
    lgelectronics: 'lg',
    samsungelectronics: 'samsung',
    boschhomeappliances: 'bosch',
    bshhomeappliances: 'bsh',
    daikincomforttechnologies: 'daikin',
    carrierglobal: 'carrier',
    tranetechnologies: 'trane',
    lennoxinternational: 'lennox',
    rheemmanufacturing: 'rheem',
    bradfordwhitecorporation: 'bradfordwhite',
    goodmanmanufacturing: 'goodman',
    yorkinternational: 'york',
    frigidairehomeproducts: 'frigidaire',
};

function brandTokens(raw: string): string[] {
    return raw
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/&/g, ' and ')
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length > 0);
}

function canonicalBrand(joined: string): string {
    // Own-property only: a brand normalizing to "constructor" must not
    // resolve to the inherited Object constructor.
    return Object.hasOwn(BRAND_CANONICAL, joined) ? BRAND_CANONICAL[joined] : joined;
}

/**
 * Normalize a brand as typed from a nameplate ("A. O. Smith", "GE",
 * "General Electric") to the alias form stored in recall_manufacturers.
 */
export function normalizeBrand(raw: string): string {
    const tokens = brandTokens(raw).filter((t) => !CORPORATE_SUFFIXES.has(t));
    return canonicalBrand(tokens.join(''));
}

/**
 * Manufacturer aliases for one published manufacturer name.
 *
 * A notice says "GE Appliances, a Haier Company, of Louisville, Kentucky";
 * a nameplate says "GE". No single normalized form bridges that, so several
 * aliases are stored: the full name with corporate suffixes and the
 * ", of <place>" tail removed, its first token, and its first two tokens.
 * Leading-token aliases can collide across unrelated companies ("American"
 * …), which is why a brand-only hit is only ever a possible/quiet tier —
 * never a recall verdict on its own.
 */
const ACRONYM_STOPWORDS = new Set(['hvac', 'usa', 'inc', 'llc', 'ltd', 'co', 'dba', 'cpsc']);

/** All-caps brand acronyms in a name ("NTI", "HTP", "GE") — often the only brand a plate shows. */
function acronymAliases(text: string): string[] {
    const out: string[] = [];
    for (const m of text.matchAll(/\b[A-Z][A-Z0-9]{1,7}\b/g)) {
        const alias = canonicalBrand(m[0].toLowerCase());
        if (!ACRONYM_STOPWORDS.has(alias) && alias.length >= 2) out.push(alias);
    }
    return out;
}

export function manufacturerAliases(publishedName: string): string[] {
    // Drop the ", of <city, state>" tail: it is not what a nameplate prints.
    // A "d/b/a" trading name, though, usually IS the consumer brand
    // ("Haier US Appliance Solutions Inc., d/b/a GE Appliances"), so both
    // sides of it contribute aliases.
    const withoutPlace = publishedName.split(/,\s*of\s+/i)[0];
    const parts = withoutPlace.split(/\bd\/?b\/?a\b/i);
    const head = parts[0];
    const tokens = brandTokens(head).filter((t) => !CORPORATE_SUFFIXES.has(t));
    if (tokens.length === 0) return [];
    const aliases = new Set<string>();
    aliases.add(canonicalBrand(tokens.join('')));
    aliases.add(canonicalBrand(tokens[0]));
    if (tokens.length > 1) aliases.add(canonicalBrand(tokens.slice(0, 2).join('')));
    // "GE Appliances, a Haier Company" — the parent after ", a" is a brand an
    // inspector may read off a newer plate. Keep its first token too.
    for (const part of parts.slice(1)) {
        const trading = brandTokens(part).filter((t) => !CORPORATE_SUFFIXES.has(t));
        if (trading.length > 0) {
            aliases.add(canonicalBrand(trading[0]));
            aliases.add(canonicalBrand(trading.join('')));
        }
    }
    for (const alias of acronymAliases(publishedName)) aliases.add(alias);
    const parent = publishedName.match(/,\s*an?\s+([A-Za-z0-9& ]+?)(?:\s+company)?(?:,|$)/i);
    if (parent) {
        const parentTokens = brandTokens(parent[1]).filter((t) => !CORPORATE_SUFFIXES.has(t));
        if (parentTokens.length > 0) aliases.add(canonicalBrand(parentTokens[0]));
    }
    return [...aliases].filter((a) => a.length >= 2);
}

/**
 * Brand aliases from a notice title's leading brand phrase
 * ("Friedrich Air Conditioning Recalls …", "GE Appliances … Recalls …").
 * The manufacturer field sometimes names an importer or a parent the
 * nameplate never shows; the title leads with the consumer brand.
 */
const TITLE_PHRASE_DROP_TOKENS = new Set([
    'the', 'and', 'cpsc', 'announce', 'announces', 'expands', 'voluntary',
]);

const TITLE_PHRASE_STOPWORDS = new Set([
    'cpsc', 'gas', 'electric', 'dual', 'free', 'portable', 'tankless', 'air',
    'microwave', 'dishwasher', 'ceramic', 'commercial', 'multifunction',
    'furnaces', 'ovens', 'ranges', 'food', 'expandable', 'upflow', 'combi',
    'valves', 'temperature', 'combination', 'professional', 'wall',
]);

export function titleBrandAliases(title: string): string[] {
    const acronyms = acronymAliases(title.split(/\bRecalls?\b|\bRecalled\b/i)[0]);
    const aliases = new Set<string>(acronyms);
    const addPhrase = (phrase: string, maxTokens: number) => {
        const tokens = brandTokens(phrase)
            .filter((t) => !CORPORATE_SUFFIXES.has(t) && !TITLE_PHRASE_DROP_TOKENS.has(t));
        if (tokens.length === 0 || tokens.length > maxTokens) return;
        // A phrase leading with equipment or a generic adjective ("Gas
        // Ranges Recalled by Amana", "Tankless Water Heaters Recalled
        // ...") names the product, not a brand; the by-phrase below is
        // where that notice's brand lives.
        if (TITLE_PHRASE_STOPWORDS.has(tokens[0])) return;
        aliases.add(canonicalBrand(tokens[0]));
        if (tokens.length > 1) aliases.add(canonicalBrand(tokens.slice(0, 2).join('')));
        aliases.add(canonicalBrand(tokens.join('')));
    };
    // Active ("GE Appliances Recalls ..."), passive ("Kenmore Elite
    // Ranges Recalled by Electrolux ...") and announcement ("CPSC, Maytag
    // Corp. Announce Recall of ...", "Haier America Expands Recall of
    // ...") titles all lead with the consumer brand once the announcement
    // words are dropped; the passive form is sometimes the only brand
    // source a notice has, so it must not be skipped.
    const leading = title.match(/^(.{2,60}?)\s+(?:Recalls?|Recalled)\b/i);
    if (leading) addPhrase(leading[1], 5);
    // Passive titles also name the recalling firm: "Recalled by
    // Electrolux" / "Recalled by Watts Regulator Due to ...".
    const by = title.match(/\bRecalled by\s+(.+?)(?:\s+Due\b|;|$)/i);
    if (by) addPhrase(by[1], 4);
    return [...aliases].filter((a) => a.length >= 2);
}

/** Equipment categories the library covers: major appliances, HVAC, water heating. */
export type EquipmentType =
    | 'refrigerator' | 'freezer' | 'dishwasher' | 'washer' | 'dryer'
    | 'range' | 'oven' | 'microwave' | 'water_heater'
    | 'furnace' | 'boiler' | 'air_conditioner' | 'heat_pump';

/**
 * Category keyword rules, matched against title + product name/type.
 *
 * Deliberately narrow, and the exclusions are the load-bearing half: the
 * corpus is mostly toys, clothing and small countertop goods, and a bare
 * keyword sweep pulls in refrigerator magnets, hair dryers, pressure
 * washers and toaster ovens. Out of scope by decision (not oversight):
 * generators, dehumidifiers, space/portable heaters, grills, range hoods —
 * the library covers the equipment an inspection report already records.
 * A notice matching no category is not stored at all.
 */
const CATEGORY_RULES: ReadonlyArray<readonly [EquipmentType, RegExp]> = [
    ['refrigerator', /\brefrigerators?\b/i],
    ['freezer', /\bfreezers?\b/i],
    ['dishwasher', /\bdishwashers?\b/i],
    ['washer', /\bwashing machines?\b|\b(?<!pressure )(?<!power )(?<!dish)washers?\b/i],
    ['dryer', /\b(?:clothes|laundry|tumble) dryers?\b|\b(?<!hair )(?<!hand )(?<!sterilizer )dryers?\b/i],
    ['range', /\b(?:gas|electric|dual[ -]fuel|freestanding|free-standing|slide-in|induction|smoothtop|cooking|rear-controlled|front-control) ranges?\b|\branges? (?:and|with) ovens?\b|\branges? due\b|\bcooktops?\b|\bcook tops?\b/i],
    ['oven', /\bwall ovens?\b|\b(?<!toaster )(?<!pizza )(?<!countertop )ovens?\b/i],
    ['microwave', /\bmicrowaves?\b/i],
    ['water_heater', /\b(?<!pool )water heaters?\b|\btankless water\b/i],
    ['furnace', /\bfurnaces?\b/i],
    ['boiler', /\bboilers?\b/i],
    ['air_conditioner', /\bair conditioners?\b|\bair conditioning\b|\bcentral air\b|\bhvac\b|\bheating and cooling units?\b|\bpackaged (?:gas|electric|heating)\b/i],
    ['heat_pump', /\bheat pumps?\b/i],
];

/** Titles that are never equipment, whatever keyword they contain. */
const TITLE_EXCLUSIONS =
    /\b(?:magnets?|dollhouse|toy|toys|playset|play set|miniature|hair dryers?|hand dryers?|pressure washers?|toaster ovens?|air fryers?|range hoods?|pool heaters?|microwave grillers?|microwave grills?|oven gloves?|oven mitts?|sterilizer dryers?|boot and shoe dryers?)\b/i;

/**
 * Which equipment categories a notice belongs to, from its title and product
 * name/type text. Empty means out of scope — the notice is not stored.
 */
export function equipmentTypesFor(title: string, productTexts: string[]): EquipmentType[] {
    const haystack = [title, ...productTexts].join(' | ');
    const types = CATEGORY_RULES.filter(([, re]) => re.test(haystack)).map(([t]) => t);
    if (types.length === 0) return [];
    if (TITLE_EXCLUSIONS.test(title)) {
        // An excluded title word only vetoes when the title itself carries no
        // strong equipment noun: "Refrigerator Magnets" is out, a notice
        // titled "… Refrigerators …" that mentions a toy in passing is in.
        // Covered cooking/cooling categories count as strong too: a mixed
        // "Gas Ranges and Range Hoods" notice covers ranges. Bare "oven"
        // stays out (oven mitts/gloves are exclusions), as does a range
        // that only appears as part of "range hoods".
        const strong = /\b(?:refrigerators?(?!\s+magnets?)|freezers?(?!\s+magnets?)|dishwashers?|water heaters?|furnaces?|boilers?|heat pumps?|air conditioners?|washing machines?|clothes dryers?|microwaves?(?!\s+grills?)|cooktops?|wall ovens?|(?:gas|electric|dual[ -]fuel|freestanding|free-standing|slide-in|induction|smoothtop|cooking) ranges?|ranges(?!\s+hoods?))\b/i;
        if (!strong.test(title)) return [];
    }
    // "Ovens/Stoves/Ranges/Microwaves" as a product Type names the shelf, not
    // the product: it would file every cooktop under microwave too. When the
    // title names a narrower category, the type-shelf categories that the
    // title and product name never mention are dropped.
    const titleAndNames = [title, ...productTexts.filter((t) => !t.includes('/'))].join(' | ');
    return types.filter((t) => {
        const rule = CATEGORY_RULES.find(([c]) => c === t)?.[1];
        return rule ? rule.test(titleAndNames) || types.length === 1 : true;
    });
}

const EQUIPMENT_TYPE_ALIASES: Record<string, EquipmentType> = {
    refrigerator: 'refrigerator', fridge: 'refrigerator',
    freezer: 'freezer',
    dishwasher: 'dishwasher',
    washer: 'washer', washingmachine: 'washer', clotheswasher: 'washer', laundry: 'washer',
    dryer: 'dryer', clothesdryer: 'dryer',
    range: 'range', stove: 'range', cooktop: 'range', cookingrange: 'range',
    oven: 'oven', walloven: 'oven',
    microwave: 'microwave',
    waterheater: 'water_heater', tankless: 'water_heater', hotwaterheater: 'water_heater',
    furnace: 'furnace', heating: 'furnace',
    boiler: 'boiler',
    airconditioner: 'air_conditioner', ac: 'air_conditioner', hvac: 'air_conditioner',
    airconditioning: 'air_conditioner', cooling: 'air_conditioner',
    heatpump: 'heat_pump',
};

/**
 * Map a caller-supplied equipment type ("Water Heater", "AC", "hvac") to a
 * library category, or null when it names nothing the library covers. Null
 * is not an error: brand-only matching then stays quiet rather than
 * guessing a category.
 */
export function normalizeEquipmentType(raw: string | undefined | null): EquipmentType | null {
    if (!raw) return null;
    const key = raw.toLowerCase().replace(/[^a-z]/g, '');
    return Object.hasOwn(EQUIPMENT_TYPE_ALIASES, key)
        ? EQUIPMENT_TYPE_ALIASES[key] : null;
}

/**
 * Fuel categories a nameplate and a notice can be compared on. `gas` is
 * the generic plate spelling: it covers natural gas and propane notices,
 * while a plate that says which gas it burns excludes the other.
 */
export type FuelKind = 'gas' | 'natural_gas' | 'propane' | 'electric' | 'oil' | 'wood' | 'pellet';

/** Map a recorded fuel value ("Natural Gas", "LP", "240V electric") to a category, or null. */
function normalizeFuel(raw: string | undefined | null): FuelKind | null {
    if (!raw) return null;
    const text = raw.toLowerCase();
    if (/\bpropane\b|\blp\b|\blpg\b|liquefied petroleum/.test(text)) return 'propane';
    if (/natural gas/.test(text)) return 'natural_gas';
    if (/\bgas\b/.test(text)) return 'gas';
    if (/electric|240\s?v|120\s?v/.test(text)) return 'electric';
    if (/\boil\b|kerosene|diesel/.test(text)) return 'oil';
    if (/pellet/.test(text)) return 'pellet';
    if (/\bwood\b/.test(text)) return 'wood';
    return null;
}

/**
 * The fuels a notice names, read from its title and product name/type
 * text only — hazard prose mentions gas leaks on electric equipment too,
 * so it never decides fuel. Empty means the notice does not state a fuel
 * and fuel cannot exclude it.
 */
export function noticeFuels(title: string, productTexts: string[]): FuelKind[] {
    // "General Electric" is a manufacturer, not a fuel claim; a bare
    // "LP" is a company suffix ("Acme LP"), not propane — only "LP gas"
    // names the fuel in notice prose.
    const text = [title, ...productTexts].join(' | ').toLowerCase()
        .replace(/general electric/g, 'ge')
        // Electric ignition on a gas unit is not an electric fuel claim.
        .replace(/electric(?:al)?\s+ignition/g, 'ignition');
    const fuels = new Set<FuelKind>();
    if (/\bpropane\b|\blpg\b|\blp gas\b|liquefied petroleum/.test(text)) fuels.add('propane');
    if (/natural gas/.test(text)) fuels.add('natural_gas');
    // A bare "gas" beside a specific gas is that specific gas, not a
    // second generic claim: "natural gas water heaters" must not read as
    // covering a propane plate.
    if (/\bgas\b/.test(text) && !fuels.has('propane') && !fuels.has('natural_gas')) {
        fuels.add('gas');
    }
    if (/\belectric\b/.test(text)) fuels.add('electric');
    if (/\boil\b|kerosene|diesel/.test(text)) fuels.add('oil');
    if (/pellet/.test(text)) fuels.add('pellet');
    if (/wood[-\s]?(burning|stove|fired)/.test(text)) fuels.add('wood');
    return [...fuels];
}

/**
 * Every fuel a recorded value names: convertible units state
 * alternatives ("Natural Gas / Propane"), and each alternative is a
 * fuel the unit can burn — keeping only one would exclude notices for
 * the other.
 */
export function normalizeFuels(raw: string | undefined | null): FuelKind[] {
    if (!raw) return [];
    const fuels = new Set<FuelKind>();
    if (/dual[ -]?fuel/i.test(raw)) {
        fuels.add('gas');
        fuels.add('electric');
    }
    for (const segment of raw.split(/\/|,|\bor\b|\band\b|&|\+/i)) {
        // An electrical specification or ignition description beside
        // a gas fuel ("Natural Gas / 120V", "Propane with electric
        // ignition") describes power/ignition, not a second fuel the
        // unit can burn. Strip the description, keep the named fuel.
        if (/^\s*(?:\d+\s*v(?:olts?)?|electric(?:al)?\s+(?:ignition|power|supply|connection))\s*$/i.test(segment)) continue;
        const fuel = normalizeFuel(
            segment.replace(/\belectric(?:al)?\s+ignition\b/gi, ' '),
        );
        if (fuel) fuels.add(fuel);
    }
    if (fuels.size === 0) {
        const fuel = normalizeFuel(raw);
        if (fuel) fuels.add(fuel);
    }
    return [...fuels];
}

/** Whether a plate fuel can be one of the fuels a notice names. */
export function fuelCompatible(
    plate: FuelKind | readonly FuelKind[], notice: FuelKind[],
): boolean {
    if (notice.length === 0) return true;
    const plateFuels = Array.isArray(plate) ? plate : [plate];
    return plateFuels.some((candidate) => {
        if (notice.includes(candidate)) return true;
        // Generic gas on either side covers the specific gases.
        if (candidate === 'gas') {
            return notice.some((f) => f === 'natural_gas' || f === 'propane');
        }
        if (notice.includes('gas')) {
            return candidate === 'natural_gas' || candidate === 'propane';
        }
        return false;
    });
}
