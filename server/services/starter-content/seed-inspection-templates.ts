/**
 * Seed the starter inspection templates, and upgrade pristine copies.
 *
 * Extracted from `starter-content.service.ts` for the file-size ceiling.
 *
 * Insert-if-missing by name, like every other starter-content block — plus
 * the one refresh: a copy seeded before the seeds embedded their rating
 * system, or before the Information comments stopped being included by
 * default, keeps the old schema if it is only ever skipped by name, and
 * the sweep then stamps the workspace current so it would never be
 * offered again. A copy that is provably untouched is moved to the
 * current seed; anything the workspace edited (or chose a rating system
 * for) is left exactly as it is. See pristine-template-upgrade.ts for
 * the proof.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { templates } from '../../lib/db/schema';
import { batchInsert } from './batch-insert';
import { isPristineSeedSchema, pristineTemplateUpgrade } from './pristine-template-upgrade';

export async function seedInspectionTemplates(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    d: any,
    tenantId: string,
    seeds: ReadonlyArray<{ name: string; description: string; schema: unknown }>,
): Promise<{ seeded: number; upgraded: number }> {
    const existing = await d.select({
        id: templates.id, name: templates.name, version: templates.version,
        description: templates.description,
        schema: templates.schema, ratingSystemId: templates.ratingSystemId,
        // The stored JSON text itself, for the upgrade predicate below:
        // comparing the parsed value would re-serialize it and could miss
        // a row whose stored text merely formats the same document
        // differently.
        schemaText: sql<string>`${templates.schema}`,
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
        description: t.description,
        version:   1,
        schema:    t.schema,
        createdAt: new Date(),
    }));
    await batchInsert(d, templates, rows);

    let upgraded = 0;
    for (const seed of seeds) {
        for (const row of existingByName.get(seed.name) ?? []) {
            // Copies seeded before the seed description was written carry
            // NULL. A provably pristine copy gains it; an edited copy is
            // never relabelled, and a description already present (the
            // workspace's own words) is never overwritten. Conditional on
            // the null, so a concurrent edit cannot be clobbered.
            if (!row.description && !row.ratingSystemId && seed.description && isPristineSeedSchema(seed.name, row.schema, seed.schema)) {
                await d.update(templates)
                    .set({ description: seed.description })
                    .where(and(
                        eq(templates.id, row.id),
                        eq(templates.tenantId, tenantId),
                        // Same concurrent-save predicates as the schema
                        // upgrade below: the row must still be the one the
                        // pristine check read.
                        eq(templates.version, row.version as number),
                        sql`${templates.schema} = ${row.schemaText}`,
                        isNull(templates.description),
                    ));
            }
            if (row.ratingSystemId) continue;
            const schema = pristineTemplateUpgrade(seed.name, row.schema, seed.schema);
            if (!schema) continue;
            // Conditional on the row still being the one just checked. The
            // version alone is not proof: overlapping saves each compute
            // `existing.version + 1` and can reuse a version, so an edit
            // landing between the read above and this write could carry
            // the very version just checked. The stored schema text must
            // also still be the document the pristine check read, and no
            // rating system may have been chosen for the row meanwhile.
            const updated = await d.update(templates)
                .set({ schema, version: (row.version as number) + 1 })
                .where(and(
                    eq(templates.id, row.id),
                    eq(templates.tenantId, tenantId),
                    eq(templates.version, row.version as number),
                    sql`${templates.schema} = ${row.schemaText}`,
                    isNull(templates.ratingSystemId),
                ))
                .returning({ id: templates.id })
                .all();
            if (updated.length > 0) upgraded++;
        }
    }
    return { seeded: rows.length, upgraded };
}
