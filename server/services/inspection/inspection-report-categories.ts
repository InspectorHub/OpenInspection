import { frozenPresentation } from '../../lib/report-freeze';
import { DefectCategoryService } from './defect-category.service';

/**
 * Authoring unification Plan-4 module K — pure decision of whether a defect's
 * category counts toward the report Summary rollup. Resolves `category`
 * (a `defect_categories.id` OR a legacy seed name, e.g. seed template JSON
 * still stores `"safety"`) against the tenant's rows by id-or-name, matching
 * how `categoryColor` is resolved in `getReportData`. An unresolved/absent
 * category defaults to `true` — a defect must never be silently dropped from
 * the Summary just because its category can't be matched.
 */
export function defectDrivesSummary(
    category: string | null | undefined,
    cats: Array<{ id: string; name: string; drivesSummary: boolean }>,
): boolean {
    if (!category) return true;
    const row = cats.find((c) => c.id === category || c.name === category);
    return row ? row.drivesSummary : true;
}

/**
 * Resolve the tenant's defect categories ONCE (seeding the 3 canonical rows on
 * first use). A pinned version contributes its frozen categories; older
 * versions read them live. Moved out of `getReportData` unchanged.
 */
export async function resolveDefectCategories(
    db: D1Database,
    tenantId: string,
    frozenLook: ReturnType<typeof frozenPresentation>,
): Promise<Array<{ id: string; name: string; color: string; drivesSummary: boolean }>> {
    return frozenLook?.defectCategories ?? await new DefectCategoryService(db).listOrDefaults(tenantId);
}
