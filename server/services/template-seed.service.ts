import { drizzle } from 'drizzle-orm/d1';
import { eq, and, isNull } from 'drizzle-orm';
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
            const existing = await d.select({
                id: templates.id, description: templates.description, schema: templates.schema,
            }).from(templates)
                .where(and(eq(templates.tenantId, tenantId), eq(templates.name, seed.name))).get();
            if (existing) {
                // Same backfill as the starter-content sweep: a pristine
                // copy seeded without its description gains it, an edited
                // copy is never relabelled.
                if (!existing.description
                    && isPristineSeedSchema(seed.name, existing.schema, seed.schema)) {
                    await d.update(templates)
                        .set({ description: seed.description })
                        .where(and(
                            eq(templates.id, existing.id),
                            eq(templates.tenantId, tenantId),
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
