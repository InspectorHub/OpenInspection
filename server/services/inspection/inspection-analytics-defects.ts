// Defect tally helpers shared by the inspection analytics service and its
// extracted modules (repair list, dashboard buckets). Split out of
// ./inspection-analytics.service.ts at the 400-line ceiling.
// Behavior-preserving move: no logic changed, only the module boundary.
export type DefectCategory = 'safety' | 'recommendation' | 'maintenance';
export type DefectCounts = Record<DefectCategory, number>;

/** A fresh all-zero defect tally. Each call returns a new object so callers
 *  can mutate it without sharing state. */
export function zeroCounts(): DefectCounts {
    return { safety: 0, recommendation: 0, maintenance: 0 };
}

/** Tally per-inspection custom defects (results[itemId].customComments.defects)
 *  into an existing stats bucket. Skips explicitly-excluded rows; unknown
 *  categories fall back to "maintenance". Mutates and returns `stats`. */
export function countCustomDefects(
    data: Record<string, { customComments?: { defects?: Array<{ included?: boolean; category?: DefectCategory }> } }>,
    stats: DefectCounts,
): DefectCounts {
    for (const key of Object.keys(data)) {
        for (const d of (data[key]?.customComments?.defects ?? [])) {
            if (d.included === false) continue;
            const cat = d.category ?? 'maintenance';
            if (cat in stats) stats[cat]++;
        }
    }
    return stats;
}
