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

/** Whether the stored HC record says the recall was issued jointly with CPSC. */
function isJointWithCpsc(rawJson: string | null): boolean {
    if (!rawJson) return false;
    try {
        const parsed: unknown = JSON.parse(rawJson);
        return typeof parsed === 'object' && parsed !== null
            && (parsed as { jointWithCpsc?: unknown }).jointWithCpsc === true;
    } catch {
        return false;
    }
}

const IDENTITY_STOPWORDS = new Set([
    'recall', 'recalls', 'the', 'a', 'an', 'of', 'due', 'to', 'hazard',
    'safety', 'product', 'products', 'notice', 'cpsc', 'health', 'canada',
]);

function identityTokens(text: string | null): Set<string> {
    return new Set((text ?? '').toLowerCase().split(/[^a-z0-9]+/)
        .filter((token) => token.length > 2 && !IDENTITY_STOPWORDS.has(token)));
}

/**
 * Whether two notices describe the same recall, beyond sharing the
 * checked model: near dates plus substantially overlapping title
 * wording, or identical hazard/remedy wording. A joint-recall flag
 * on the HC page says SOME CPSC notice is its counterpart; it does
 * not name which one, so a distinct CPSC recall of the same model
 * must not suppress it.
 */
function sameRecallIdentity(
    hc: Classified['row'], cpsc: Classified['row'],
): boolean {
    const normalized = (text: string | null) =>
        (text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const hazardMatch = normalized(hc.hazard).length > 20
        && normalized(hc.hazard) === normalized(cpsc.hazard);
    const remedyMatch = normalized(hc.remedy).length > 20
        && normalized(hc.remedy) === normalized(cpsc.remedy);
    const hcTokens = identityTokens(hc.title);
    const cpscTokens = identityTokens(cpsc.title);
    const shared = [...hcTokens].filter((token) => cpscTokens.has(token)).length;
    const union = new Set([...hcTokens, ...cpscTokens]).size;
    const titleOverlap = union > 0 && shared / union >= 0.75;
    const datesNear = hc.recallDate && cpsc.recallDate
        ? Math.abs(hc.recallDate.getTime() - cpsc.recallDate.getTime())
            <= 62 * 24 * 60 * 60 * 1000
        : null;
    // Identical hazard/remedy wording alone is generic across a
    // brand's recalls; it corroborates, it does not identify.
    if (hazardMatch || remedyMatch) {
        return datesNear ?? titleOverlap;
    }
    if (!titleOverlap) return false;
    return datesNear ?? (normalized(hc.title) === normalized(cpsc.title));
}

/**
 * Drop Health Canada notices that duplicate a CPSC notice already in the
 * answer. Suppression needs joint evidence, not just a shared model: the
 * HC record must say the recall was issued jointly with CPSC, the CPSC
 * notice must cover the checked model itself (sharing a different model
 * the HC notice also lists does not make it a duplicate for this plate),
 * the two notices must carry matching recall identity (near dates and
 * overlapping title wording, or identical hazard/remedy), and the CPSC
 * notice must be at least as strong. A
 * Canada-only recall of a model that also has a separate CPSC recall is
 * a different notice and stays. One extra indexed query over the
 * candidate union's model rows, only when both sources are present.
 */
export async function dedupeJointNotices(
    db: AppDrizzle, classified: Classified[], checkedModel: string,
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
        if (!isJointWithCpsc(candidate.row.rawJson)) return true;
        const hcModels = modelsByRecall.get(candidate.row.id);
        if (!hcModels || hcModels.size === 0) return true;
        const duplicated = cpsc.some((other) => {
            if (levelRank[other.level as keyof typeof levelRank]
                > levelRank[candidate.level as keyof typeof levelRank]) return false;
            const otherModels = modelsByRecall.get(other.row.id);
            if (!otherModels) return false;
            // With a checked model, only CPSC coverage of that model
            // duplicates the HC notice; without one, fall back to any
            // shared exact model.
            const covers = checkedModel
                ? otherModels.has(checkedModel) && hcModels.has(checkedModel)
                : [...hcModels].some((m) => otherModels.has(m));
            return covers && sameRecallIdentity(candidate.row, other.row);
        });
        return !duplicated;
    });
}
