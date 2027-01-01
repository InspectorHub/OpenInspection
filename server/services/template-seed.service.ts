import { drizzle } from 'drizzle-orm/d1';
import { eq, and, isNull, sql } from 'drizzle-orm';
import { templates } from '../lib/db/schema';
import { logger } from '../lib/logger';
import { isPristineSeedSchema } from './starter-content/pristine-template-upgrade';

import residential          from '../data/seed-templates/residential.json';
import preListing           from '../data/seed-templates/pre-listing.json';
import newConstruction      from '../data/seed-templates/new-construction.json';
import newConstructionFinal from '../data/seed-templates/new-construction-final.json';
import sewerScope           from '../data/seed-templates/sewer-scope.json';
import radon                from '../data/seed-templates/radon.json';
import moldInspection       from '../data/seed-templates/mold-inspection.json';

const SEEDS = [residential, preListing, newConstruction, newConstructionFinal, sewerScope, radon, moldInspection];
export const DEFAULT_AUTO_SEED_NAMES = SEEDS.map(s => s.name);

export class TemplateSeedService {
    constructor(private db: D1Database) {}

    async bulkSeed(tenantId: string): Promise<{ seeded: number; skipped: number }> {
        const d = drizzle(this.db);
        let seeded = 0, skipped = 0;
        for (const seed of SEEDS) {
            // Every same-name copy, not one: duplicates are allowed, and a
            // single-row read could keep selecting the described copy while
            // another pristine copy stayed NULL forever.
            const existing = await d.select({
                id: templates.id, description: templates.description, schema: templates.schema,
                version: templates.version, ratingSystemId: templates.ratingSystemId,
                schemaText: sql<string>`${templates.schema}`,
            }).from(templates)
                .where(and(eq(templates.tenantId, tenantId), eq(templates.name, seed.name))).all();
            if (existing.length > 0) {
                // Same backfill as the starter-content sweep: a pristine
                // copy seeded without its description gains it, an edited
                // copy is never relabelled. The version and stored-schema
                // predicates keep a concurrent save from being relabelled
                // after the pristine check read it.
                for (const row of existing) {
                    if (row.description || row.ratingSystemId
                        || !isPristineSeedSchema(seed.name, row.schema, seed.schema)) continue;
                    await d.update(templates)
                        .set({ description: seed.description })
                        .where(and(
                            eq(templates.id, row.id),
                            eq(templates.tenantId, tenantId),
                            eq(templates.version, row.version),
                            sql`${templates.schema} = ${row.schemaText}`,
                            isNull(templates.description),
                        )).run();
                }
                skipped++; continue;
            }
            await d.insert(templates).values({
                id:        crypto.randomUUID(),
                tenantId,
                name:      seed.name,
                description: seed.description,
                version:   seed.version,
                schema:    seed.schema,
                createdAt: new Date(),
            }).run();
            seeded++;
        }
        logger.info('Templates seeded', { tenantId, seeded, skipped });
        return { seeded, skipped };
    }
}
