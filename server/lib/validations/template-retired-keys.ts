/**
 * Retired template settings (#523): section applicability, section/item
 * icons, a section identifier and an author-written item display number.
 * They were deleted from the types, the validator and every serializer, so
 * nothing authors, reads or prints them. The one place they can still
 * arrive is an older template document a workspace kept — an export from
 * before the deletion, re-imported or sent back on a template update.
 *
 * The ingress paths (template create/update, migration bundle) strip
 * exactly these keys before strict validation and report how many were
 * removed, instead of answering `unrecognized_keys` for settings the
 * product itself used to write. Everything else stays strict: an unknown
 * key that is not on this list is still a 400 naming the key, and this
 * strip list is the only place in the codebase where these names may
 * appear as template keys.
 */
const RETIRED_SECTION_KEYS = ['applicableTo', 'defaultScope', 'identifier', 'icon'] as const;
const RETIRED_ITEM_KEYS = ['icon', 'number'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Remove the retired keys from a template document, counting each removal.
 *
 * Only the section and item levels are touched, and only the exact keys
 * above: a `number` nested anywhere else (an attribute, an options bound)
 * is live data and is left alone. The input is not mutated; levels that
 * carry no retired key are returned by reference. Anything that is not a
 * template-shaped object passes through untouched for the strict validator
 * to refuse in its own words.
 */
export function stripRetiredTemplateKeys(
    input: unknown,
): { value: unknown; removed: number } {
    if (!isRecord(input) || !Array.isArray(input.sections)) {
        return { value: input, removed: 0 };
    }
    let removed = 0;
    let changed = false;
    const sections = input.sections.map((section) => {
        if (!isRecord(section)) return section;
        let next: Record<string, unknown> | null = null;
        for (const key of RETIRED_SECTION_KEYS) {
            if (!Object.hasOwn(section, key)) continue;
            next ??= { ...section };
            delete next[key];
            removed += 1;
        }
        if (Array.isArray(section.items)) {
            let itemsChanged = false;
            const items = section.items.map((item) => {
                if (!isRecord(item)) return item;
                let nextItem: Record<string, unknown> | null = null;
                for (const key of RETIRED_ITEM_KEYS) {
                    if (!Object.hasOwn(item, key)) continue;
                    nextItem ??= { ...item };
                    delete nextItem[key];
                    removed += 1;
                }
                if (nextItem) itemsChanged = true;
                return nextItem ?? item;
            });
            if (itemsChanged) {
                next ??= { ...section };
                next.items = items;
            }
        }
        if (next) changed = true;
        return next ?? section;
    });
    return changed ? { value: { ...input, sections }, removed } : { value: input, removed };
}

/**
 * How many retired keys a create/update `schema` field carries, in either
 * of its two shapes (object, or a JSON string carrying one). The handlers
 * recount from the raw body because the strip below runs inside validation,
 * whose output is the cleaned document alone — and a removal nobody is told
 * about is the silent drop this whole exercise exists to end.
 */
export function countRetiredTemplateKeys(input: unknown): number {
    let raw: unknown = input;
    if (typeof raw === 'string') {
        try {
            raw = JSON.parse(raw) as unknown;
        } catch {
            return 0;
        }
    }
    return stripRetiredTemplateKeys(raw).removed;
}


/**
 * The preprocess step for a create/update `schema` field, in either shape:
 * an object, or a JSON string carrying one (the shape an exported template
 * comes back in). A string that is not JSON passes through untouched so the
 * validator answers with its own "schema is not valid JSON".
 */
export function stripRetiredKeysForIngress(raw: unknown): unknown {
    if (typeof raw === 'string') {
        try {
            return JSON.stringify(stripRetiredTemplateKeys(JSON.parse(raw) as unknown).value);
        } catch {
            return raw;
        }
    }
    return stripRetiredTemplateKeys(raw).value;
}
