/**
 * Sprint 2 S2-1 — RatingSystemService.
 *
 * Tenant-scoped CRUD over the `rating_systems` table. Levels are stored
 * inline as JSON on the row itself (no separate `rating_levels` table)
 * because: (a) every read path needs the full level list, (b) row count
 * per system is at most 10, and (c) Drizzle lacks first-class array-of-
 * relations support on D1, so the join query was strictly slower.
 *
 * Seed systems (`isSeed = true`) are immutable — clone first, then edit.
 * Default systems (`isDefault = true`) are returned by `getDefault()` for
 * templates that don't bind a specific system. Setting a new default
 * automatically clears the flag on any other system inside the tenant.
 */
import { drizzle } from 'drizzle-orm/d1';
import { and, desc, eq, ne, or } from 'drizzle-orm';
import { ratingSystems, templates } from '../lib/db/schema';
import { Errors } from '../lib/errors';
import { logger } from '../lib/logger';
import { mapRatingSystemLevels } from '../lib/map-rating-levels';
import { DEFAULT_FIVE_RATING_LEVELS, type RatingLevel as ReportRatingLevel } from '../lib/report-utils';
import { computePendingConfirm, computeTemplateBackfill } from '@core/field-ui/shared/rating-backfill';
import { findOrderDeviation, resolveItemLevels } from '@core/field-ui/shared/rating-levels';
import type { TemplateItem, TemplateSection } from '@core/field-ui/shared/template-schema';
import { normalizeStoredJson } from '../lib/stored-json';
import type { RequestScope } from '../lib/request-scope';
import { TemplateService } from './template.service';
import { RATING_SYSTEM_SEEDS } from '../data/rating-system-seeds';
import type {
    CreateRatingSystemInput,
    UpdateRatingSystemInput,
    RatingLevel,
    RatingLevelInput,
} from '../lib/validations/rating-system.schema';

export interface RatingSystemRecord {
    id:          string;
    tenantId:    string;
    name:        string;
    slug:        string;
    description: string | null;
    levels:      RatingLevel[];
    isDefault:   boolean;
    isSeed:      boolean;
    /** Rating-model scheme v11.6, §8 — the owner confirmed this row's current
     *  level order even though it deviates from good-to-bad. */
    orderDeviationConfirmed: boolean;
    createdAt:   number;
    updatedAt:   number;
}

/** Normalize an incoming level array — assign UUIDs + display order. */
function normalizeLevels(input: RatingLevelInput[]): RatingLevel[] {
    return input.map((lvl, idx) => ({
        id:           lvl.id ?? crypto.randomUUID(),
        abbreviation: lvl.abbreviation,
        label:        lvl.label,
        color:        lvl.color,
        severity:     lvl.severity,
        isDefect:     lvl.isDefect ?? false,
        ...(lvl.pausesAdvance !== undefined ? { pausesAdvance: lvl.pausesAdvance } : {}),
        ...(lvl.hotkey !== undefined ? { hotkey: lvl.hotkey } : {}),
        order:  lvl.order ?? idx,
    }));
}

function rowToRecord(row: typeof ratingSystems.$inferSelect): RatingSystemRecord {
    // Drizzle's `mode: 'json'` parses on read but tolerates raw strings.
    let levels: RatingLevel[] = [];
    const raw = row.levels as unknown;
    if (Array.isArray(raw)) {
        levels = raw as RatingLevel[];
    } else if (typeof raw === 'string') {
        try { levels = JSON.parse(raw) as RatingLevel[]; }
        catch { levels = []; }
    }
    levels.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    return {
        id:          row.id as string,
        tenantId:    row.tenantId as string,
        name:        row.name as string,
        slug:        row.slug as string,
        description: row.description as string | null,
        levels,
        isDefault:   Boolean(row.isDefault),
        isSeed:      Boolean(row.isSeed),
        orderDeviationConfirmed: Boolean(row.orderDeviationConfirmed),
        createdAt:   Number(row.createdAt),
        updatedAt:   Number(row.updatedAt),
    };
}

/** The levels of a template schema's embedded standard, or null when it has none. */
function embeddedStandardLevels(schema: unknown): Array<Record<string, unknown>> | null {
    const rs = (schema as { ratingSystem?: { levels?: unknown } } | null)?.ratingSystem;
    if (rs && Array.isArray(rs.levels) && rs.levels.length > 0) return rs.levels as Array<Record<string, unknown>>;
    return null;
}

/**
 * §5 trial outcome counts for a backfilled section list: rich items without
 * a marker follow the new standard; marked items keep their words; order
 * deviations and guessed defect words are counted among the marked items.
 */
function countTrialOutcomes(
    sections: readonly TemplateSection[],
    standardLevels: readonly ReportRatingLevel[],
): { follow: number; custom: number; orderDeviating: number; guessed: number } {
    let follow = 0;
    let custom = 0;
    let orderDeviating = 0;
    let guessed = 0;
    for (const section of sections) {
        for (const item of section.items) {
            if (item.type !== 'rich') continue;
            const marker = (item as TemplateItem).ratingCustom;
            if (!marker) { follow += 1; continue; }
            custom += 1;
            guessed += marker.pendingDefectReview?.length ?? 0;
            if (!marker.orderDeviationConfirmed) {
                const resolved = resolveItemLevels(standardLevels, {
                    ratingOptions: item.ratingOptions,
                    ratingCustom: marker,
                });
                if (!findOrderDeviation(resolved).ok) orderDeviating += 1;
            }
        }
    }
    return { follow, custom, orderDeviating, guessed };
}

export class RatingSystemService {
    /**
     * `readScope` shares the creation-standard resolution across the several
     * calls one import replay makes for the same template (see
     * REPLAY_READ_SCOPE): without it an 8-inspection package resolves the same
     * binding and tenant default 8 times (offline-import budget). Absent on
     * ordinary requests, which resolve per inspection as before. The key
     * carries the binding the caller already holds, so a template whose
     * binding changed re-resolves instead of serving the old standard.
     */
    constructor(private db: D1Database, private readScope?: RequestScope) {}

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private getDrizzle() { return drizzle(this.db as any); }

    /** All systems visible to a tenant — seeds + tenant-owned. Sorted: default first, then seeds, then alpha. */
    async list(tenantId: string): Promise<RatingSystemRecord[]> {
        const db = this.getDrizzle();
        const rows = await db.select().from(ratingSystems)
            .where(eq(ratingSystems.tenantId, tenantId))
            .all();
        const records = rows.map(rowToRecord);
        records.sort((a, b) => {
            if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
            if (a.isSeed   !== b.isSeed)    return a.isSeed   ? -1 : 1;
            return a.name.localeCompare(b.name);
        });
        return records;
    }

    /** Single system by id, scoped to the tenant. */
    async get(id: string, tenantId: string): Promise<RatingSystemRecord | null> {
        const db = this.getDrizzle();
        const row = await db.select().from(ratingSystems)
            .where(and(eq(ratingSystems.id, id), eq(ratingSystems.tenantId, tenantId)))
            .get();
        return row ? rowToRecord(row) : null;
    }

    /** Tenant default — the single row marked isDefault=true, or the first seed as fallback. One round trip: the
     *  default sorts first, else the earliest seed. The old two-query form cost a second read on every tenant
     *  without a default — which is every legacy template's inspection creation (offline-import budget). */
    async getDefault(tenantId: string): Promise<RatingSystemRecord | null> {
        const db = this.getDrizzle();
        const row = await db.select().from(ratingSystems)
            .where(and(eq(ratingSystems.tenantId, tenantId), or(eq(ratingSystems.isDefault, true), eq(ratingSystems.isSeed, true))))
            .orderBy(desc(ratingSystems.isDefault), ratingSystems.createdAt)
            .limit(1)
            .get();
        return row ? rowToRecord(row) : null;
    }

    /** Resolve the rating system the inspection-edit page should use for a template.
     *  `knownRatingSystemId` is the template row's binding when the caller already holds the row: `undefined`
     *  means unknown (read it), `null` means known to bind nothing, a string is the bound id. Passing it
     *  saves a re-read of a row the creation paths already fetched (offline-import budget). */
    async resolveForTemplate(templateId: string | null, tenantId: string, knownRatingSystemId?: string | null): Promise<RatingSystemRecord | null> {
        if (!templateId) return this.getDefault(tenantId);
        const ratingSystemId = knownRatingSystemId !== undefined
            ? knownRatingSystemId
            : await this.readTemplateBinding(templateId, tenantId);
        if (ratingSystemId) {
            const sys = await this.get(ratingSystemId, tenantId);
            if (sys) return sys;
        }
        return this.getDefault(tenantId);
    }

    /** The template row's `ratingSystemId`, or null when it binds nothing. One narrow read. */
    private async readTemplateBinding(templateId: string, tenantId: string): Promise<string | null> {
        const db = this.getDrizzle();
        const tpl = await db.select({ ratingSystemId: templates.ratingSystemId })
            .from(templates)
            .where(and(eq(templates.id, templateId), eq(templates.tenantId, tenantId)))
            .get();
        return tpl?.ratingSystemId ?? null;
    }

    /**
     * Rating-model scheme v11.6, §2 — the standard to embed into a new
     * inspection's snapshot: the library row the template binds, else the
     * tenant default, else the default five-level preset. Levels are mapped
     * into the template-schema shape (sorted, severity normalised).
     */
    async resolveCreationStandard(tenantId: string, templateId: string | null, knownRatingSystemId?: string | null): Promise<{ name: string; levels: ReportRatingLevel[] }> {
        const resolve = async (): Promise<{ name: string; levels: ReportRatingLevel[] }> => {
            const row = await this.resolveForTemplate(templateId, tenantId, knownRatingSystemId);
            if (row) return { name: row.name, levels: mapRatingSystemLevels(row.levels as unknown as Array<Record<string, unknown>>) };
            return { name: 'Standard 5-Level', levels: DEFAULT_FIVE_RATING_LEVELS };
        };
        if (!this.readScope) return resolve();
        return this.readScope.once(`rating-standard:${tenantId}:${templateId ?? 'none'}:${knownRatingSystemId ?? '?'}`, resolve);
    }

    /**
     * Rating-model scheme v11.6, §2 — embed the resolved standard into a new
     * inspection's snapshot copy. A snapshot that already carries an embedded
     * standard is returned unchanged; otherwise the standard resolves
     * library row → tenant default → default five-level and is embedded, so
     * the inspection is frozen from birth and never reads the live library row.
     * A snapshot that is not a document at all (an unreadable template value)
     * is carried across unchanged: there is nothing to embed into, and a bad
     * row stays visible instead of silently vanishing.
     */
    async embedCreationStandard(tenantId: string, templateId: string | null, snapshot: unknown, knownRatingSystemId?: string | null): Promise<unknown> {
        const rs = (snapshot as { ratingSystem?: { levels?: unknown } } | null)?.ratingSystem;
        if (Array.isArray(rs?.levels) && rs.levels.length > 0) return snapshot;
        if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) return snapshot;
        const standard = await this.resolveCreationStandard(tenantId, templateId, knownRatingSystemId);
        return { ...(snapshot as Record<string, unknown>), ratingSystem: standard };
    }

    // ── Rating-model scheme v11.6, §5/§6/§9 — backfill, bulk apply, guardrail ──

    /**
     * A template that still resolves through a library row because it has
     * never been backfilled (no embedded standard). `via` names how the
     * resolution reaches the row: the template binds it, or it has no binding
     * and no standard and this row is the tenant default.
     */
    async dependentTemplates(systemId: string, tenantId: string): Promise<Array<{ id: string; name: string; via: 'bound' | 'default' }>> {
        const sys = await this.get(systemId, tenantId);
        if (!sys) throw Errors.NotFound('Rating system not found');
        const def = await this.getDefault(tenantId);
        const isDefaultRow = def?.id === systemId;
        const db = this.getDrizzle();
        const rows = await db.select({ id: templates.id, name: templates.name, ratingSystemId: templates.ratingSystemId, schema: templates.schema })
            .from(templates)
            .where(eq(templates.tenantId, tenantId))
            .all();
        const out: Array<{ id: string; name: string; via: 'bound' | 'default' }> = [];
        for (const row of rows) {
            // Backfilled templates resolve via their embedded standard.
            if (embeddedStandardLevels(normalizeStoredJson(row.schema) ?? row.schema)) continue;
            if (row.ratingSystemId === systemId) {
                out.push({ id: row.id as string, name: row.name as string, via: 'bound' });
            } else if (!row.ratingSystemId && isDefaultRow) {
                out.push({ id: row.id as string, name: row.name as string, via: 'default' });
            }
        }
        return out;
    }

    /**
     * The standard a template's items follow (§6): the embedded standard
     * first, else the bound library row, else the tenant default, else the
     * default five-level. `embedded` tells the caller whether the template
     * already carries its standard; `orderDeviationConfirmed` travels with a
     * copied preset (§8) when the source is a library row.
     */
    async resolveTemplateStandard(
        tenantId: string,
        template: { ratingSystemId?: string | null; schema: unknown },
    ): Promise<{ name: string; levels: ReportRatingLevel[]; embedded: boolean; orderDeviationConfirmed?: boolean }> {
        const embedded = embeddedStandardLevels(template.schema);
        if (embedded) {
            const rs = (template.schema as { ratingSystem: { name?: string; orderDeviationConfirmed?: boolean } }).ratingSystem;
            return {
                name: rs.name ?? 'Embedded',
                levels: mapRatingSystemLevels(embedded),
                embedded: true,
                ...(typeof rs.orderDeviationConfirmed === 'boolean' ? { orderDeviationConfirmed: rs.orderDeviationConfirmed } : {}),
            };
        }
        const row = template.ratingSystemId ? await this.get(template.ratingSystemId, tenantId) : null;
        const resolved = row ?? await this.getDefault(tenantId);
        if (resolved) {
            return {
                name: resolved.name,
                levels: mapRatingSystemLevels(resolved.levels as unknown as Array<Record<string, unknown>>),
                embedded: false,
                orderDeviationConfirmed: resolved.orderDeviationConfirmed,
            };
        }
        return { name: 'Standard 5-Level', levels: DEFAULT_FIVE_RATING_LEVELS, embedded: false };
    }

    /**
     * One-click backfill (§9): run the pure backfill against the template's
     * current standard, embed the resolved standard when the template has
     * none, and write the result. Idempotent — a template with nothing new
     * to mark, an embedded standard and a correct flag is left untouched
     * (no version bump).
     */
    async backfillTemplate(tenantId: string, templateId: string): Promise<{
        templateId: string; name: string; changed: boolean;
        custom: number; guessed: number; orderDeviating: number; pendingConfirm: boolean;
    }> {
        const templateService = new TemplateService(this.db);
        const tpl = await templateService.getTemplate(templateId, tenantId);
        const schema = (normalizeStoredJson(tpl.schema) ?? tpl.schema) as Record<string, unknown>;
        const sections = (schema.sections as TemplateSection[] | undefined) ?? [];
        const standard = await this.resolveTemplateStandard(tenantId, { ratingSystemId: tpl.ratingSystemId as string | null, schema });
        const trial = computeTemplateBackfill(sections, standard.levels);
        const flag = trial.pendingConfirm;
        const changed = trial.counts.custom > 0 || !standard.embedded || (schema.ratingBackfillPendingConfirm ?? false) !== flag;
        if (!changed) {
            return { templateId, name: tpl.name as string, changed: false, custom: 0, guessed: 0, orderDeviating: 0, pendingConfirm: flag };
        }
        const nextSchema: Record<string, unknown> = {
            ...schema,
            sections: trial.sections,
            ratingBackfillPendingConfirm: flag,
        };
        if (!standard.embedded) {
            nextSchema.ratingSystem = {
                name: standard.name,
                levels: standard.levels,
                ...(standard.orderDeviationConfirmed ? { orderDeviationConfirmed: true } : {}),
            };
        }
        await templateService.updateTemplate(templateId, tenantId, undefined, nextSchema);
        return {
            templateId, name: tpl.name as string, changed: true,
            custom: trial.counts.custom, guessed: trial.counts.guessed,
            orderDeviating: trial.counts.orderDeviating, pendingConfirm: flag,
        };
    }

    /**
     * Bulk-apply dry-run (§5): for each target template, run the backfill
     * trial in memory against its CURRENT (old) standard and report what the
     * apply would do. Nothing is written. `follow` counts rich items that
     * will follow the new standard and be recomputed; `custom` counts items
     * that keep their words; `orderDeviating` counts custom items whose word
     * order deviates from good-to-bad against the old standard.
     */
    async dryRunBulkApply(tenantId: string, systemId: string, templateIds: string[]): Promise<Array<{
        templateId: string; name: string; follow: number; custom: number; orderDeviating: number; guessed: number;
    }>> {
        const sys = await this.get(systemId, tenantId);
        if (!sys) throw Errors.NotFound('Rating system not found');
        const templateService = new TemplateService(this.db);
        const out: Array<{ templateId: string; name: string; follow: number; custom: number; orderDeviating: number; guessed: number }> = [];
        for (const templateId of templateIds) {
            const tpl = await templateService.getTemplate(templateId, tenantId);
            const schema = (normalizeStoredJson(tpl.schema) ?? tpl.schema) as Record<string, unknown>;
            const sections = (schema.sections as TemplateSection[] | undefined) ?? [];
            const oldStandard = await this.resolveTemplateStandard(tenantId, { ratingSystemId: tpl.ratingSystemId as string | null, schema });
            const trial = computeTemplateBackfill(sections, oldStandard.levels);
            out.push({ templateId, name: tpl.name as string, ...countTrialOutcomes(trial.sections, oldStandard.levels) });
        }
        return out;
    }

    /**
     * Bulk apply (§5): "backfill first, then write the standard". For each
     * target template the backfill trial runs against the OLD standard (so
     * custom items are marked before the standard changes), then the new
     * standard is embedded and the pending-confirm flag is recomputed
     * against the NEW standard — the order-deviation count in the confirm
     * dialog was against the old standard by design (v11.6) and the list
     * recomputes it on next open.
     */
    async applyBulkApply(tenantId: string, systemId: string, templateIds: string[]): Promise<Array<{
        templateId: string; name: string; follow: number; custom: number; orderDeviating: number; guessed: number; applied: boolean;
    }>> {
        const sys = await this.get(systemId, tenantId);
        if (!sys) throw Errors.NotFound('Rating system not found');
        const newLevels = mapRatingSystemLevels(sys.levels as unknown as Array<Record<string, unknown>>);
        const templateService = new TemplateService(this.db);
        const out: Array<{ templateId: string; name: string; follow: number; custom: number; orderDeviating: number; guessed: number; applied: boolean }> = [];
        for (const templateId of templateIds) {
            const tpl = await templateService.getTemplate(templateId, tenantId);
            const schema = (normalizeStoredJson(tpl.schema) ?? tpl.schema) as Record<string, unknown>;
            const sections = (schema.sections as TemplateSection[] | undefined) ?? [];
            const oldStandard = await this.resolveTemplateStandard(tenantId, { ratingSystemId: tpl.ratingSystemId as string | null, schema });
            const trial = computeTemplateBackfill(sections, oldStandard.levels);
            const counts = countTrialOutcomes(trial.sections, oldStandard.levels);
            // §5 — follow items are re-derived to the new standard's labels
            // here, not left with their old words: the next editor load runs
            // the backfill, and stale follow words would be wrongly marked
            // custom. Custom items keep their words as-is.
            const newLabels = newLevels.map((l) => l.label);
            const nextSections = trial.sections.map((section) => ({
                ...section,
                items: section.items.map((item) => {
                    if (item.type !== 'rich' || (item as TemplateItem).ratingCustom) return item;
                    return { ...item, ratingOptions: [...newLabels] };
                }),
            }));
            const nextSchema: Record<string, unknown> = {
                ...schema,
                sections: nextSections,
                ratingSystem: {
                    name: sys.name,
                    levels: newLevels,
                    ...(sys.orderDeviationConfirmed ? { orderDeviationConfirmed: true } : {}),
                },
                ratingBackfillPendingConfirm: computePendingConfirm(nextSections, newLevels),
            };
            await templateService.updateTemplate(templateId, tenantId, undefined, nextSchema);
            out.push({ templateId, name: tpl.name as string, ...counts, applied: true });
        }
        return out;
    }

    async create(tenantId: string, input: CreateRatingSystemInput): Promise<RatingSystemRecord> {
        const db = this.getDrizzle();
        // Slug uniqueness — friendlier error than the SQLite unique-index conflict.
        const existing = await db.select({ id: ratingSystems.id }).from(ratingSystems)
            .where(and(eq(ratingSystems.tenantId, tenantId), eq(ratingSystems.slug, input.slug)))
            .get();
        if (existing) throw Errors.Conflict(`Rating system with slug '${input.slug}' already exists`);

        const id = crypto.randomUUID();
        const now = new Date();
        const levels = normalizeLevels(input.levels);
        await db.insert(ratingSystems).values({
            id,
            tenantId,
            name:        input.name,
            slug:        input.slug,
            description: input.description ?? null,
            levels:      levels as unknown as typeof ratingSystems.$inferInsert['levels'],
            isDefault:   Boolean(input.isDefault),
            isSeed:      false,
            orderDeviationConfirmed: Boolean(input.orderDeviationConfirmed),
            createdAt:   now,
            updatedAt:   now,
        });
        if (input.isDefault) await this.clearOtherDefaults(tenantId, id);
        const created = await this.get(id, tenantId);
        if (!created) throw Errors.Internal('Failed to read back created rating system');
        return created;
    }

    /**
     * Clone any existing system into a fresh editable copy. Seed copies are
     * the canonical entry point for tenant customization.
     */
    async clone(sourceId: string, tenantId: string, newName: string, newSlug?: string): Promise<RatingSystemRecord> {
        const src = await this.get(sourceId, tenantId);
        if (!src) throw Errors.NotFound('Rating system not found');
        const slug = newSlug ?? `${src.slug}-copy-${Date.now().toString(36)}`;
        return this.create(tenantId, {
            name:        newName,
            slug,
            ...(src.description ? { description: src.description } : {}),
            isDefault:   false,
            // The order confirmation travels with the copied preset (§8).
            orderDeviationConfirmed: src.orderDeviationConfirmed,
            // Drop ids so normalizeLevels mints fresh ones for the new system.
            levels:      src.levels.map(({ id: _id, order: _order, ...rest }) => rest),
        });
    }

    async update(id: string, tenantId: string, input: UpdateRatingSystemInput): Promise<RatingSystemRecord> {
        const db = this.getDrizzle();
        const existing = await this.get(id, tenantId);
        if (!existing) throw Errors.NotFound('Rating system not found');
        if (existing.isSeed) throw Errors.Forbidden('Seed rating systems are read-only — clone first to customize');

        // Rating-model scheme v11.6, §6 — library guardrail: rewriting the
        // levels changes the buttons of every un-backfilled template that
        // still resolves through this row, so saving needs an explicit
        // confirmation naming the affected templates. A name/description
        // change does not move buttons and needs none.
        if (input.levels !== undefined) {
            const dependents = await this.dependentTemplates(id, tenantId);
            if (dependents.length > 0 && input.confirmUnbackfilledDependents !== true) {
                throw Errors.Conflict(
                    `${dependents.length} template${dependents.length === 1 ? '' : 's'} still resolve through this rating system (${dependents.map((d) => d.name).join(', ')}). Backfill them first, or pass confirmUnbackfilledDependents to save anyway.`,
                );
            }
        }

        const updates: Record<string, unknown> = { updatedAt: new Date() };
        if (input.name !== undefined)        updates.name        = input.name;
        if (input.slug !== undefined)        updates.slug        = input.slug;
        if (input.description !== undefined) updates.description = input.description ?? null;
        if (input.isDefault !== undefined)   updates.isDefault   = Boolean(input.isDefault);
        if (input.orderDeviationConfirmed !== undefined) updates.orderDeviationConfirmed = Boolean(input.orderDeviationConfirmed);
        if (input.levels !== undefined) {
            updates.levels = normalizeLevels(input.levels);
            // A levels rewrite may reorder them, which clears the order
            // confirmation (§8) — unless the caller explicitly confirms the
            // new order in the same update.
            if (input.orderDeviationConfirmed === undefined) updates.orderDeviationConfirmed = false;
        }

        // Slug uniqueness when changed.
        if (input.slug !== undefined && input.slug !== existing.slug) {
            const conflict = await db.select({ id: ratingSystems.id }).from(ratingSystems)
                .where(and(
                    eq(ratingSystems.tenantId, tenantId),
                    eq(ratingSystems.slug, input.slug),
                    ne(ratingSystems.id, id),
                ))
                .get();
            if (conflict) throw Errors.Conflict(`Rating system with slug '${input.slug}' already exists`);
        }

        await db.update(ratingSystems).set(updates)
            .where(and(eq(ratingSystems.id, id), eq(ratingSystems.tenantId, tenantId)));

        if (input.isDefault) await this.clearOtherDefaults(tenantId, id);

        const refreshed = await this.get(id, tenantId);
        if (!refreshed) throw Errors.Internal('Failed to read back updated rating system');
        return refreshed;
    }

    async delete(id: string, tenantId: string): Promise<{ deleted: true }> {
        const db = this.getDrizzle();
        const existing = await this.get(id, tenantId);
        if (!existing) throw Errors.NotFound('Rating system not found');
        if (existing.isSeed) throw Errors.Forbidden('Seed rating systems cannot be deleted');

        // Rating-model scheme v11.6, §6 — library guardrail: a system no
        // template resolves through any more may go; one that un-backfilled
        // templates still resolve through (bound, or via the tenant default)
        // is refused until those templates are backfilled.
        const dependents = await this.dependentTemplates(id, tenantId);
        if (dependents.length > 0) {
            throw Errors.Conflict(`${dependents.length} template${dependents.length === 1 ? '' : 's'} still resolve through this rating system (${dependents.map((d) => d.name).join(', ')})`);
        }

        await db.delete(ratingSystems)
            .where(and(eq(ratingSystems.id, id), eq(ratingSystems.tenantId, tenantId)));
        return { deleted: true as const };
    }

    /**
     * Idempotent first-run seeder. Creates the four default rating systems
     * for a tenant if they don't already exist. Marks them isSeed=true so
     * they are immutable. The first seed becomes isDefault for the tenant.
     */
    async seedDefaults(tenantId: string): Promise<{ inserted: number; skipped: number }> {
        const db = this.getDrizzle();
        const existingRows = await db.select({ slug: ratingSystems.slug }).from(ratingSystems)
            .where(eq(ratingSystems.tenantId, tenantId)).all();
        const existingSlugs = new Set(existingRows.map(r => r.slug as string));

        let inserted = 0;
        let skipped = 0;
        const now = new Date();
        for (const seed of RATING_SYSTEM_SEEDS) {
            if (existingSlugs.has(seed.slug)) { skipped++; continue; }
            const id = crypto.randomUUID();
            const levels: RatingLevel[] = seed.levels.map((lvl, idx) => ({
                id:           crypto.randomUUID(),
                abbreviation: lvl.abbreviation,
                label:        lvl.label,
                color:        lvl.color,
                severity:     lvl.severity,
                isDefect:     lvl.isDefect,
                ...(lvl.pausesAdvance ? { pausesAdvance: true } : {}),
                ...(lvl.hotkey ? { hotkey: lvl.hotkey } : {}),
                order:  idx,
            }));
            await db.insert(ratingSystems).values({
                id,
                tenantId,
                name:        seed.name,
                slug:        seed.slug,
                description: seed.description,
                levels:      levels as unknown as typeof ratingSystems.$inferInsert['levels'],
                isDefault:   seed.isDefault,
                isSeed:      true,
                createdAt:   now,
                updatedAt:   now,
            });
            inserted++;
        }
        if (inserted > 0) {
            logger.info('rating-systems.seeded', { tenantId, inserted, skipped });
        }
        return { inserted, skipped };
    }

    /** Internal — flip the default flag off on every system other than `keepId`. */
    private async clearOtherDefaults(tenantId: string, keepId: string): Promise<void> {
        const db = this.getDrizzle();
        await db.update(ratingSystems)
            .set({ isDefault: false, updatedAt: new Date() })
            .where(and(
                eq(ratingSystems.tenantId, tenantId),
                eq(ratingSystems.isDefault, true),
                ne(ratingSystems.id, keepId),
            ));
    }
}
