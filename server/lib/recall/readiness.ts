/**
 * The recall-readiness payload for one inspection, shared by the
 * equipment endpoint and publish readiness (which embeds it as
 * `recallCheck` so the publish pre-flight is one in-process API call,
 * not two — the middleware fan-out budget). Callers own the visibility
 * check: equipment items are inspection data, and a restricted caller
 * must learn nothing about an inspection they cannot see.
 */
import { and, eq } from 'drizzle-orm';
import { findDuplicateSerials } from '@core/field-ui/shared/duplicate-serial';
import { inspections, inspectionResults } from '../db/schema';
import type { AppDrizzle } from '../route-helpers';
import { recallReadinessForInspection } from './check-metadata';
import { extractEquipmentItems } from './equipment-items';

export async function recallCheckForInspection(
    db: AppDrizzle, tenantId: string, inspectionId: string,
) {
    const rows = await db.select({
        templateSnapshot: inspections.templateSnapshot,
    }).from(inspections).where(and(
        eq(inspections.id, inspectionId),
        eq(inspections.tenantId, tenantId),
    )).limit(1);
    const resultRows = rows.length === 0 ? [] : await db
        .select({ data: inspectionResults.data }).from(inspectionResults)
        .where(and(
            eq(inspectionResults.tenantId, tenantId),
            eq(inspectionResults.inspectionId, inspectionId),
        )).limit(1);
    const items = rows.length === 0 || resultRows.length === 0
        ? []
        : extractEquipmentItems(rows[0].templateSnapshot, resultRows[0].data);
    const readiness = await recallReadinessForInspection(
        db, tenantId, inspectionId, items,
    );
    return {
        equipmentCount: readiness.equipmentCount,
        checkedCount: readiness.checkedCount,
        unchecked: readiness.unchecked.map((item) => ({
            sectionId: item.sectionId, itemId: item.itemId,
            itemLabel: item.itemLabel, brand: item.brand,
            model: item.model, reason: item.reason ?? 'never_checked' as const,
            ...(item.lastCheck ? { lastCheck: item.lastCheck } : {}),
        })),
        duplicateSerials: findDuplicateSerials(items).map((group) => ({
            serial: group.serial,
            sameEquipment: group.sameEquipment,
            items: group.items.map((item) => ({
                sectionId: item.sectionId, itemId: item.itemId,
                itemLabel: item.itemLabel,
            })),
        })),
    };
}
