// Publish-readiness helpers for the inspection service family. Extracted
// verbatim from ./shared (this file sits on the size ratchet).
// Behavior-preserving: bodies are byte-identical moves.

import { DEFECT_TRADE_LABELS, DEFECT_DEADLINE_LABELS, DEFECT_TIMEFRAME_LABELS } from '@core/field-ui/shared/defect-fields.types';
import { listUnresolved } from '../../lib/mustache';
import { readItemEntry } from '../../lib/read-item-defects';
import { computeSummaryCheck, type SummaryCheckCategory, type SummaryCheckResult } from '@core/field-ui/shared/summary-check';
import { resolveItemLevels, type EditorRatingLevel } from '@core/field-ui/shared/rating-levels';
import { ratingIsGood, resolveCannedIncluded } from '@core/field-ui/shared/default-inclusion';
import type { ResultsProjection } from '@core/field-ui/shared/results-doc.types';
import type { DefectCommentState } from '@core/field-ui/shared/inspection-item-state';
import type { CannedDefect, TemplateSchemaV2 } from '@core/field-ui/shared/template-schema';

/**
 * Resolve a defect-state row into the variables consumed by the Mustache
 * renderer when substituting tokens like `{{location}}` / `{{trade}}` in
 * canned-comment prose. Falls back to the template's default `location`
 * when the inspector hasn't filled an inspection-specific override.
 */
function stringifyAttributeValue(v: unknown): string | null {
    if (v === null || v === undefined) return null;
    if (typeof v === 'string') return v.length > 0 ? v : null;
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    if (typeof v === 'boolean') return v ? 'yes' : 'no';
    return null;
}

export function resolveDefectMustacheVars(
    st: DefectCommentState | undefined,
    d: CannedDefect,
    itemAttributes?: Record<string, unknown>,
): Record<string, string | null> {
    const location = (typeof st?.location === 'string' && st.location.length > 0)
        ? st.location
        : (d.location || null);
    const vars: Record<string, string | null> = {
        location,
        trade:     st?.trade     ? DEFECT_TRADE_LABELS[st.trade]         : null,
        deadline:  st?.deadline  ? DEFECT_DEADLINE_LABELS[st.deadline]   : null,
        timeframe: st?.timeframe ? DEFECT_TIMEFRAME_LABELS[st.timeframe] : null,
    };
    if (itemAttributes) {
        for (const [k, v] of Object.entries(itemAttributes)) {
            if (k in vars) continue; // defect-level vars take precedence
            vars[k] = stringifyAttributeValue(v);
        }
    }
    return vars;
}

interface PublishBlockingDefect {
    sectionId:        string;
    sectionTitle:     string;
    itemId:           string;
    itemLabel:        string;
    cannedId:         string;
    cannedTitle:      string;
    missing:          Array<'location' | 'trade'>;
    unresolvedTokens: string[];
}

/** Track H (IA-7 / P-6②) — which defect fields the publish gate REQUIRES.
 *  Resolved as inspection override ?? tenant default ?? 'none' (loose). */
export type RequireDefectFields = 'none' | 'location' | 'trade' | 'both';

/** Pure resolution of the two-level config — override (NULL = inherit)
 *  beats the tenant default; both unset → 'none' (loose). */
export function resolveRequireDefectFields(
    override: RequireDefectFields | null | undefined,
    tenantDefault: RequireDefectFields | null | undefined,
): RequireDefectFields {
    return override ?? tenantDefault ?? 'none';
}

export interface PublishReadiness {
    ready: boolean;
    blockingDefects: PublishBlockingDefect[];
    /** Track H (IA-7) — incomplete-but-not-required defects: surfaced as a
     *  yellow warning on the publish gate, never a block. */
    warningDefects: PublishBlockingDefect[];
    /** Rating-model scheme v11.6, §4 — the summary check. Present only
     *  when the caller supplies the resolved standard + categories (the
     *  publish service does); absent means "not computed", never "clean". */
    summaryCheck?: SummaryCheckResult;
}

/**
 * Task 12 — pure function: walks the template schema + inspection results
 * and returns the set of included defects that are missing fields
 * (location and/or trade) or have unresolved Mustache tokens.
 *
 * Track H (IA-7 / P-6②): which missing fields BLOCK is now configurable.
 *   - A field in `requirement` missing → the defect blocks publish.
 *   - A field missing but NOT required → the defect lands in warningDefects.
 *   - Unresolved tokens ALWAYS block: the canned prose references a variable
 *     ({{location}}, {{brand}}, …) that would render as a literal gap in the
 *     report — that's broken content, not a policy choice.
 * The parameter defaults to 'both' (the legacy behavior) so existing pure
 * callers are unaffected; the SERVICE resolves the tenant/inspection config.
 */
export function computePublishReadinessFromState(
    schema: TemplateSchemaV2,
    results: Record<string, unknown>,
    requirement: RequireDefectFields = 'both',
    /**
     * Rating-model scheme v11.6, §4 — the summary check's inputs: the
     * resolved inspection standard (snapshot-first, with the default
     * five-level fallback applied by the caller) and the tenant's defect
     * categories. Optional so existing pure callers are unaffected; when
     * absent no `summaryCheck` is attached — never a silent "clean".
     */
    summaryInput?: {
        levels: readonly EditorRatingLevel[];
        categories: readonly SummaryCheckCategory[];
    },
): PublishReadiness {
    const requireLocation = requirement === 'location' || requirement === 'both';
    const requireTrade = requirement === 'trade' || requirement === 'both';
    const blocking: PublishBlockingDefect[] = [];
    const warnings: PublishBlockingDefect[] = [];
    for (const section of schema.sections ?? []) {
        for (const item of section.items ?? []) {
            if (item.type !== 'rich') continue;
            const defectsTpl = item.tabs?.defects ?? [];
            // Results are keyed by composite findingKey
            // (`_default:<section>:<item>`) with a bare-itemId fallback for
            // pre-composite rows — resolved through the single source of
            // truth in server/lib/read-item-defects.ts. Keying by bare
            // itemId read nothing in the live path, so the canned-defect
            // gate below never blocked (and the summary check never saw a
            // rating either).
            const entry = readItemEntry(results as ResultsProjection, section.id, item.id) as unknown as { rating?: string; tabs?: { defects?: DefectCommentState[] }; attributes?: Record<string, unknown> } | undefined;
            const stateRows = entry?.tabs?.defects ?? [];
            const stateById = new Map(stateRows.map(d => [d.cannedId, d]));
            const itemAttrVars: Record<string, string | null> = {};
            if (entry?.attributes) {
                for (const [k, v] of Object.entries(entry.attributes)) {
                    itemAttrVars[k] = stringifyAttributeValue(v);
                }
            }
            const ratingGood = ratingIsGood(
                resolveItemLevels(summaryInput?.levels ?? schema.ratingSystem?.levels ?? [], item),
                entry?.rating ?? null,
            );
            for (const d of defectsTpl) {
                const st = stateById.get(d.id);
                const included = resolveCannedIncluded(d, st ? !!st.included : undefined, ratingGood);
                if (!included) continue;
                const missing: Array<'location' | 'trade'> = [];
                const hasLocation = (typeof st?.location === 'string' && st.location.length > 0)
                    || (typeof d.location === 'string' && d.location.length > 0);
                if (!hasLocation) missing.push('location');
                if (!st?.trade) missing.push('trade');
                const effectiveComment = (st?.comment && st.comment.length > 0) ? st.comment : d.comment;
                const unresolved = listUnresolved(effectiveComment, {
                    location:  hasLocation ? 'x' : null,
                    trade:     st?.trade     ?? null,
                    deadline:  st?.deadline  ?? null,
                    timeframe: st?.timeframe ?? null,
                    ...itemAttrVars,
                });
                if (missing.length === 0 && unresolved.length === 0) continue;
                const requiredMissing = missing.filter(f =>
                    (f === 'location' && requireLocation) || (f === 'trade' && requireTrade));
                const target = (requiredMissing.length > 0 || unresolved.length > 0) ? blocking : warnings;
                target.push({
                    sectionId:        section.id,
                    sectionTitle:     section.title,
                    itemId:           item.id,
                    itemLabel:        item.label,
                    cannedId:         d.id,
                    cannedTitle:      d.title,
                    missing,
                    unresolvedTokens: unresolved,
                });
            }
        }
    }
    // Rating-model scheme v11.6, §4 — the summary check, derived from the
    // same schema + results the defect gate just read, so the publish
    // checklists and the header count cannot disagree: a defect-rated item
    // with no included driving defect comment is pending; ignored items
    // (three separate dismissals) land on the ignored list. Rich items
    // only — a non-rich item carries no rating and can never be pending.
    const summaryCheck = summaryInput
        ? computeSummaryCheck({
            items: schema.sections.flatMap((section) =>
                section.items
                    .filter((item) => item.type === 'rich')
                    .map((item) => ({
                        id: item.id,
                        sectionId: section.id,
                        label: item.label,
                        // exactOptionalPropertyTypes: an optional field must
                        // be absent, never explicitly undefined.
                        ...(item.ratingOptions ? { ratingOptions: item.ratingOptions } : {}),
                        ...(item.ratingCustom ? { ratingCustom: item.ratingCustom } : {}),
                        ...(item.tabs
                            ? { tabs: { defects: item.tabs.defects.map((d) => ({ id: d.id, category: d.category, default: d.default, ...(d.defaultWhen ? { defaultWhen: d.defaultWhen } : {}) })) } }
                            : {}),
                    })),
            ),
            standardLevels: summaryInput.levels,
            // Same composite-key resolution: computeSummaryCheck passes the
            // section id, so the server reads the entry the client count
            // bar reads. A bare-id lookup returned undefined here and the
            // summary pending list was always empty in the live path.
            getResult: (itemId, sectionId) =>
                readItemEntry(results as ResultsProjection, sectionId ?? '', itemId) as unknown as Record<string, unknown> | undefined,
            categories: summaryInput.categories,
        })
        : undefined;
    return {
        ready: blocking.length === 0,
        blockingDefects: blocking,
        warningDefects: warnings,
        ...(summaryCheck ? { summaryCheck } : {}),
    };
}
