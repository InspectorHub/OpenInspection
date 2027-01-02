/**
 * Minting new template items (and their ids), split from
 * `structure-ops.ts` for the size ratchet; that module re-exports these.
 */
import type {
    CannedDefect, CannedInfoComment, ItemOptions, ItemTabs, ItemType,
} from './template-schema';
import type { Item } from './structure-ops';

// ---------------------------------------------------------------------------
// newId
// ---------------------------------------------------------------------------

/** Returns a stable, prefixed UUID string. */
export function newId(prefix: 'sec' | 'item'): string {
    return `${prefix}_${crypto.randomUUID()}`;
}

// ---------------------------------------------------------------------------
// buildNewItem
// ---------------------------------------------------------------------------

/**
 * Returns a minimal valid item for the given type.
 *
 * - `rich` → includes `ratingOptions: []` + empty `tabs` (three buckets).
 * - `select` / `multi_select` → includes `options: { choices: [] }`.
 * - all others → just `{ id, label, type }`.
 */
export function buildNewItem(label: string, type: ItemType): Item {
    const id = newId('item');

    if (type === 'rich') {
        const tabs: ItemTabs = {
            information: [] as CannedInfoComment[],
            limitations: [] as CannedInfoComment[],
            defects: [] as CannedDefect[],
        };
        return { id, label, type, ratingOptions: [] as string[], tabs } satisfies Item;
    }

    if (type === 'select' || type === 'multi_select') {
        const options: ItemOptions = { choices: [] };
        return { id, label, type, options } satisfies Item;
    }

    // boolean, text, textarea, number, date, photo_only — minimal
    return { id, label, type } satisfies Item;
}

