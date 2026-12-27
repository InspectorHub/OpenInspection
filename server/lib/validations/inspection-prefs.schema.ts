/**
 * Workflow shortcuts PR — tenant-level inspector editor preferences.
 *
 * Stored as JSON in `tenant_configs.inspection_prefs`. Validated on every
 * PATCH; server applies DEFAULT_INSPECTION_PREFS when the column is NULL
 * or any field is missing.
 */
import { z } from '@hono/zod-openapi';
import { DEFAULT_AGENT_REPAIR_ACCESS } from '../people/agent-repair-access';
import { REPORT_LINK_TTL_MAX_COUNT, resolveReportLinkTtl } from '../report-link-ttl';

export const InspectionPrefsSchema = z.object({
    cloneDefault:       z.enum(['rating', 'rating_notes']),
    /** B-18 — 'keyboard' (default) advances only on keyboard rating; pointer
     *  clicks stay put. Defaulted so pre-existing rows / full-object payloads
     *  without the field stay valid. */
    autoAdvance:        z.enum(['always', 'keyboard', 'off']).default('keyboard'),
    autoAdvanceDelayMs: z.number().int().min(0).max(2000),
    /** #493 — opt-in: a tap rating advances in 'keyboard' mode too. Default off: taps stay deliberate. */
    autoAdvanceTouch:   z.boolean().default(false),
    /** Mobile checklist rating mode: 'speed' (the default — plain checklist
     *  plus the Speed Mode entry, as before list rating existed) or 'inline'
     *  (each checklist row carries its rating levels). Chosen from the
     *  checklist's mode switch; stored with the other editor preferences. */
    mobileRatingMode:   z.enum(['speed', 'inline']).default('speed'),
    pinnedTagIds:       z.array(z.string().min(1)).max(5),
    /** Track H (IA-7 / P-6②) — which defect fields the publish gate REQUIRES.
     *  Rides this prefs endpoint but is STORED in its own
     *  `tenant_configs.require_defect_fields` column (the readiness service
     *  reads it directly). Default LOOSE — gaps warn, not block. */
    requireDefectFields: z.enum(['none', 'location', 'trade', 'both']).default('none'),
    /** IA-35 / IA-73 — whether agents may act on the repair request list.
     *  `off` = no access, `read` = view only (write endpoints refuse),
     *  `readwrite` = full. The default is `DEFAULT_AGENT_REPAIR_ACCESS` (`read`),
     *  the same value enforcement falls back to; see agent-repair-access.ts for why
     *  it is the narrower one. */
    agentRepairAccess: z.enum(['off', 'read', 'readwrite']).default(DEFAULT_AGENT_REPAIR_ACCESS),
    /** IA-36 ⑤ — how long a report link stays usable, as a DURATION (an
     *  absolute date is the only shape that can land in the past). Applied when
     *  a link is MINTED; changing it never touches links already issued.
     *  Default: whatever minting uses for an unset policy (`resolveReportLinkTtl`,
     *  two years since 2026-08-14), so the settings screen, a saved blob and a newly
     *  minted link cannot disagree. Rides this prefs blob (no migration), same as
     *  `agentRepairAccess`. */
    reportLinkTtl: z.union([
        z.literal('never'),
        z.object({
            count: z.number().int().min(1).max(REPORT_LINK_TTL_MAX_COUNT),
            unit: z.enum(['days', 'months', 'years']),
        }),
    ]).default(() => resolveReportLinkTtl(undefined)),
}).openapi('InspectionPrefs');

export type InspectionPrefs = z.infer<typeof InspectionPrefsSchema>;

/**
 * Drop null values (recursively) from a prefs patch before it reaches
 * SQLite `json_patch`: RFC 7396 merge-patch treats a null member as
 * "delete this key", so a null would silently erase the stored
 * preference instead of setting it. No field is nullable today and the
 * patch schema rejects null outright; this is the second lock, so a
 * future nullable field cannot turn a save into a deletion by accident.
 * Clearing a preference, if it is ever wanted, gets an explicit verb.
 */
export function stripNullPatchValues<T>(patch: T): T {
    if (Array.isArray(patch)) {
        const items: unknown[] = patch;
        return items.map((v: unknown) => stripNullPatchValues(v)) as T;
    }
    if (patch === null || typeof patch !== 'object') return patch;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
        if (value === null) continue;
        out[key] = stripNullPatchValues(value);
    }
    return out as T;
}

/**
 * All fields optional - used by PATCH to support partial updates.
 *
 * Built from the unwrapped fields, NOT from `.partial()`: zod keeps a field's
 * `.default()` under `.partial()`, so an omitted field was parsed as present with
 * its default. A PATCH that only touched `autoAdvance` therefore carried
 * `agentRepairAccess: 'readwrite'` and `reportLinkTtl: 'never'` into the merge and
 * silently reset the company's external access policy on every editor-pref save.
 */
const S = InspectionPrefsSchema.shape;
export const InspectionPrefsPatchSchema = z.object({
    cloneDefault:        S.cloneDefault.optional(),
    autoAdvance:         S.autoAdvance.unwrap().optional(),
    autoAdvanceDelayMs:  S.autoAdvanceDelayMs.optional(),
    autoAdvanceTouch:    S.autoAdvanceTouch.unwrap().optional(),
    mobileRatingMode:    S.mobileRatingMode.unwrap().optional(),
    pinnedTagIds:        S.pinnedTagIds.optional(),
    requireDefectFields: S.requireDefectFields.unwrap().optional(),
    agentRepairAccess:   S.agentRepairAccess.unwrap().optional(),
    reportLinkTtl:       S.reportLinkTtl.unwrap().optional(),
}).openapi('InspectionPrefsPatch');

export const DEFAULT_INSPECTION_PREFS: InspectionPrefs = {
    cloneDefault:       'rating_notes',
    autoAdvance:        'keyboard',
    autoAdvanceDelayMs: 200,
    autoAdvanceTouch:   false,
    mobileRatingMode:   'speed',
    pinnedTagIds:       [],
    requireDefectFields: 'none',
    agentRepairAccess:  DEFAULT_AGENT_REPAIR_ACCESS,
    reportLinkTtl:      resolveReportLinkTtl(undefined),
};

/** Merge a possibly-partial DB row with the defaults. */
export function withDefaults(row: Partial<InspectionPrefs> | null | undefined): InspectionPrefs {
    const merged = { ...DEFAULT_INSPECTION_PREFS, ...(row ?? {}) };
    // 'all' (Everything) was offered but never copied more than rating + notes; a stored
    // value reads as what it always did, and the next save rewrites it.
    if ((merged.cloneDefault as string) === 'all') merged.cloneDefault = 'rating_notes';
    return merged;
}
