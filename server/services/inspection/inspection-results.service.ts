import { eq, and } from 'drizzle-orm';
import { normalizeStoredObject } from '../../lib/stored-json';
import { inspections, inspectionResults, reports } from '../../lib/db/schema';
import { resolveAddressedResultsRow } from '../../lib/inspection/reports';
import { DEFAULT_FIVE_RATING_LEVELS } from '../../lib/report-utils';
import { Errors } from '../../lib/errors';
import { sanitizeDefectStates, type PropertyFacts, type PropertyFactFoundation, type UpdatePropertyFactsInput } from './shared';
import { InspectionSubService } from './base';
import { appendDeviation as appendDeviationPure, type DeviationInput } from '../../lib/pca-deviations';

/**
 * Inspection results writes: field results merge, property-facts read/write,
 * per-inspection template snapshot replacement, and rating-system switch
 * (remap / clear). Extracted verbatim from InspectionService. Self-contained
 * (getPropertyFacts is called internally by updatePropertyFacts).
 */
export class InspectionResultsService extends InspectionSubService {
    /**
     * Round-2 backlog G1 — return the Property Facts strip
     * payload for a single inspection. Each field is null when the inspector
     * hasn't filled it in yet so the UI can show its "—" placeholder.
     */
    async getPropertyFacts(id: string, tenantId: string): Promise<PropertyFacts> {
        const db = this.getDrizzle();
        const row = await db.select({
            yearBuilt:      inspections.yearBuilt,
            sqft:           inspections.sqft,
            foundationType: inspections.foundationType,
            lotSize:        inspections.lotSize,
            bedrooms:       inspections.bedrooms,
            bathrooms:      inspections.bathrooms,
        }).from(inspections)
          .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId)))
          .get();
        if (!row) throw Errors.NotFound('Inspection not found');
        // Foundation column is free-text in SQLite; coerce to the canonical
        // four-value enum so the API response schema validates. Anything
        // unexpected falls back to 'other'.
        const allowedFoundations: ReadonlyArray<PropertyFactFoundation> =
            ['basement', 'slab', 'crawlspace', 'other'] as const;
        const ft = row.foundationType ?? null;
        const foundationType: PropertyFactFoundation | null = ft === null
            ? null
            : (allowedFoundations.includes(ft as PropertyFactFoundation) ? (ft as PropertyFactFoundation) : 'other');
        return {
            yearBuilt:      row.yearBuilt      ?? null,
            sqft:           row.sqft           ?? null,
            foundationType,
            lotSize:        row.lotSize        ?? null,
            bedrooms:       row.bedrooms       ?? null,
            bathrooms:      row.bathrooms      ?? null,
        };
    }

    /**
     * Round-2 backlog G1 — patch the six Property Facts columns in a single
     * write. Undefined keys are skipped (so the caller can save one field at
     * a time without clobbering the others). Null values clear the field.
     * Returns the resulting facts row so the UI doesn't need a re-fetch.
     */
    async updatePropertyFacts(id: string, tenantId: string, facts: UpdatePropertyFactsInput): Promise<PropertyFacts> {
        const db = this.getDrizzle();
        const existing = await db.select({ id: inspections.id }).from(inspections)
            .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId)))
            .get();
        if (!existing) throw Errors.NotFound('Inspection not found');

        const update: Partial<typeof inspections.$inferInsert> = {};
        if (facts.yearBuilt      !== undefined) update.yearBuilt      = facts.yearBuilt;
        if (facts.sqft           !== undefined) update.sqft           = facts.sqft;
        if (facts.foundationType !== undefined) update.foundationType = facts.foundationType;
        if (facts.lotSize        !== undefined) update.lotSize        = facts.lotSize;
        if (facts.bedrooms       !== undefined) update.bedrooms       = facts.bedrooms;
        if (facts.bathrooms      !== undefined) update.bathrooms      = facts.bathrooms;
        if (facts.unit           !== undefined) update.unit           = facts.unit;
        if (facts.county         !== undefined) update.county         = facts.county;
        if (facts.reportTier     !== undefined) update.reportTier     = facts.reportTier;
        if (facts.commercialSubtype !== undefined) update.commercialSubtype = facts.commercialSubtype;

        if (Object.keys(update).length > 0) {
            await db.update(inspections).set(update)
                .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId)));
        }

        // Merge the non-dedicated preset fields into the property_facts JSON
        // envelope (read-modify-write, mirroring updatePcaNarrative). Only
        // touched when the caller supplies `metadata`, so a strip-only patch
        // leaves the envelope untouched. null clears a key.
        if (facts.metadata !== undefined) {
            const row = await db.select({ propertyFacts: inspections.propertyFacts })
                .from(inspections)
                .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId)))
                .get();
            const merged: Record<string, unknown> = { ...(row?.propertyFacts ?? {}) };
            for (const [k, v] of Object.entries(facts.metadata)) {
                if (v === null) delete merged[k]; else merged[k] = v;
            }
            await db.update(inspections).set({ propertyFacts: merged })
                .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId)));
        }

        return this.getPropertyFacts(id, tenantId);
    }

    /**
     * Commercial PCA Phase S — persist the PCA report narrative blocks.
     * Mirrors updatePropertyFacts: raw drizzle write scoped by id + tenantId.
     * The caller (the PATCH /pca-narrative handler) has already merged the
     * provided keys onto the stored object, so this is a whole-column
     * overwrite of `pca_narrative`.
     */
    async updatePcaNarrative(id: string, tenantId: string, value: Record<string, string>): Promise<void> {
        const db = this.getDrizzle();
        const existing = await db.select({ id: inspections.id }).from(inspections)
            .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId)))
            .get();
        if (!existing) throw Errors.NotFound('Inspection not found');

        await db.update(inspections).set({ pcaNarrative: value })
            .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId)));
    }

    /**
     * Commercial PCA Phase M — append a deviation disclosure to the
     * inspection's Deviations store (Phase S, ASTM §11.4.3). Read-modify-write
     * mirrors updatePcaNarrative exactly: whole-column overwrite of
     * `deviations`, tenant-scoped. The actual merge is delegated to the pure,
     * idempotent `appendDeviation` helper (server/lib/pca-deviations.ts) so
     * repeated calls (e.g. re-declining a PSQ) never duplicate rows.
     */
    async appendDeviation(id: string, tenantId: string, input: DeviationInput): Promise<void> {
        const db = this.getDrizzle();
        const existing = await db.select({ deviations: inspections.deviations }).from(inspections)
            .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId)))
            .get();
        if (!existing) throw Errors.NotFound('Inspection not found');

        const next = appendDeviationPure(existing.deviations, input);
        await db.update(inspections).set({ deviations: next })
            .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId)));
    }

    /**
     * Updates an inspection's results.
     */
    async updateResults(id: string, tenantId: string, data: Record<string, unknown>) {
        const db = this.getDrizzle();
        const inspection = await db.select().from(inspections)
            .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId)))
            .get();
        if (!inspection) {
            throw Errors.NotFound('Inspection not found or access denied');
        }

        // Sprint 2 S2-3 / S2-4 — validate the per-defect recommendation slug
        // and estimate range fields before persisting. Unknown slugs are
        // dropped (silently — the legacy fields stay intact); negative or
        // non-finite cents collapse to null. This guards the JSON payload
        // without rejecting the entire write on a single bad row.
        sanitizeDefectStates(data);

        // Unnamed means the primary report: its row, never a sibling's.
        const { report, row: existing } = await resolveAddressedResultsRow(db, tenantId, id);

        if (existing) {
            const mergedData = { ...(existing.data as Record<string, unknown>), ...data };
            await db.update(inspectionResults).set({ data: mergedData, lastSyncedAt: new Date() }).where(and(eq(inspectionResults.id, existing.id), eq(inspectionResults.tenantId, tenantId)));
        } else {
            // Rating-model scheme v11.6, §2 — when seeding an
            // inspection_results row for the first time, freeze the standard
            // from the inspection's snapshot (embedded standard if it has
            // one, else the default five-level). Never from the library row:
            // a later library edit must not move this inspection's buttons.
            // ratingSystemId stays null — no library row is involved.
            const snapshot = inspection.templateSnapshot as unknown as
                | { ratingSystem?: { name?: string; levels?: unknown[] } }
                | null;
            const embeddedLevels = snapshot?.ratingSystem?.levels;
            const ratingSystemSnapshot = Array.isArray(embeddedLevels) && embeddedLevels.length > 0
                ? {
                    name: snapshot?.ratingSystem?.name ?? null,
                    levels: embeddedLevels,
                }
                : {
                    name: 'Standard 5-Level',
                    levels: DEFAULT_FIVE_RATING_LEVELS,
                };
            const insertValues = {
                id: crypto.randomUUID(),
                inspectionId: id,
                tenantId,
                ...(report ? { reportId: report.id } : {}),
                data,
                lastSyncedAt: new Date(),
                ratingSystemId: null,
                ratingSystemSnapshot: ratingSystemSnapshot as never,
            };
            await db.insert(inspectionResults).values(insertValues);
        }
    }

    /**
     * Feature: inline template-snapshot edit.
     *
     * Replaces the per-inspection template snapshot wholesale — used by the
     * editor when an inspector swaps rating system, adds/removes sections or
     * items, or otherwise tailors the report structure for one job without
     * touching the source template row. Validation happens upstream at the
     * Zod boundary, so by the time we land here `snapshot` is a parsed v2
     * schema object; the JSON-mode column serialises it on write.
     */
    async updateTemplateSnapshot(id: string, tenantId: string, snapshot: unknown, reportId?: string) {
        const db = this.getDrizzle();
        const row = await db.select({ id: inspections.id }).from(inspections)
            .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId)))
            .get();
        if (!row) throw Errors.NotFound('Inspection not found or access denied');
        if (reportId) {
            // #519 — a named ANCILLARY report carries its own snapshot;
            // structural edits made while editing it land there, never on
            // the inspection's (primary) snapshot. The report must belong to
            // this inspection in this tenant, or the write is refused
            // outright.
            //
            // The PRIMARY report is the exception: its structure IS the
            // inspection snapshot — the unnamed editor and live sync read
            // that copy — so a named-primary edit writes there too. Writing
            // `reports.templateSnapshot` for the primary would fork the two:
            // rendering prefers the report copy, so later ordinary edits
            // would save successfully yet never change the rendered report.
            const report = await db.select({ id: reports.id, kind: reports.kind }).from(reports)
                .where(and(
                    eq(reports.id, reportId),
                    eq(reports.inspectionId, id),
                    eq(reports.tenantId, tenantId),
                ))
                .get();
            if (!report) throw Errors.NotFound('Report not found or access denied');
            if (report.kind !== 'primary') {
                await db.update(reports)
                    .set({ templateSnapshot: snapshot })
                    .where(and(eq(reports.id, reportId), eq(reports.tenantId, tenantId)));
                return;
            }
            // Clear any forked primary copy an earlier named edit left
            // behind, so rendering falls back to the inspection snapshot
            // this write is about to replace.
            await db.update(reports)
                .set({ templateSnapshot: null })
                .where(and(eq(reports.id, reportId), eq(reports.tenantId, tenantId)));
        }
        await db.update(inspections)
            .set({ templateSnapshot: snapshot })
            .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId)));
        if (!reportId) {
            // Same fork, healed from the ordinary path: a primary report
            // copy left by a named edit would keep winning at render time
            // over the inspection snapshot just written.
            await db.update(reports)
                .set({ templateSnapshot: null })
                .where(and(
                    eq(reports.inspectionId, id),
                    eq(reports.tenantId, tenantId),
                    eq(reports.kind, 'primary'),
                ));
        }
    }

    /**
     * Feature #20 phase 2 — swap the rating system on a per-inspection
     * snapshot, with controlled handling of already-saved item ratings.
     *
     * Mode:
     *   'remap'  — try to map each existing rating to the new system by
     *              severity bucket (good / marginal / significant). Levels
     *              whose bucket has no match in the new system are cleared.
     *   'clear'  — wipe every rating; preserve notes, photos, custom
     *              comments.
     *
     * Also clears inspection_results.ratingSystemSnapshot so getReportData
     * picks the new system from the template snapshot on the next read,
     * and re-freezes against the new system on the next write.
     */
    async switchRatingSystem(
        id: string,
        tenantId: string,
        ratingSystemId: string,
        mode: 'remap' | 'clear',
    ): Promise<{ remapped: number; cleared: number; total: number }> {
        const db = this.getDrizzle();
        const inspection = await db.select().from(inspections)
            .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId)))
            .get();
        if (!inspection) throw Errors.NotFound('Inspection not found or access denied');

        const { ratingSystems } = await import('../../lib/db/schema');
        const sysRow = await db.select().from(ratingSystems)
            .where(and(eq(ratingSystems.id, ratingSystemId), eq(ratingSystems.tenantId, tenantId)))
            .get();
        if (!sysRow) throw Errors.NotFound('Rating system not found');

        type SeedLevel = { id?: string; abbreviation?: string; label: string; color?: string; severity: string; isDefect?: boolean };
        const rawLevels = sysRow.levels as unknown;
        const newLevels: SeedLevel[] = typeof rawLevels === 'string' ? JSON.parse(rawLevels) as SeedLevel[] : rawLevels as SeedLevel[];

        // Build new embedded rating system for the snapshot — `rating_systems.levels`
        // now stores the canonical `{ abbreviation, severity, isDefect }` shape
        // directly (module F), so no bucket→severity translation is needed.
        const newSnapLevels = newLevels.map(l => ({
            id:           l.label,
            label:        l.label,
            ...(l.abbreviation ? { abbreviation: l.abbreviation } : {}),
            ...(l.color ? { color: l.color } : {}),
            severity:     l.severity as 'good' | 'marginal' | 'significant' | 'minor',
            isDefect:     l.isDefect ?? l.severity === 'significant',
        }));

        // Build remap: old level label/id → new level id, matched by severity.
        const oldSnapshot = (normalizeStoredObject(inspection.templateSnapshot) ?? {}) as { ratingSystem?: { levels?: Array<{ id: string; label?: string; severity?: string }> }; [k: string]: unknown };
        const oldLevels = oldSnapshot.ratingSystem?.levels ?? [];
        const remap = new Map<string, string | null>();
        for (const oldL of oldLevels) {
            const newL = oldL.severity ? newLevels.find(n => n.severity === oldL.severity) : null;
            remap.set(oldL.id, newL?.label ?? null);
            if (oldL.label && oldL.label !== oldL.id) remap.set(oldL.label, newL?.label ?? null);
        }

        // Overwrite snapshot
        const newSnapshot = {
            ...oldSnapshot,
            ratingSystem: {
                name:           sysRow.name,
                defaultLevelId: newSnapLevels[0]?.id,
                levels:         newSnapLevels,
            },
        };
        await db.update(inspections)
            .set({ templateSnapshot: newSnapshot })
            .where(and(eq(inspections.id, id), eq(inspections.tenantId, tenantId)));

        // Rewrite per-item ratings on the primary report's results row (this
        // switch rewrites the inspection snapshot, which is its structure).
        const { row: existing } = await resolveAddressedResultsRow(db, tenantId, id);
        let remapped = 0, cleared = 0, total = 0;
        if (existing) {
            const data = { ...(existing.data as Record<string, Record<string, unknown>>) };
            for (const itemId of Object.keys(data)) {
                const it = data[itemId];
                if (!it || !('rating' in it)) continue;
                const oldRating = it.rating as string | null | undefined;
                if (!oldRating) continue;
                total++;
                if (mode === 'clear') {
                    it.rating = null;
                    cleared++;
                } else {
                    const next = remap.has(oldRating) ? remap.get(oldRating) : null;
                    if (next) {
                        it.rating = next;
                        remapped++;
                    } else {
                        it.rating = null;
                        cleared++;
                    }
                }
            }
            // Clear the ratingSystemSnapshot freeze so the new one re-freezes
            // on the next write.
            await db.update(inspectionResults).set({
                data,
                ratingSystemId: null as never,
                ratingSystemSnapshot: null as never,
                lastSyncedAt: new Date(),
            }).where(and(eq(inspectionResults.id, existing.id), eq(inspectionResults.tenantId, tenantId)));
        }

        return { remapped, cleared, total };
    }
}
