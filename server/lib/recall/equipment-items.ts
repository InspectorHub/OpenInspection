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
 */
import {
    inferEquipmentType, recognizeEquipmentAttributes,
} from '@core/field-ui/shared/equipment-attributes';
import type { ResultsProjection } from '@core/field-ui/shared/results-doc.types';
import { readItemEntry } from '../read-item-defects';

export interface EquipmentItem {
    sectionId: string;
    sectionTitle: string;
    itemId: string;
    itemLabel: string;
    brand: string;
    model: string;
    serial?: string;
    equipmentType?: string;
    manufactureYear?: number;
}

interface TemplateShape {
    sections?: Array<{
        id?: unknown;
        title?: unknown;
        items?: Array<{
            id?: unknown;
            label?: unknown;
            attributes?: Array<{ id: string; name: string; type?: string }>;
        }>;
    }>;
}

/** Parse a template snapshot that may arrive as object or JSON text. */
function asTemplate(snapshot: unknown): TemplateShape | null {
    if (!snapshot) return null;
    if (typeof snapshot === 'string') {
        try { return JSON.parse(snapshot) as TemplateShape; } catch { return null; }
    }
    if (typeof snapshot === 'object') return snapshot as TemplateShape;
    return null;
}

/**
 * Every equipment item with brand+model recorded. Malformed snapshots or
 * results answer empty rather than throwing: readiness and monitoring are
 * prompts, and a prompt must never break publish or a cron sweep.
 */
export function extractEquipmentItems(
    templateSnapshot: unknown,
    resultsData: unknown,
): EquipmentItem[] {
    const template = asTemplate(templateSnapshot);
    if (!template || !resultsData || typeof resultsData !== 'object') return [];
    const results = resultsData as ResultsProjection;
    const items: EquipmentItem[] = [];
    for (const section of template.sections ?? []) {
        if (typeof section.id !== 'string') continue;
        const sectionTitle = typeof section.title === 'string' ? section.title : '';
        for (const item of section.items ?? []) {
            if (typeof item.id !== 'string' || !item.attributes?.length) continue;
            const entry = readItemEntry(results, section.id, item.id) as unknown as {
                attributes?: Record<string, unknown>;
            };
            const recognized = recognizeEquipmentAttributes(
                item.attributes as Parameters<
                    typeof recognizeEquipmentAttributes
                >[0],
                entry.attributes,
            );
            const brand = recognized.values.brand?.trim() ?? '';
            const model = recognized.values.model?.trim() ?? '';
            if (!brand || !model) continue;
            const itemLabel = typeof item.label === 'string' ? item.label : item.id;
            const year = Number(recognized.values.year);
            const equipmentType = recognized.values.equipmentType
                || inferEquipmentType(itemLabel, sectionTitle);
            items.push({
                sectionId: section.id,
                sectionTitle,
                itemId: item.id,
                itemLabel,
                brand,
                model,
                ...(recognized.values.serial
                    ? { serial: recognized.values.serial } : {}),
                ...(equipmentType ? { equipmentType } : {}),
                ...(Number.isInteger(year) && year >= 1900 && year <= 2100
                    ? { manufactureYear: year } : {}),
            });
        }
    }
    return items;
}
