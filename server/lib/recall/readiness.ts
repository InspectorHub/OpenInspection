/**
 * The recall-readiness payload for one inspection, shared by the
 * equipment endpoint and publish readiness (which embeds it as
 * `recallCheck` so the publish pre-flight is one in-process API call,
 * not two — the middleware fan-out budget). Callers own the visibility
 * check: equipment items are inspection data, and a restricted caller
 * must learn nothing about an inspection they cannot see.
 *
 * The findings read is report-addressed: an inspection delivering several
 * reports has one results row and possibly one template structure per
 * report, so reading by inspection alone would prompt about a sibling
 * report's equipment. No reportId means the primary report.
 */
import { findDuplicateSerials } from '@core/field-ui/shared/duplicate-serial';
import type { AppDrizzle } from '../route-helpers';
import {
    resolveAddressedResultsRow, resolveAddressedTemplateSnapshot,
} from '../inspection/addressed-report';
import { recallReadinessForInspection } from './check-metadata';
import { extractEquipmentItems } from './equipment-items';

export async function recallCheckForInspection(
    db: AppDrizzle, tenantId: string, inspectionId: string,
    reportId?: string | null,
) {
    const [{ row, report }, templateSnapshot] = await Promise.all([
        resolveAddressedResultsRow(db, tenantId, inspectionId, reportId),
        resolveAddressedTemplateSnapshot(db, tenantId, inspectionId, reportId),
    ]);
    const items = row
        ? extractEquipmentItems(templateSnapshot, row.data)
        : [];
    const readiness = await recallReadinessForInspection(
        db, tenantId, inspectionId, items, report,
    );
    return {
        equipmentCount: readiness.equipmentCount,
        checkedCount: readiness.checkedCount,
        unchecked: readiness.unchecked.map((item) => ({
            unitId: item.unitId,
            sectionId: item.sectionId, itemId: item.itemId,
            ...(item.group ? { group: item.group } : {}),
            itemLabel: item.itemLabel, brand: item.brand,
            model: item.model, reason: item.reason ?? 'never_checked' as const,
            ...(item.lastCheck ? { lastCheck: item.lastCheck } : {}),
        })),
        duplicateSerials: findDuplicateSerials(items).map((group) => ({
            serial: group.serial,
            sameEquipment: group.sameEquipment,
            items: group.items.map((item) => ({
                unitId: item.unitId ?? '_default',
                sectionId: item.sectionId, itemId: item.itemId,
                ...(item.group ? { group: item.group } : {}),
                itemLabel: item.itemLabel,
            })),
        })),
    };
}
