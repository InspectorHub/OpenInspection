/**
 * Seed the starter inspection templates, and upgrade pristine copies.
 *
 * Extracted from `starter-content.service.ts` for the file-size ceiling.
 *
 * Insert-if-missing by name, like every other starter-content block — plus
 * the one refresh: a copy seeded before the seeds embedded their rating
 * system keeps the old schema if it is only ever skipped by name, and the
 * sweep then stamps the workspace current so it would never be offered
 * again. A copy that is provably untouched is moved to the current seed;
 * anything the workspace edited (or chose a rating system for) is left
 * exactly as it is. See pristine-template-upgrade.ts for the proof.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { templates } from '../../lib/db/schema';
import { batchInsert } from './batch-insert';
import { isPristinePreRatingSystemCopy } from './pristine-template-upgrade';

export async function seedInspectionTemplates(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    d: any,
    tenantId: string,
    seeds: ReadonlyArray<{ name: string; schema: unknown }>,
): Promise<{ seeded: number; upgraded: number }> {
    const existing = await d.select({
        id: templates.id, name: templates.name, version: templates.version,
        schema: templates.schema, ratingSystemId: templates.ratingSystemId,
    }).from(templates)
        .where(eq(templates.tenantId, tenantId)).all();
    // Duplicate names are allowed, so keep every row per name: the missing
    // check needs only presence, but the upgrade check below must see each
    // copy — an edited duplicate must not shadow the pristine original.
    const existingByName = new Map<string, typeof existing>();
    for (const row of existing) {
        const rowsForName = existingByName.get(row.name as string) ?? [];
        rowsForName.push(row);
        existingByName.set(row.name as string, rowsForName);
    }
    const rows = seeds.filter(t => !existingByName.has(t.name)).map(t => ({
        id:        crypto.randomUUID(),
        tenantId,
        name:      t.name,
        version:   1,
        schema:    t.schema,
        createdAt: new Date(),
    }));
    await batchInsert(d, templates, rows);

    let upgraded = 0;
    for (const seed of seeds) {
        for (const row of existingByName.get(seed.name) ?? []) {
            if (row.ratingSystemId) continue;
            if (!isPristinePreRatingSystemCopy(row.schema, seed.schema)) continue;
            // Conditional on the row still being the one just checked: every
            // template save increments `version`, so an edit (or a rating
            // system choice) landing between the read above and this write
            // makes the predicate miss instead of being overwritten.
            const updated = await d.update(templates)
                .set({ schema: seed.schema, version: (row.version as number) + 1 })
                .where(and(
                    eq(templates.id, row.id),
                    eq(templates.tenantId, tenantId),
                    eq(templates.version, row.version as number),
                    isNull(templates.ratingSystemId),
                ))
                .returning({ id: templates.id })
                .all();
            if (updated.length > 0) upgraded++;
        }
    }
    return { seeded: rows.length, upgraded };
}
