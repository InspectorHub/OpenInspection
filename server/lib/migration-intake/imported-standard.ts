/**
 * Rating-model scheme v11.6, §9 — the standard an import generates.
 *
 * Pure: it reads a converted template schema and returns the same schema with
 * its imported standard embedded. The standard is generated from the
 * template's own vocabulary — the ratingOptions set shared by most of its
 * rich items (every adapter stamps one shared vocabulary, so this is the
 * file's vocabulary in practice). Items keep their words and carry no
 * marker: they all follow the standard.
 *
 * The standard is embedded unconfirmed: when its order deviates from
 * good-to-bad the caller surfaces `RATING_ORDER_DEVIATION` as a bundle
 * warning, and the owner confirms or reorders it in the standard editor.
 * The five-word vocabulary maps through the §9 special case (Inspected is
 * good, Repair and Safety Hazard are defects); any other vocabulary goes
 * through the generic §8 keyword rules. Abbreviations default per §8 and
 * are unique within the standard.
 */
import { buildImportedStandard, findOrderDeviation } from '@core/field-ui/shared/rating-levels';
import type { TemplateSchemaV2 } from '@core/field-ui/shared/template-schema';

export const RATING_ORDER_DEVIATION_WARNING = {
    code: 'RATING_ORDER_DEVIATION',
    message: 'The imported rating words are not in good-to-bad order, so rating by position in the field will score wrong. Review the order in the standard editor after importing.',
} as const;

type Severity = 'good' | 'minor' | 'marginal' | 'significant';

export function attachImportedStandard(schema: TemplateSchemaV2): { schema: TemplateSchemaV2; orderDeviates: boolean } {
    if (schema.ratingSystem?.levels.length) return { schema, orderDeviates: false };

    // Most common ratingOptions set among rich items, ties broken by first
    // appearance. Every adapter stamps one shared vocabulary, so this is
    // the file's vocabulary; a stray item with other words is marked custom
    // by the first-load backfill instead of moving the standard.
    const counts = new Map<string, { words: string[]; count: number; first: number }>();
    let seen = 0;
    for (const section of schema.sections) {
        for (const item of section.items) {
            if (item.type !== 'rich') continue;
            const words = (item.ratingOptions ?? []).map((w) => w.trim()).filter(Boolean);
            if (words.length === 0) continue;
            const key = words.map((w) => w.toLowerCase()).join('\u0000');
            const entry = counts.get(key);
            if (entry) entry.count += 1;
            else counts.set(key, { words, count: 1, first: seen });
            seen += 1;
        }
    }
    if (counts.size === 0) return { schema, orderDeviates: false };
    const best = [...counts.values()].sort((a, b) => b.count - a.count || a.first - b.first)[0]!;

    const levels = buildImportedStandard(best.words);
    const orderDeviates = !findOrderDeviation(levels).ok;
    return {
        schema: {
            ...schema,
            ratingSystem: {
                name: 'Imported',
                levels: levels.map((l) => ({
                    id: l.id,
                    label: l.label ?? l.id,
                    ...(l.abbreviation ? { abbreviation: l.abbreviation } : {}),
                    ...(l.color ? { color: l.color } : {}),
                    ...(l.severity ? { severity: l.severity as Severity } : {}),
                    ...(l.isDefect !== undefined ? { isDefect: l.isDefect } : {}),
                    ...(l.pausesAdvance !== undefined ? { pausesAdvance: l.pausesAdvance } : {}),
                })),
            },
        },
        orderDeviates,
    };
}
