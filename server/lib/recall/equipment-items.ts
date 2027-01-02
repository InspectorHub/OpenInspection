/**
 * Reading the equipment an inspection recorded: template snapshot +
 * results projection -> the items carrying nameplate fields.
 *
 * Shared by publish readiness (which equipment items were never checked?)
 * and continuous monitoring (which delivered equipment does a new notice
 * hit?). Both must read equipment the same way the editor panel does, so
 * attribute recognition is the field-ui alias layer, not a server copy.
 * An item counts as equipment when it has recognizable brand/model/serial
 * attributes AND at least brand+model values recorded — the same bar the
 * panel sets before it offers a check.
 *
 * Identity is (unitId, sectionId, itemId, group): findings are keyed per
 * unit scope (`unit:section:item`, legacy bare itemId = `_default`), and
 * one item may carry several equipment unit groups ("Condenser …",
 * "Air handler …"). Every recorded group is its own equipment item —
 * checking only the primary group would leave the second unit out of
 * readiness and monitoring entirely.
 */
import {
    inferEquipmentType, recognizeEquipmentAttributes,
} from '@core/field-ui/shared/equipment-attributes';
import { parseFindingKey } from '@core/field-ui/shared/finding-key';

export interface EquipmentItem {
    /** Findings unit scope the values were recorded under. */
    unitId: string;
    sectionId: string;
    sectionTitle: string;
    itemId: string;
    itemLabel: string;
    /** Equipment unit group label ("Condenser"); absent for unprefixed fields. */
    group?: string;
    brand: string;
    model: string;
    serial?: string;
    equipmentType?: string;
    manufactureYear?: number;
    fuel?: string;
}

/** Stable identity of one equipment item, for metadata/monitor/cursor keys. */
export function equipmentItemKey(item: {
    unitId: string; sectionId: string; itemId: string; group?: string | undefined;
}): string {
    // JSON array: ids containing separators cannot collide.
    return JSON.stringify([
        item.unitId, item.sectionId, item.itemId,
        (item.group ?? '').trim().toLowerCase(),
    ]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

/** Parse a template snapshot that may arrive as object or JSON text. */
function asTemplate(snapshot: unknown): Record<string, unknown> | null {
    if (!snapshot) return null;
    if (typeof snapshot === 'string') {
        try {
            const parsed: unknown = JSON.parse(snapshot);
            return isRecord(parsed) ? parsed : null;
        } catch { return null; }
    }
    return isRecord(snapshot) ? snapshot : null;
}

/**
 * Manufacture year from the recorded fields: the year field when it holds
 * a plausible year, else a year inside the manufacture-date field
 * ("03/2015", "2015-03-01") — the editor derives age from either, so
 * readiness/monitoring must not treat a date-only record as yearless.
 */
function manufactureYearOf(values: {
    year?: string | undefined; manufactureDate?: string | undefined;
}): number | undefined {
    const plausible = (year: number) => Number.isInteger(year)
        && year >= 1900 && year <= 2100;
    const fromYear = Number(values.year);
    if (plausible(fromYear)) return fromYear;
    const match = values.manufactureDate?.match(/\b(?:19|20)\d{2}\b/);
    if (match) {
        const year = Number(match[0]);
        if (plausible(year)) return year;
    }
    return undefined;
}

/**
 * Every equipment item with brand+model recorded, across every findings
 * unit scope and every equipment group. Malformed snapshots or results
 * answer what can be read rather than throwing: readiness and monitoring
 * are prompts, and a prompt must never break publish or a cron sweep.
 */
export function extractEquipmentItems(
    templateSnapshot: unknown,
    resultsData: unknown,
): EquipmentItem[] {
    const template = asTemplate(templateSnapshot);
    // Stored results may be double-encoded JSON text (see
    // lib/inspection/results-data.ts); unwrap before reading entries.
    let results: unknown = resultsData;
    if (typeof results === 'string') {
        try { results = JSON.parse(results); } catch { return []; }
    }
    if (!template || !isRecord(results)) return [];
    // Entries by (unit, section, item); a legacy bare itemId entry is the
    // `_default` scope's entry for whichever section holds that item.
    // Template item ids, so a legacy bare key that IS a template item
    // (even underscore-prefixed, "_hvac") reads as that item's entry,
    // while metadata keys ("_inspector_signature") stay metadata.
    const templateItemIds = new Set<string>();
    for (const section of asArray(template.sections)) {
        if (!isRecord(section)) continue;
        for (const item of asArray(section.items)) {
            if (isRecord(item) && typeof item.id === 'string') {
                templateItemIds.add(item.id);
            }
        }
    }
    const entries = new Map<string, {
        unitId: string; sectionId: string; itemId: string;
        entry: Record<string, unknown>;
    }>();
    const legacyByItem = new Map<string, Record<string, unknown>>();
    for (const [key, value] of Object.entries(results)) {
        if (!isRecord(value)) continue;
        const parsed = parseFindingKey(key);
        if (parsed.sectionId) {
            entries.set(
                JSON.stringify([parsed.unitId, parsed.sectionId, parsed.itemId]),
                {
                    unitId: parsed.unitId, sectionId: parsed.sectionId,
                    itemId: parsed.itemId, entry: value,
                },
            );
        } else if (!key.startsWith('_') || templateItemIds.has(key)) {
            legacyByItem.set(key, value);
        }
    }
    const items: EquipmentItem[] = [];
    for (const section of asArray(template.sections)) {
        if (!isRecord(section) || typeof section.id !== 'string') continue;
        const sectionTitle = typeof section.title === 'string' ? section.title : '';
        for (const item of asArray(section.items)) {
            if (!isRecord(item) || typeof item.id !== 'string') continue;
            const attributes = asArray(item.attributes).filter(
                (attr): attr is { id: string; name: string } => isRecord(attr)
                    && typeof attr.id === 'string'
                    && typeof attr.name === 'string',
            );
            if (attributes.length === 0) continue;
            const itemLabel = typeof item.label === 'string' ? item.label : item.id;
            // Every unit scope that recorded this item, `_default` first
            // (the legacy bare entry belongs to it when no composite
            // `_default` entry exists).
            const unitEntries: Array<[string, Record<string, unknown>]> = [];
            const seenUnits = new Set<string>();
            for (const { unitId, sectionId, itemId, entry } of entries.values()) {
                if (sectionId !== section.id || itemId !== item.id) continue;
                if (seenUnits.has(unitId)) continue;
                seenUnits.add(unitId);
                unitEntries.push([unitId, entry]);
            }
            if (!seenUnits.has('_default')) {
                const legacy = legacyByItem.get(item.id);
                if (legacy) unitEntries.unshift(['_default', legacy]);
            }
            unitEntries.sort(([a], [b]) => (a === '_default' ? -1 : b === '_default' ? 1 : a.localeCompare(b)));
            for (const [unitId, entry] of unitEntries) {
                const values = isRecord(entry.attributes)
                    ? entry.attributes : undefined;
                const recognized = recognizeEquipmentAttributes(
                    attributes as Parameters<
                        typeof recognizeEquipmentAttributes
                    >[0],
                    values,
                );
                for (const group of recognized.groups) {
                    const brand = group.values.brand?.trim() ?? '';
                    const model = group.values.model?.trim() ?? '';
                    if (!brand || !model) continue;
                    // Group label first, like the editor: a Furnace
                    // group under an HVAC item is a furnace.
                    const equipmentType = group.values.equipmentType
                        || (group.unit
                            ? inferEquipmentType(group.unit, sectionTitle)
                            : undefined)
                        || inferEquipmentType(itemLabel, sectionTitle);
                    const manufactureYear = manufactureYearOf(group.values);
                    items.push({
                        unitId,
                        sectionId: section.id,
                        sectionTitle,
                        itemId: item.id,
                        itemLabel,
                        ...(group.unit ? { group: group.unit } : {}),
                        brand,
                        model,
                        ...(group.values.serial
                            ? { serial: group.values.serial } : {}),
                        ...(equipmentType ? { equipmentType } : {}),
                        ...(manufactureYear ? { manufactureYear } : {}),
                        ...(group.values.fuel
                            ? { fuel: group.values.fuel } : {}),
                    });
                }
            }
        }
    }
    return items;
}
