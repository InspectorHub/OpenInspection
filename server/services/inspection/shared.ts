// Shared module-level types, constants, and pure helpers for the inspection
// service family. Extracted verbatim from the former monolithic
// inspection.service.ts so the facade + every sub-service import a single
// source of truth (fixes the prior drift risk where these helpers were
// duplicated). Behavior-preserving: bodies are byte-identical moves.

import type { z } from 'zod';
import { drizzle } from 'drizzle-orm/d1';
import { and, eq } from 'drizzle-orm';
import { reportVersions } from '../../lib/db/schema';
import { Errors } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { RECOMMENDATION_CATEGORY_IDS } from '../../lib/recommendation-categories';
import { deleteRepairPriceKeys } from '@core/field-ui/shared/repair-price-keys';
import { isDefectTrade, isDefectDeadline, isDefectTimeframe } from '@core/field-ui/shared/defect-fields.types';
import type { InspectionSchema, InspectionRecordSchema, InspectionListQuerySchema, CreateInspectionSchema } from '../../lib/validations/inspection.schema';
import type { TemplateSchemaV2 } from '@core/field-ui/shared/template-schema';

/**
 * An inspection's own frozen structure — the ONE way to read it.
 *
 * ─── Why this exists ────────────────────────────────────────────────────────
 * Four consumers used to fall back to the LIVE `templates.schema` when an
 * inspection had no snapshot, each with its own spelling of the same check.
 * That made the snapshot a convention rather than a guarantee: the next row
 * that missed one silently re-acquired today's template structure and nothing
 * failed. It is the `trade_slug` shape — the mechanism was correct and nothing
 * stopped it being bypassed. A report re-derived that way is not the report the
 * inspector filled in, and there is no signal that it happened.
 *
 * ─── The two ways callers use it, and why they differ ───────────────────────
 * ⚠️ Four callers, two behaviours. Do NOT make them uniform without re-reading
 * this: they are answering different questions.
 *
 *   THROW — `requireTemplateSnapshot`
 *     `inspection-report.service.ts` and `inspection-publish.service.ts`.
 *     They answer "what does this report contain" and "may it be published".
 *     A wrong answer there reaches a client, so a missing snapshot is a 500
 *     (`Errors.Internal`, server/lib/errors.ts) rather than a plausible
 *     document nobody can vouch for. Not a 404 and not a 409: the caller did
 *     nothing wrong, an invariant of ours was violated. The report page's error
 *     boundary shows the failure and the structured log carries the id.
 *
 *   LOG AND DEGRADE — `templateSnapshotSectionsOrNone`
 *     `inspection-photo.service.ts` and the admin bulk-import path. Both build
 *     an item-id → label map and already degrade to using the item id as its
 *     own label. Making them throw would turn a cosmetic degradation into a
 *     broken drawer. Silence is what is forbidden here, not the degradation —
 *     so they log and STOP reading the live template.
 *
 * See #307.
 */
export function parseSnapshot(raw: unknown): { sections: unknown[] } | null {
    if (!raw) return null;
    let parsed: unknown = raw;
    if (typeof raw === 'string') {
        try { parsed = JSON.parse(raw); } catch { return null; }
    }
    if (!parsed || typeof parsed !== 'object') return null;
    const sections = (parsed as { sections?: unknown }).sections;
    // ⚠️ `Array.isArray`, NOT `length > 0`.
    //
    // All four sites tested for a NON-EMPTY sections array, but they were
    // asking "is there anything worth preferring over the live template" — and
    // when both were empty the answer was the same either way, so the
    // distinction never showed. As a REQUIRED check it does show, and
    // length-based presence is wrong: `{ sections: [] }` is what an inspection
    // filled against the blank starter template ("My Inspection Template
    // (Blank)", created by first-run setup in every standalone install)
    // faithfully records. That is a real, correct snapshot of an empty
    // structure, not a missing one, and condemning it would 500 the hub page
    // of a freshly-installed deployment.
    if (!Array.isArray(sections)) return null;
    return parsed as { sections: unknown[] };
}

/**
 * The inspection's own frozen structure, or a loud failure. See the note above.
 *
 * ⚠️ `templateId` is load-bearing, and the two absences it separates are NOT
 * the same fault:
 *
 *   templateId SET, snapshot missing → the row NAMES a template whose structure
 *     it no longer carries. That is the invariant violation this exists to
 *     surface, and the only state the live-template fallback used to paper
 *     over. It throws.
 *
 *   templateId NULL, snapshot missing → the inspection was never built from a
 *     template. There is no lost structure to mourn and nothing to re-acquire;
 *     the fallback never fired for these rows either, because there was no
 *     template row to fall back TO. Throwing here would turn a legitimate
 *     template-less inspection into a 500 on its own report page, which is a
 *     regression rather than a guarantee. It logs and yields no sections,
 *     which is byte-identical to what the old code produced.
 */
export function requireTemplateSnapshot(
    inspection: { id: string; templateId?: string | null; templateSnapshot?: unknown },
    tenantId: string,
): TemplateSchemaV2 {
    const snapshot = parseSnapshot(inspection.templateSnapshot);
    if (snapshot) return snapshot as unknown as TemplateSchemaV2;

    if (inspection.templateId) {
        logger.error('inspection names a template but carries no template snapshot', {
            inspectionId: inspection.id,
            templateId:   inspection.templateId,
            tenantId,
        });
        throw Errors.Internal('This inspection has no template snapshot, so its report structure cannot be resolved.');
    }

    logger.warn('inspection has neither a template nor a snapshot; report has no sections', {
        inspectionId: inspection.id,
        tenantId,
    });
    return { schemaVersion: 2, sections: [] } as unknown as TemplateSchemaV2;
}

/**
 * The snapshot's sections for a label map, or an empty list plus a logged
 * error. Never reads the live template. See the note above for which callers
 * take this and why.
 */
export function templateSnapshotSectionsOrNone<T>(
    inspection: { id: string; templateId?: string | null; templateSnapshot?: unknown },
    tenantId: string,
): T[] {
    const snapshot = parseSnapshot(inspection.templateSnapshot);
    if (snapshot) return snapshot.sections as T[];

    // Same two-absence split as requireTemplateSnapshot, at a lower volume: a
    // row naming a template it cannot honour is an error, a template-less
    // inspection having no sections is simply true.
    if (inspection.templateId) {
        logger.error('inspection names a template but carries no template snapshot; labels degrade to item ids', {
            inspectionId: inspection.id,
            templateId:   inspection.templateId,
            tenantId,
        });
    }
    return [];
}

/**
 * Media Studio (cover crop) — resolves the cover image URL, preferring the
 * baked cropped derivative (`coverImageKey`) over the uncropped source
 * (`coverPhotoId`). Returns null when neither is set.
 */
export function resolveCoverUrl(
  ins: { coverImageKey?: string | null; coverPhotoId?: string | null },
  makePhotoUrl: (key: string) => string,
): string | null {
  const key = ins.coverImageKey ?? ins.coverPhotoId;
  return key ? makePhotoUrl(key) : null;
}


/**
 * Sprint 2 S2-3 — sanitize the per-defect fields on every inspection-results
 * write. Mutates the supplied `data` record in place.
 *
 *   - `recommendationId` must be one of {@link RECOMMENDATION_CATEGORY_IDS};
 *     unknown slugs are dropped (set to null) so an outdated client doesn't
 *     poison the JSON payload.
 *   - repair-price keys are removed outright, on the item entry and on every
 *     defect row, canned or custom (`packages/field-ui/src/shared/repair-price-keys.ts`).
 *
 * The price keys are DELETED, not normalized. Normalizing one is the sanitizer
 * saying the key belongs here and only its value was wrong — the shape of an
 * accepted capability — and there is no legal repair price to normalize toward.
 *
 * The sanitizer is intentionally lossy + per-row: a single malformed defect
 * does not reject the whole patch. Rejecting the write outright was considered
 * and refused — the entry also carries the rating, the notes and the photos,
 * and an offline client replaying a queued payload that still holds a stale
 * price would lose the inspector's whole entry over a field no screen offers.
 * The surface that DOES have a request boundary (the template write) rejects
 * loudly instead; see `server/lib/validations/template.schema.ts`.
 */
export function sanitizeDefectStates(data: Record<string, unknown>): void {
    const validSlugs = new Set<string>(RECOMMENDATION_CATEGORY_IDS);
    for (const key of Object.keys(data)) {
        const entry = data[key] as {
            tabs?: { defects?: unknown };
            customComments?: { defects?: unknown };
        } | null | undefined;
        if (!entry || typeof entry !== 'object') continue;
        // Item-level estimate — no defect tab required to reach it.
        deleteRepairPriceKeys(entry);
        // A field-authored custom defect is a defect row too, and the repair
        // list read it by the same key names.
        const customDefects = entry.customComments?.defects;
        if (Array.isArray(customDefects)) {
            for (const c of customDefects as Array<Record<string, unknown>>) {
                if (!c || typeof c !== 'object') continue;
                deleteRepairPriceKeys(c);
                // Same field, same vocabulary, same PATCH as the canned rows
                // below — so, the same rule. This is the only check between the
                // client and the JSON blob.
                if ('trade' in c) {
                    c.trade = isDefectTrade(c.trade) ? c.trade : null;
                }
            }
        }
        const defects = entry.tabs?.defects;
        if (!Array.isArray(defects)) continue;
        for (const d of defects as Array<Record<string, unknown>>) {
            if (!d || typeof d !== 'object') continue;
            // recommendationId — string slug or null
            if ('recommendationId' in d) {
                const v = d.recommendationId;
                d.recommendationId = (typeof v === 'string' && validSlugs.has(v)) ? v : null;
            }
            deleteRepairPriceKeys(d);
            // trade / deadline / timeframe — enum or null (drop unknown values)
            if ('trade' in d) {
                d.trade = isDefectTrade(d.trade) ? d.trade : null;
            }
            if ('deadline' in d) {
                d.deadline = isDefectDeadline(d.deadline) ? d.deadline : null;
            }
            if ('timeframe' in d) {
                d.timeframe = isDefectTimeframe(d.timeframe) ? d.timeframe : null;
            }
        }
    }
}

// `fireAutomation` moved to ./automation-fire (this file sits on the size
// ratchet). Re-exported so every existing `from './shared'` import path — and
// the specs that `vi.mock` this module — keep working unchanged.
export { fireAutomation } from './automation-fire';

// Publish-readiness + canned-ranking helpers live in sibling modules (size
// ratchet). Re-exported so every existing `from './shared'` import path keeps
// working unchanged.
export { resolveDefectMustacheVars, resolveRequireDefectFields, computePublishReadinessFromState } from './shared-publish-readiness';
export type { RequireDefectFields, PublishReadiness } from './shared-publish-readiness';
export { rankCannedCommentsForItem } from './shared-canned-ranking';
export type { CannedCommentLike } from './shared-canned-ranking';

/**
 * Which report trigger a publish should fire. The first publish of an
 * inspection is `report.published`; any later re-publish (a prior
 * report_versions row already exists) is `report.amended`, so amendment
 * notifications get their own template + change summary instead of looking
 * like a duplicate "report ready" mail. Called BEFORE the new snapshot row is
 * written, so "a prior row exists" == "this publish produces version ≥ 2".
 */
export async function resolvePublishTrigger(
    db: D1Database,
    tenantId: string,
    inspectionId: string,
    reportId?: string,
): Promise<'report.published' | 'report.amended'> {
    // "A prior version exists" is a question about THIS deliverable. Asked of
    // the whole inspection, the radon report's first publish reads as an
    // amendment because the standard report was published on Tuesday — and the
    // client gets a "your report was updated" notice about a document they have
    // never seen.
    const prior = await drizzle(db)
        .select({ id: reportVersions.id })
        .from(reportVersions)
        .where(and(
            eq(reportVersions.tenantId, tenantId),
            reportId
                ? eq(reportVersions.reportId, reportId)
                : eq(reportVersions.inspectionId, inspectionId),
        ))
        .limit(1)
        .get();
    return prior ? 'report.amended' : 'report.published';
}

// mapRatingSystemLevels moved to ../lib/map-rating-levels (B-18: pure +
// unit-tested so the pausesAdvance passthrough can't silently regress).


export type Inspection = z.infer<typeof InspectionSchema>;
/**
 * The inspection record as a create/read returns it: the `Inspection` header
 * plus the row columns (all optional in the type). `createInspectionOnce`
 * and `findInspectionById` return this — the row really carries the frozen
 * `templateSnapshot` / `templateSnapshotVersion`, and the short DTO hid
 * them from the rating-model creation tests (PR #551 CI, type-check app).
 */
export type InspectionRecord = z.infer<typeof InspectionRecordSchema>;
export type InspectionListParams = z.infer<typeof InspectionListQuerySchema>;
export type CreateInspectionData = z.infer<typeof CreateInspectionSchema>;

/** Round-2 backlog G1 — Property Facts strip payload. Mirrors the canonical
 *  Zod shape declared in inspection.schema.ts (PropertyFactsSchema). */
export type PropertyFactFoundation = 'basement' | 'slab' | 'crawlspace' | 'other';
export interface PropertyFacts {
    yearBuilt:      number | null;
    sqft:           number | null;
    foundationType: PropertyFactFoundation | null;
    lotSize:        string | null;
    bedrooms:       number | null;
    bathrooms:      number | null;
}

/**
 * Input accepted by InspectionCoreService.createInspection(Once) and
 * completeInterruptedCreate. The API schema requires templateId, but the
 * core treats it as optional (no template → no snapshot, templateId stored
 * null); and the zod input type keeps the pre-default optionality
 * (clientName/clientEmail/addressZip) the output type loses to .default() /
 * .transform(). The API route still enforces templateId via the zod schema —
 * this only describes what the core accepts.
 */
export type CoreCreateInspectionData = Omit<z.input<typeof CreateInspectionSchema>, 'templateId'> & {
    templateId?: string | undefined;
};

/**
 * Input accepted by updatePropertyFacts (facade and implementation share
 * this shape). The six dedicated columns plus the open-ended `metadata`
 * envelope for non-dedicated preset fields, and the `unit`/`county` text
 * columns. The return stays the six-field PropertyFacts.
 */
export interface UpdatePropertyFactsInput {
    yearBuilt?:       number | null | undefined;
    sqft?:            number | null | undefined;
    foundationType?:  PropertyFactFoundation | null | undefined;
    lotSize?:         string | null | undefined;
    bedrooms?:        number | null | undefined;
    bathrooms?:       number | null | undefined;
    // Real text columns on `inspections`, autofilled at intake and editable
    // in the Property Facts strip. `unit` is the suite/unit designation;
    // `county` the property's county. Mirror lotSize's write path.
    unit?:            string | null | undefined;
    county?:          string | null | undefined;
    // Commercial PCA Phase T — tier elevation from the editor.
    reportTier?:      'light_commercial' | 'full_pca' | null | undefined;
    // Commercial PCA Phase T — commercial subtype capture from the editor.
    // Plain text column (org-custom subtypes exist alongside the 6 locked
    // platform ids) — mirrors reportTier's write path exactly.
    commercialSubtype?: string | null | undefined;
    // Non-dedicated commercial subtype-preset fields (nra, floorCount,
    // occupancyClass, sprinklered, gla, dockCount, ...). Open-ended id set
    // (org-custom subtypes), so they persist into the property_facts JSON
    // envelope rather than dedicated columns. Read-modify-write, mirroring
    // updatePcaNarrative; null clears a key. building-profile.ts reads the
    // envelope back (facts[f.id] ?? dedicated[f.id]). See design doc
    // 2026-07-13-oi-property-facts-commercial-persist.
    metadata?:        Record<string, string | number | boolean | null> | undefined;
}
