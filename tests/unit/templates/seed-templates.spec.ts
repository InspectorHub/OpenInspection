import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { TemplateSchemaV2Schema } from '../../../server/lib/validations/template.schema';
import { StatutoryTemplateSchema } from '../../../server/lib/validations/statutory-template.schema';
import { computeTemplateBackfill } from '../../../packages/field-ui/src/shared/rating-backfill';

/**
 * Spec 5B — every seed JSON must be a valid template document.
 * If this fails, a hand-edited or auto-converted seed file does not
 * conform to the structural rules. Fix the JSON, not the schema.
 *
 * ── TWO VALIDATORS, CHOSEN BY THE DOCUMENT ──────────────────────────────────
 * `TemplateSchemaV2Schema` is `.strict()` and knows nothing about
 * `statutoryForm`, which is the closed door that stops a workspace declaring
 * its own official form on a template it authors. A seed that legitimately
 * carries the key — `trec-rei-7-6.json` does, since it exists to render onto
 * the Commission's own PDF — therefore fails it by design, and this file
 * asserted it anyway, so the whole suite went red the moment that template
 * grew its declaration. Reading it as "the seed is malformed" would have led
 * straight to the one repair the header warns against: widening the tenant
 * validator until it accepted the key, which is not a loosened rule but a
 * decision that workspaces may publish statutory forms.
 *
 * So the validator is chosen by what the document declares, and the choice is
 * asserted in both directions below.
 */
describe('Spec 5B — seed templates conform to their schema', () => {
    const seedDir = path.resolve(__dirname, '../../../server/data/seed-templates');
    const files = fs.readdirSync(seedDir).filter(f => f.endsWith('.json'));

    expect(files.length).toBeGreaterThan(0);

    function schemaOf(file: string): unknown {
        return JSON.parse(fs.readFileSync(path.join(seedDir, file), 'utf8')).schema;
    }

    /** A seed is statutory exactly when its document declares a form. */
    function isStatutory(schema: unknown): boolean {
        return (schema as { statutoryForm?: unknown } | null)?.statutoryForm !== undefined;
    }

    for (const f of files) {
        it(`seed template ${f} validates`, () => {
            const schema = schemaOf(f);
            const validator = isStatutory(schema) ? StatutoryTemplateSchema : TemplateSchemaV2Schema;
            const result = validator.safeParse(schema);
            if (!result.success) {
                // Surface the first issue with full path for fast diagnosis.
                const first = result.error.issues[0];
                throw new Error(
                    `Seed ${f} failed validation at ${first?.path?.join('.')}: ${first?.message}`
                );
            }
            expect(result.success).toBe(true);
        });
    }

    it('no seed Information comment is included by default', () => {
        // Information entries are factual claims about a specific house
        // ("no visible defects", a material, a condition). Pre-checking
        // them asserts the claim before anyone inspected anything, so
        // every seed ships them off; the inspector switches on what they
        // actually observed. Limitations are the generic scope
        // explanations and may stay default-on.
        for (const f of files) {
            const schema = schemaOf(f) as { sections: Array<{ items: Array<{ tabs?: { information?: Array<{ id: string; default: boolean }> } }> }> };
            const on = schema.sections.flatMap((s) => s.items)
                .flatMap((i) => i.tabs?.information ?? [])
                .filter((e) => e.default);
            expect(on.map((e) => e.id), f).toEqual([]);
        }
        // Positive control: the residential Limitations defaults survive.
        const residential = schemaOf('residential.json') as { sections: Array<{ items: Array<{ tabs?: { limitations?: Array<{ default: boolean }> } }> }> };
        const limitationsOn = residential.sections.flatMap((s) => s.items)
            .flatMap((i) => i.tabs?.limitations ?? [])
            .filter((e) => e.default);
        expect(limitationsOn).toHaveLength(23);
    });

    it('the tenant-facing validator still REFUSES a statutory declaration', () => {
        // The control for the branch above, and the more important half of it.
        // Without this, relaxing which validator each seed gets would look
        // identical to relaxing the validator itself — and the second is what
        // opens the door this repository deliberately keeps shut.
        const statutory = files.map(schemaOf).filter(isStatutory);
        expect(statutory.length, 'no statutory seed to test the closed door with').toBeGreaterThan(0);

        for (const schema of statutory) {
            expect(TemplateSchemaV2Schema.safeParse(schema).success).toBe(false);
        }
    });

    it('every seed with rating words embeds the rating system those words belong to, so opening it needs no backfill review', () => {
        // A seed whose items carry words ("Inspected / Not Inspected /
        // Not Present / Repair / Safety Hazard") but no embedded standard
        // opened in the template editor against the tenant default standard,
        // so every item read as custom and the editor greeted a brand-new
        // workspace with a review banner over content it had just been
        // given. The embedded standard must carry the items' own words, in
        // their order, which is exactly the condition under which the
        // editor's one-time backfill finds nothing to mark.
        interface SeedLevel { label: string; isDefect?: boolean }
        interface SeedItem { type: string; ratingOptions?: string[] }
        interface SeedSchema {
            ratingSystem?: { levels: SeedLevel[] };
            sections: Array<{ items: SeedItem[] }>;
        }
        let checked = 0;
        for (const f of files) {
            const schema = schemaOf(f) as SeedSchema;
            const wordSets = new Set(
                schema.sections.flatMap(s => s.items)
                    .filter(i => i.type === 'rich' && i.ratingOptions?.length)
                    .map(i => JSON.stringify(i.ratingOptions)),
            );
            if (wordSets.size === 0) continue;
            checked++;
            expect(schema.ratingSystem, `${f} carries rating words but embeds no ratingSystem`).toBeDefined();
            const levels = schema.ratingSystem!.levels;
            expect([...wordSets], `${f} items do not all carry the embedded standard's words`)
                .toEqual([JSON.stringify(levels.map(l => l.label))]);
            const { counts, pendingConfirm } = computeTemplateBackfill(
                schema.sections as never,
                levels as never,
            );
            expect(counts, `${f} backfill is not all zero`).toEqual({ custom: 0, guessed: 0, orderDeviating: 0 });
            expect(pendingConfirm, `${f} would open with a review prompt`).toBe(false);
        }
        // The sixteen starter templates, the ASHI marketplace template, and
        // the TREC form. If a seed joins
        // or leaves, this count is the place that says so deliberately.
        expect(checked).toBe(18);
    });

    it('the starter templates mark Repair and Safety Hazard as the defect words', () => {
        // Those two ratings are what puts a finding in the report summary;
        // embedding the standard must not quietly demote them.
        interface SeedLevel { label: string; isDefect?: boolean; severity?: string }
        let checked = 0;
        for (const f of files) {
            const schema = schemaOf(f) as { ratingSystem?: { name: string; levels: SeedLevel[] } };
            if (schema.ratingSystem?.name !== 'Inspected / Repair / Safety Hazard') continue;
            checked++;
            const defectWords = schema.ratingSystem.levels.filter(l => l.isDefect).map(l => l.label);
            expect(defectWords, f).toEqual(['Repair', 'Safety Hazard']);
        }
        expect(checked).toBe(17);
    });

    it('the statutory validator refuses a document that declares no form', () => {
        // The other direction: the extended schema admits ONE key, it does not
        // turn validation off, and a seed with no declaration must not pass
        // through it as though it had one.
        const ordinary = files.map(schemaOf).filter((s) => !isStatutory(s));
        expect(ordinary.length).toBeGreaterThan(0);

        expect(StatutoryTemplateSchema.safeParse(ordinary[0]).success).toBe(false);
    });

    it('the ASHI 2027 template carries the 17-section structure and terminology', () => {
        const raw = fs.readFileSync(path.join(seedDir, 'ashi-2027.json'), 'utf8');
        const doc = JSON.parse(raw) as { name: string; schema: { sections: Array<{ title: string; items: Array<{ id: string; tabs: Record<string, Array<{ id: string; comment: string; default: boolean }>> }> }> } };
        expect(doc.schema.sections.map(s => s.title)).toEqual([
            '1. Introduction', '2. Purpose and Scope', '3. Structure', '4. Exterior',
            '5. Deck and Balcony', '6. Roofing', '7. Plumbing', '8. Electrical',
            '9. HVAC', '10. Interior', '11. Insulation', '12. Venting Systems',
            '13. Fireplaces', '14. Garage and Carport',
            '15. General Limitations and Exclusions',
            '16. Use of Specialized Tools and Equipment', '17. Definitions of Italicized Terms',
        ]);
        expect(doc.schema.sections.flatMap(s => s.items)).toHaveLength(50);
        // The 2027 standard says "normal useful life"; the old term must not
        // survive anywhere in the template, and the reporting categories and
        // the no-endorsement statement must be present.
        expect(raw.toLowerCase()).not.toContain('service life');
        for (const term of ['normal useful life', 'significantly deficient', 'unsafe',
            'representative number', 'Tools Used', 'carport', 'state law prevails',
            'not approved or endorsed by ASHI', 'January 1, 2027']) {
            expect(raw, term).toContain(term);
        }
        // Default-on limitations are included unconditionally, so they must
        // state scope conditionally rather than assert an obstruction that
        // may not exist on the property being reported.
        const items = doc.schema.sections.flatMap(s => s.items);
        const defaultLimitations = items.flatMap(i => i.tabs.limitations ?? [])
            .filter(e => e.default).map(e => e.comment);
        for (const phrase of ['Where snow, ice, or stored items covered surfaces',
            'Where furnishings, floor coverings, or stored items were present',
            'Where stored items were present']) {
            expect(defaultLimitations.some(c => c.startsWith(phrase)), phrase).toBe(true);
        }
        // The equipment exclusions and the specialized-tool recording
        // statement are scope statements, so they ride in default-on
        // Limitations; the factual Information entries stay opt-in.
        for (const [id, phrase] of [['exclusions', 'The following are not inspected'],
            ['tools-used', 'Any specialized tools used'],
            ['scope-and-standard-version', 'This inspection was performed'],
            ['scope-and-standard-version', 'Where state law'],
            ['reporting-basis', 'near the end of their normal useful lives'],
            ['general-limitations', 'This report describes conditions'],
            ['definitions', 'Significantly deficient:']] as const) {
            const item = items.find(i => i.id === id);
            expect(item?.tabs.limitations.some(e => e.default && e.comment.includes(phrase)), `${id}: ${phrase}`).toBe(true);
            expect(item?.tabs.information.every(e => !e.default), id).toBe(true);
        }
        // Section 4 has no representative-number exception: every visible
        // and accessible exterior door and window is inspected. That
        // exception exists only for interior (§10) and garage (§14) doors
        // and windows.
        const exteriorDoors = items.find(i => i.id === 'exterior-windows-and-doors');
        expect(exteriorDoors?.tabs.information[0]?.comment)
            .toContain('All visible and accessible exterior doors');
        expect(exteriorDoors?.tabs.information[0]?.comment)
            .toContain('exterior windows were inspected');
        expect(exteriorDoors?.tabs.information[0]?.comment)
            .not.toContain('representative number');
        // Inclusion is keyed by canned-comment ID, so IDs must be unique
        // within each item tab or entries toggle together.
        for (const item of items) {
            for (const entries of Object.values(item.tabs)) {
                expect(new Set(entries.map(e => e.id)).size, item.id).toBe(entries.length);
            }
        }
        // No default-on limitation asserts a past-tense fact about this
        // property unconditionally: past tense survives only inside a
        // conditional or a scope declaration.
        for (const comment of defaultLimitations) {
            if (/\b(was|were)\b/.test(comment)) {
                expect(/^(Where|Any|This inspection was performed)/.test(comment)
                    || comment.includes('where each was used'), comment).toBe(true);
            }
        }
    });
});
