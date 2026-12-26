/**
 * Which template the New Inspection picker offers FIRST.
 *
 * ── What used to decide it ──────────────────────────────────────────────────
 * Nothing anybody chose. `TemplateService.listTemplates` orders by
 * `created_at DESC`, the picker highlights row 0, and Enter takes the
 * highlighted row — so the first template offered was simply the one installed
 * most recently. A workspace that had installed a state's statutory form
 * (Texas TREC REI 7-6, a Florida form) therefore led with that form, and its
 * general-purpose template sat sixth. An inspector who does not practise in
 * that state was recommended an official document belonging to a jurisdiction
 * they do not work in, and one keystroke bound their inspection to it.
 *
 * ── What decides it here ────────────────────────────────────────────────────
 * A general-purpose template leads, UNLESS the workspace has said which state
 * it works in and a template is written to that state — then that one leads,
 * because for that workspace it is the right answer rather than a surprise.
 *
 * Four groups, in this order:
 *
 *   0. written to the workspace's own state
 *   1. written to no jurisdiction at all — general purpose
 *   2. written to some other jurisdiction
 *   3. retired, whatever else is true of it (the picker lists retired
 *      templates, disabled, so that one vanishing does not read as a lost
 *      permission — but a row nobody may select must never be the row Enter
 *      takes)
 *
 * Inside a group the order is deterministic, never the API's accident: the
 * recommended general template first (below), then newest first, then name,
 * then id. Seed templates are installed in the same millisecond, so
 * `created_at DESC` alone left their order to the database — and Enter took
 * whichever of them happened to surface, a radon form as readily as the
 * standard residential one.
 *
 * ── Where "the workspace's own state" comes from ────────────────────────────
 * `tenant_configs.holiday_region`, surfaced as `branding.holidayRegion` on the
 * session context. It is the ONLY structured statement a workspace makes about
 * where it works: it was added for the company holiday catalogue, and it is
 * written `US` (country only) or `US-TX`. A workspace that never set it has not
 * told us a state, and then the general template leads — which is the safe
 * answer, because being offered a general template in Texas costs a scroll
 * while being offered the Texas form in Ohio costs a wrong report.
 */

export interface OrderableTemplate {
    id: string;
    name: string;
    /**
     * The state or country whose rules this template is written to, or null
     * when it is written to none. Comes from the catalogue entry the template
     * was imported from (`marketplace_libraries.jurisdiction`) — the one column
     * whose job is to say that a pack is not for everybody. Absent on a
     * template a workspace authored itself, which is general by definition.
     */
    jurisdiction?: string | null;
    /** Epoch ms, when this template stopped being offered for new inspections. */
    retiredAt?: number | null;
    /** Epoch ms the template was created, for the deterministic order inside a group. */
    createdAt?: number | null;
}

/**
 * The one general template offered as the recommended starting point, by the
 * name it ships under. There is deliberately no stored default flag: a
 * workspace that renames or replaces it simply stops getting the badge and
 * the first slot, and the deterministic order below still applies.
 */
export const RECOMMENDED_TEMPLATE_NAME = "Standard Residential Inspection";

export function isRecommendedTemplate(template: { name: string; retiredAt?: number | null }): boolean {
    return !template.retiredAt && template.name.trim() === RECOMMENDED_TEMPLATE_NAME;
}

/**
 * Which row actually carries the recommendation. Names are not unique — a
 * workspace can create or duplicate its way to a second template with the
 * Standard's name — so the badge and the first slot go to the earliest such
 * row (the one that shipped with the workspace), never to a newer namesake.
 */
export function recommendedTemplateId(
    templates: readonly { id: string; name: string; retiredAt?: number | null; createdAt?: number | string | null }[],
): string | null {
    const created = (t: { createdAt?: number | string | null }) => {
        const value = typeof t.createdAt === "string" ? Date.parse(t.createdAt) : t.createdAt;
        return typeof value === "number" && Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
    };
    const candidates = templates.filter(isRecommendedTemplate);
    candidates.sort((a, b) => (created(a) - created(b)) || a.id.localeCompare(b.id));
    return candidates[0]?.id ?? null;
}

/**
 * The STATE a workspace region names, or null.
 *
 * `US-TX` → `TX`. `US` → null, because a country is not a state and treating it
 * as one would promote every US form to the top of every US workspace's list,
 * which is the defect this module exists to remove.
 */
export function operatorStateFromRegion(region: string | null | undefined): string | null {
    const trimmed = (region ?? "").trim().toUpperCase();
    const parts = trimmed.split("-");
    if (parts.length !== 2) return null;
    const [country, state] = parts;
    if (!country || !state) return null;
    return state;
}

/**
 * A jurisdiction label reduced to the part that identifies the place.
 *
 * The catalogue writes bare state codes (`TX`, `FL`); a pack could equally be
 * published as `US-TX`. Both name Texas, and a comparison that only understood
 * one of the two spellings would silently stop promoting the right form the day
 * the other spelling shipped.
 */
function placeOf(jurisdiction: string | null | undefined): string | null {
    const trimmed = (jurisdiction ?? "").trim().toUpperCase();
    if (trimmed.length === 0) return null;
    const parts = trimmed.split("-");
    return parts[parts.length - 1] ?? null;
}

function groupOf(template: OrderableTemplate, operatorState: string | null): 0 | 1 | 2 | 3 {
    if (template.retiredAt) return 3;
    const place = placeOf(template.jurisdiction);
    if (place === null) return 1;
    if (operatorState !== null && place === operatorState) return 0;
    return 2;
}

/**
 * Order the picker's templates. Returns a new array; the input is untouched.
 *
 * Group first (own state, general, other state, retired), then the
 * recommended template, then newest first with name and id breaking the
 * same-millisecond ties seed installs create. The index is the last tiebreak,
 * explicit rather than leaning on `Array.prototype.sort` being stable.
 */
export function orderTemplatesForPicker<T extends OrderableTemplate>(
    templates: readonly T[],
    region: string | null | undefined,
): T[] {
    const operatorState = operatorStateFromRegion(region);
    const recommendedId = recommendedTemplateId(templates);
    return templates
        .map((template, index) => ({ template, index, group: groupOf(template, operatorState) }))
        .sort((a, b) =>
            (a.group - b.group)
            || (Number(b.template.id === recommendedId) - Number(a.template.id === recommendedId))
            || ((b.template.createdAt ?? 0) - (a.template.createdAt ?? 0))
            || a.template.name.localeCompare(b.template.name)
            || a.template.id.localeCompare(b.template.id)
            || (a.index - b.index))
        .map((row) => row.template);
}
