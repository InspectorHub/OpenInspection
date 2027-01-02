/**
 * Joint-recall deduplication for `match.ts`: a recall published by both
 * CPSC and Health Canada is reported once. Split out for the size
 * ratchet; the matching tiers live in `match.ts`.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { recallModels } from '../db/schema/recall';
import type { AppDrizzle } from '../route-helpers';
import type { classifyNotice } from './match-scope';
import { HEALTH_CANADA_SOURCE } from './health-canada';

export type Classified = ReturnType<typeof classifyNotice>;

/**
 * Drop Health Canada notices that duplicate a CPSC notice already in the
 * answer (same exact model, CPSC at least as strong). One extra indexed
 * query over the candidate union's model rows, only when both sources are
 * actually present.
 */
export async function dedupeJointNotices(
    db: AppDrizzle, classified: Classified[],
): Promise<Classified[]> {
    const hc = classified.filter((c) => c.row.source === HEALTH_CANADA_SOURCE);
    const cpsc = classified.filter((c) => c.row.source !== HEALTH_CANADA_SOURCE);
    if (hc.length === 0 || cpsc.length === 0) return classified;
    const levelRank = { recall: 0, possible: 1, quiet: 2 } as const;
    const ids = classified.map((c) => c.row.id);
    const modelRows: Array<{ recallId: string; modelNormalized: string }> = [];
    for (let start = 0; start < ids.length; start += 90) {
        modelRows.push(...await db.select({
            recallId: recallModels.recallId,
            modelNormalized: recallModels.modelNormalized,
        }).from(recallModels).where(and(
            inArray(recallModels.recallId, ids.slice(start, start + 90)),
            eq(recallModels.matchKind, 'exact'),
        )));
    }
    const modelsByRecall = new Map<string, Set<string>>();
    for (const row of modelRows) {
        const set = modelsByRecall.get(row.recallId) ?? new Set<string>();
        set.add(row.modelNormalized);
        modelsByRecall.set(row.recallId, set);
    }
    return classified.filter((candidate) => {
        if (candidate.row.source !== HEALTH_CANADA_SOURCE) return true;
        const hcModels = modelsByRecall.get(candidate.row.id);
        if (!hcModels || hcModels.size === 0) return true;
        const duplicated = cpsc.some((other) => {
            if (levelRank[other.level as keyof typeof levelRank]
                > levelRank[candidate.level as keyof typeof levelRank]) return false;
            const otherModels = modelsByRecall.get(other.row.id);
            return !!otherModels && [...hcModels].some((m) => otherModels.has(m));
        });
        return !duplicated;
    });
}
