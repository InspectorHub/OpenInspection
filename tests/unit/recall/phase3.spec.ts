/**
 * Nameplate phase 3: Health Canada source, continuous monitoring, check
 * metadata/readiness, not-a-match feedback, duplicate serials.
 *
 * Health Canada is fixture-driven end to end — index records and detail
 * HTML are inline, fetch is stubbed — so no test touches the network.
 * The claims under test are the safety ones: an unparsed Health Canada
 * notice can never answer definite recall, a joint recall is reported
 * once, only definite monitoring hits notify immediately, check metadata
 * invalidates on input change, and feedback stays tenant-scoped.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../db';
import {
    inspections, inspectionResults, notifications, reports, reportVersions,
    tenants, users,
} from '../../../server/lib/db/schema';
import {
    recalls, recallModels, recallManufacturers, recallSyncState,
    recallCheckMetadata, recallMonitorAlerts, recallMonitorState,
    recallMatchFeedback,
} from '../../../server/lib/db/schema/recall';
import {
    extractHealthCanada, isHcCandidate, normalizeHcIndexRecord,
    parseHcDetailHtml, scanHcIndexObjects, HEALTH_CANADA_ATTRIBUTION,
    type HcIndexRecord,
} from '../../../server/lib/recall/health-canada';
import { runHealthCanadaSyncChunk } from '../../../server/lib/recall/health-canada-sync';
import { checkRecalls } from '../../../server/lib/recall/match';
import {
    dedupeJointNotices, type Classified,
} from '../../../server/lib/recall/match-dedupe';
import {
    hashCheckInput, recordCheckMetadata, recallReadinessForInspection,
} from '../../../server/lib/recall/check-metadata';
import { extractEquipmentItems } from '../../../server/lib/recall/equipment-items';
import { notAMatchSummary } from '../../../server/lib/recall/feedback';
import {
    recallMonitorDue, runRecallMonitorChunk,
} from '../../../server/services/recall-monitor.service';
import { findDuplicateSerials } from '../../../packages/field-ui/src/shared/duplicate-serial';
import { lifespanReference } from '../../../packages/field-ui/src/shared/equipment-lifespan';
import type { AppDrizzle } from '../../../server/lib/route-helpers';

const NOW = Date.UTC(2027, 0, 2, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

const HC_RECORD: HcIndexRecord = {
    nid: '12345',
    title: 'Giant Factories recalls gas water heaters due to fire hazard',
    url: 'https://recalls-rappels.canada.ca/en/alert-recall/giant-gas-water-heaters',
    organization: 'Consumer product safety',
    product: 'Giant gas water heaters',
    issue: 'The water heater can overheat.',
    whatYouShouldDo: 'Stop using the water heater and contact Giant.',
    category: 'Household items',
    recallClass: '',
    lastUpdated: '2026-12-20',
    archived: false,
};

const HC_DETAIL_HTML = `<html><body>
<h1>Giant gas water heaters</h1>
<p>Identification number: RA-78282</p>
<h2>Affected products</h2>
<table>
<tr><th>Brand Name</th><th>Model Number</th><th>Serial Numbers</th><th>UPC</th></tr>
<tr><td>Giant</td><td>UG50-40MF</td><td>100000 to 100999</td><td>123456789012</td></tr>
<tr><td>Giant</td><td>UG60-50MF</td><td>200001</td><td>123456789013</td></tr>
</table>
<p>This is a joint recall with the U.S. Consumer Product Safety Commission.</p>
</body></html>`;

describe('health canada extraction', () => {
    it('filters the index to consumer-product equipment notices', () => {
        expect(isHcCandidate(HC_RECORD)).toBe(true);
        expect(isHcCandidate({ ...HC_RECORD, organization: 'Food safety' })).toBe(false);
        expect(isHcCandidate({ ...HC_RECORD, archived: true })).toBe(false);
        expect(isHcCandidate({
            ...HC_RECORD, title: 'Acme recalls toy cars', product: 'Toy cars',
        })).toBe(false);
    });

    it('normalizes the open-data field names', () => {
        const record = normalizeHcIndexRecord({
            NID: 99, Title: 'T', URL: 'https://example.invalid',
            Organization: 'Consumer product safety', Product: 'P',
            Issue: 'I', 'What you should do': 'W', Category: 'C',
            'Recall class': '', 'Last updated': '2026-01-01', Archived: '0',
        });
        expect(record?.nid).toBe('99');
        expect(record?.whatYouShouldDo).toBe('W');
        expect(record?.archived).toBe(false);
        expect(normalizeHcIndexRecord({ Title: 'no url' })).toBeNull();
    });

    it('parses the affected-products model table with serial ranges', () => {
        const detail = parseHcDetailHtml(HC_DETAIL_HTML);
        expect(detail.parseOk).toBe(true);
        expect(detail.jointWithCpsc).toBe(true);
        expect(detail.brandNames).toEqual(['Giant']);
        expect(detail.models.map((m) => m.normalized).sort())
            .toEqual(['UG5040MF', 'UG6050MF']);
        expect(detail.serialScope.serialRanges).toContainEqual(
            { from: '100000', to: '100999' },
        );
        expect(detail.serialScope.serialRanges).toContainEqual(
            { from: '200001', to: '200001' },
        );
    });

    it('an unparseable detail page yields no models (possible at most)', () => {
        const detail = parseHcDetailHtml('<html><body><p>See the manufacturer.</p></body></html>');
        expect(detail.parseOk).toBe(false);
        const extracted = extractHealthCanada(HC_RECORD, detail);
        expect(extracted.models).toEqual([]);
        expect(extracted.serialScope.unparsedSerialScope).toBe(true);
        const noDetail = extractHealthCanada(HC_RECORD, null);
        expect(noDetail.models).toEqual([]);
        expect(noDetail.raw.attribution).toBe(HEALTH_CANADA_ATTRIBUTION);
    });

    it('keeps per-model serial scopes, placeholders unrestricted', () => {
        const detail = parseHcDetailHtml(`<html><body><table>
        <tr><th>Brand</th><th>Model</th><th>Serial</th></tr>
        <tr><td>Acme</td><td>DW100</td><td>All</td></tr>
        <tr><td>Acme</td><td>DW200</td><td>5000 to 5999</td></tr>
        <tr><td>Acme</td><td>DW300</td><td>N/A</td></tr>
        </table></body></html>`);
        expect(detail.serialScope.modelSerialScopes?.DW100)
            .toEqual({ ranges: [], unrestricted: true, unparsed: false });
        expect(detail.serialScope.modelSerialScopes?.DW200?.ranges)
            .toEqual([{ from: '5000', to: '5999' }]);
        expect(detail.serialScope.modelSerialScopes?.DW300?.unrestricted).toBe(true);
        expect(detail.serialScope.unparsedSerialScope).toBe(false);
    });

    it('keeps table manufacture windows with their model', () => {
        const detail = parseHcDetailHtml(`<html><body><table>
        <tr><th>Brand</th><th>Model</th><th>Serial</th><th>Dates of manufacture</th></tr>
        <tr><td>Acme</td><td>DW100</td><td>All</td><td>January 2020 to December 2020</td></tr>
        <tr><td>Acme</td><td>DW200</td><td>All</td><td>January 2022 to December 2022</td></tr>
        </table></body></html>`);
        expect(detail.serialScope.modelSerialScopes?.DW100?.manufactureWindows)
            .toEqual([{ from: '2020-01-01', to: '2020-12-31' }]);
        expect(detail.serialScope.modelSerialScopes?.DW200?.manufactureWindows)
            .toEqual([{ from: '2022-01-01', to: '2022-12-31' }]);
        expect(detail.serialScope.manufactureFrom).toBeNull();
    });

    it('mixed dated and undated rows for one model read undecidable', () => {
        const detail = parseHcDetailHtml(`<html><body>
        <table><tr><th>Brand</th><th>Model</th><th>Serial</th><th>Dates of manufacture</th></tr>
        <tr><td>Acme</td><td>DW100</td><td>1000 to 1999</td><td>All</td></tr>
        <tr><td>Acme</td><td>DW100</td><td>2000 to 2999</td><td>January 2020 to December 2020</td></tr>
        </table>
        <table><tr><th>Brand</th><th>Model</th><th>Serial</th></tr>
        <tr><td>Acme</td><td>DW200</td><td>All</td></tr></table>
        <table><tr><th>Brand</th><th>Model</th><th>Serial</th><th>Dates of manufacture</th></tr>
        <tr><td>Acme</td><td>DW200</td><td>All</td><td>manufactured from January 2020 through December 2020 and manufactured from January 2022 through December 2022</td></tr>
        </table></body></html>`);
        expect(detail.serialScope.modelSerialScopes?.DW100?.manufactureUnparsed)
            .toBe(true);
        expect(detail.serialScope.modelSerialScopes?.DW200?.manufactureUnparsed)
            .toBe(true);
        expect(detail.serialScope.modelSerialScopes?.DW200?.manufactureWindows)
            .toEqual([
                { from: '2020-01-01', to: '2020-12-31' },
                { from: '2022-01-01', to: '2022-12-31' },
            ]);
    });

    it('a later unrelated table does not inherit the model header', () => {
        const detail = parseHcDetailHtml(`<html><body>
        <table><tr><th>Brand</th><th>Model</th><th>Serial</th></tr>
        <tr><td>Acme</td><td>DW100</td><td>All</td></tr></table>
        <table><tr><td>Store</td><td>ZZ999</td><td>1000 to 1999</td></tr></table>
        </body></html>`);
        expect(detail.models.map((m) => m.normalized)).toEqual(['DW100']);
        expect(detail.serialScope.serialRanges).toEqual([]);
    });

    it('decodes entities once and drops scripts with spaced end tags', () => {
        const detail = parseHcDetailHtml(`<html><body>
        <script>var x = "model DW999";</script >
        <p>Range &amp;lt;shown&amp;gt; literally</p>
        <table><tr><th>Brand</th><th>Model</th><th>Serial</th></tr>
        <tr><td>Acme</td><td>DW100</td><td>All</td></tr></table>
        </body></html>`);
        expect(detail.text).toContain('&lt;shown&gt;');
        expect(detail.text).not.toContain('DW999');
        expect(detail.models.map((m) => m.normalized)).toEqual(['DW100']);
    });

    it('keeps a prose serial restriction when the table has no serial column', () => {
        const detail = parseHcDetailHtml(`<html><body>
        <p>Only some serial numbers are included in this recall.</p>
        <table><tr><th>Brand</th><th>Model</th></tr>
        <tr><td>Acme</td><td>DW100</td></tr></table>
        </body></html>`);
        expect(detail.serialScope.unrestricted).toBe(false);
        expect(detail.serialScope.unparsedSerialScope).toBe(true);
    });

    it('scans complete objects out of an index slice, carrying the tail', () => {
        const index = JSON.stringify([
            { NID: 1, Title: 'A } brace in a title' },
            { NID: 2, Title: 'Second' },
        ]);
        const cut = index.indexOf('"Second"');
        const first = scanHcIndexObjects(index.slice(0, cut));
        expect(first.records).toHaveLength(1);
        const rest = scanHcIndexObjects(index.slice(first.consumed));
        expect(rest.records).toHaveLength(1);
        expect((rest.records[0] as { NID: number }).NID).toBe(2);
    });
});

describe('health canada sync + matching', () => {
    let db: AppDrizzle;

    beforeEach(async () => {
        const test = createTestDb();
        db = test.db as unknown as AppDrizzle;
        await db.delete(recallModels);
        await db.delete(recallManufacturers);
        await db.delete(recalls);
        await db.delete(recallSyncState);
    });

    function stubFetch(indexBody: string) {
        const calls: Array<{ url: string; range?: string }> = [];
        const fetchFn = async (url: string, init?: RequestInit) => {
            const headers = (init?.headers ?? {}) as Record<string, string>;
            calls.push({ url, range: headers.range });
            if (url.includes('HCRSAMOpenData')) {
                const match = /bytes=(\d+)-(\d+)/.exec(headers.range ?? '');
                if (match) {
                    const slice = indexBody.slice(Number(match[1]), Number(match[2]) + 1);
                    return new Response(slice, { status: 206 });
                }
                return new Response(indexBody, { status: 200 });
            }
            return new Response(HC_DETAIL_HTML, {
                status: 200, headers: { 'content-type': 'text/html' },
            });
        };
        return { fetchFn, calls };
    }

    it('syncs in slices, stores source=health_canada, and matches definite in scope', async () => {
        const index = JSON.stringify([{
            NID: 12345, Title: HC_RECORD.title, URL: HC_RECORD.url,
            Organization: HC_RECORD.organization, Product: HC_RECORD.product,
            Issue: HC_RECORD.issue, 'What you should do': HC_RECORD.whatYouShouldDo,
            Category: HC_RECORD.category, 'Recall class': '',
            'Last updated': HC_RECORD.lastUpdated, Archived: '0',
        }, {
            NID: 7, Title: 'Acme recalls cheese', URL: 'https://example.invalid/cheese',
            Organization: 'Food safety', Product: 'Cheese', Issue: '',
            'What you should do': '', Category: 'Food', 'Recall class': '',
            'Last updated': '2026-12-21', Archived: '0',
        }]);
        const { fetchFn } = stubFetch(index);
        // Small slices force the chunked path: index slices, then details.
        let result = await runHealthCanadaSyncChunk({
            db, fetchFn, now: () => NOW, sliceBytes: 200, detailsPerChunk: 5,
        });
        let guard = 0;
        while (result.more && guard++ < 50) {
            result = await runHealthCanadaSyncChunk({
                db, fetchFn, now: () => NOW, sliceBytes: 200, detailsPerChunk: 5,
            });
        }
        expect(result.error).toBeNull();
        const rows = await db.select().from(recalls);
        expect(rows).toHaveLength(1);
        expect(rows[0].source).toBe('health_canada');
        expect(rows[0].id).toBe('health_canada:12345');
        expect(rows[0].recallNumber).toBe('RA-78282');

        const inScope = await checkRecalls(db, {
            brand: 'Giant', model: 'UG50-40MF', serial: '100500',
            equipmentType: 'water_heater',
        }, NOW);
        expect(inScope.tier).toBe('recall');
        expect(inScope.notices[0].source).toBe('health_canada');
        expect(inScope.attribution).toBe(HEALTH_CANADA_ATTRIBUTION);

        const outOfScope = await checkRecalls(db, {
            brand: 'Giant', model: 'UG50-40MF', serial: '999999',
            equipmentType: 'water_heater',
        }, NOW);
        expect(outOfScope.tier).not.toBe('recall');

        // Another model's range never confirms this model: 100500 is in
        // UG50's range, but UG60's own scope is the single serial 200001.
        const crossModel = await checkRecalls(db, {
            brand: 'Giant', model: 'UG60-50MF', serial: '100500',
            equipmentType: 'water_heater',
        }, NOW);
        expect(crossModel.tier).not.toBe('recall');
        const ownRange = await checkRecalls(db, {
            brand: 'Giant', model: 'UG60-50MF', serial: '200001',
            equipmentType: 'water_heater',
        }, NOW);
        expect(ownRange.tier).toBe('recall');
    });

    it('withdraws a stored notice whose record was archived', async () => {
        await db.insert(recallSyncState).values({
            source: 'health_canada', lastSuccessAt: new Date(NOW - DAY),
            lastPublishCursor: new Date(NOW - DAY),
            recordCount: 1, updatedAt: new Date(NOW - DAY),
        });
        await db.insert(recalls).values({
            id: 'health_canada:12345', source: 'health_canada',
            sourceId: '12345', recallNumber: 'RA-78282',
            recallDate: new Date(NOW - DAY), title: HC_RECORD.title,
            hazard: null, remedy: null, consumerContact: null, url: null,
            productsJson: '[]', manufacturersJson: '[]',
            serialRangesJson: '{}', rawJson: null, isWithdrawn: false,
            createdAt: new Date(NOW - DAY), updatedAt: new Date(NOW - DAY),
        });
        const index = JSON.stringify([{
            NID: 12345, Title: HC_RECORD.title, URL: HC_RECORD.url,
            Organization: HC_RECORD.organization, Product: HC_RECORD.product,
            Issue: '', 'What you should do': '', Category: HC_RECORD.category,
            'Recall class': '', 'Last updated': '2027-01-01', Archived: '1',
        }]);
        const { fetchFn } = stubFetch(index);
        let result = await runHealthCanadaSyncChunk({
            db, fetchFn, now: () => NOW, sliceBytes: 4096, detailsPerChunk: 5,
        });
        let guard = 0;
        while (result.more && guard++ < 20) {
            result = await runHealthCanadaSyncChunk({
                db, fetchFn, now: () => NOW, sliceBytes: 4096, detailsPerChunk: 5,
            });
        }
        expect(result.error).toBeNull();
        const rows = await db.select().from(recalls);
        expect(rows).toHaveLength(1);
        expect(rows[0].isWithdrawn).toBe(true);
    });

    it('reads the index in bytes, not code units, across multibyte slices', async () => {
        const record = {
            NID: 12345, Title: `Chauffe-eau ${'é'.repeat(300)}`,
            URL: HC_RECORD.url, Organization: HC_RECORD.organization,
            Product: HC_RECORD.product, Issue: HC_RECORD.issue,
            'What you should do': HC_RECORD.whatYouShouldDo,
            Category: HC_RECORD.category, 'Recall class': '',
            'Last updated': HC_RECORD.lastUpdated, Archived: '0',
        };
        const bytes = new TextEncoder().encode(JSON.stringify([record]));
        const fetchFn = async (url: string, init?: RequestInit) => {
            if (!url.includes('HCRSAMOpenData')) {
                return new Response(HC_DETAIL_HTML, { status: 200 });
            }
            const headers = (init?.headers ?? {}) as Record<string, string>;
            const match = /bytes=(\d+)-(\d+)/.exec(headers.range ?? '');
            const start = Number(match?.[1] ?? 0);
            const end = Math.min(Number(match?.[2] ?? bytes.length - 1), bytes.length - 1);
            return new Response(bytes.slice(start, end + 1), {
                status: 206,
                headers: {
                    'content-range': `bytes ${start}-${end}/${bytes.length}`,
                },
            });
        };
        let result = await runHealthCanadaSyncChunk({
            db, fetchFn, now: () => NOW, sliceBytes: 128, detailsPerChunk: 5,
        });
        let guard = 0;
        while (result.more && guard++ < 100) {
            result = await runHealthCanadaSyncChunk({
                db, fetchFn, now: () => NOW, sliceBytes: 128, detailsPerChunk: 5,
            });
        }
        expect(result.error).toBeNull();
        const rows = await db.select().from(recalls);
        expect(rows).toHaveLength(1);
        expect(rows[0].id).toBe('health_canada:12345');
    });

    it('refuses to parse an oversized whole index when Range is ignored', async () => {
        const big = JSON.stringify(Array.from({ length: 4000 }, (_, i) => ({
            NID: i, Title: `Notice ${i} ${'x'.repeat(80)}`,
            URL: 'https://example.invalid', Organization: 'Consumer product safety',
            Product: 'Water heaters', Issue: '', 'What you should do': '',
            Category: '', 'Recall class': '', 'Last updated': '2026-12-20',
            Archived: '0',
        })));
        const fetchFn = async () => new Response(big, { status: 200 });
        const result = await runHealthCanadaSyncChunk({
            db, fetchFn, now: () => NOW,
        });
        expect(result.error).toMatch(/refusing to parse/);
        expect(await db.select().from(recalls)).toHaveLength(0);
        const state = await db.select().from(recallSyncState)
            .where(eq(recallSyncState.source, 'health_canada'));
        expect(state[0].lastSuccessAt).toBeNull();
        expect(state[0].lastError).toMatch(/refusing/);
    });

    it('a joint recall is reported once, Canada-only models still surface', async () => {
        await db.insert(recallSyncState).values([
            {
                source: 'cpsc', lastSuccessAt: new Date(NOW - DAY),
                recordCount: 1, updatedAt: new Date(NOW),
            },
            {
                source: 'health_canada', lastSuccessAt: new Date(NOW - DAY),
                recordCount: 1, updatedAt: new Date(NOW),
            },
        ]);
        const scope = JSON.stringify({
            serialRanges: [], serialPrefixes: [], serialSuffixes: [],
            manufactureFrom: null, manufactureTo: null,
            unrestricted: true, unparsedSerialScope: false,
        });
        const insertNotice = async (
            id: string, source: 'cpsc' | 'health_canada', model: string,
            rawJson: string | null,
        ) => {
            await db.insert(recalls).values({
                id, source, sourceId: id.split(':')[1], recallNumber: '1',
                recallDate: new Date(NOW - DAY),
                title: 'Acme dishwasher heating element fire',
                hazard: null, remedy: null, consumerContact: null, url: null,
                productsJson: JSON.stringify([{
                    name: 'Dishwasher', type: '', equipmentTypes: ['dishwasher'],
                }]),
                manufacturersJson: '[]', serialRangesJson: scope, rawJson,
                isWithdrawn: false,
                createdAt: new Date(NOW), updatedAt: new Date(NOW),
            });
            await db.insert(recallModels).values({
                id: `${id}:exact:${model}`, recallId: id,
                modelNormalized: model, modelRaw: model, matchKind: 'exact',
            });
        };
        await insertNotice('cpsc:1', 'cpsc', 'DW100', null);
        // Joint evidence is what allows suppression, not the shared model.
        await insertNotice('health_canada:RA-1', 'health_canada', 'DW100',
            JSON.stringify({ jointWithCpsc: true }));
        // A Canada-only model on its own notice still surfaces.
        await insertNotice('health_canada:RA-2', 'health_canada', 'DW200',
            JSON.stringify({ jointWithCpsc: false }));
        const result = await checkRecalls(db, {
            brand: 'Acme', model: 'DW100', equipmentType: 'dishwasher',
        }, NOW);
        expect(result.tier).toBe('recall');
        expect(result.notices).toHaveLength(1);
        expect(result.notices[0].source).toBe('cpsc');
        expect(result.attribution).toBeNull();

        const canadaOnly = await checkRecalls(db, {
            brand: 'Acme', model: 'DW200', equipmentType: 'dishwasher',
        }, NOW);
        expect(canadaOnly.tier).toBe('recall');
        expect(canadaOnly.notices.map((n) => n.id)).toEqual(['health_canada:RA-2']);
        expect(canadaOnly.attribution).toBe(HEALTH_CANADA_ATTRIBUTION);

        // Without joint evidence, a shared model is two notices, not one:
        // the Canada recall may cover different units than the CPSC one.
        await db.update(recalls)
            .set({ rawJson: JSON.stringify({ jointWithCpsc: false }) })
            .where(eq(recalls.id, 'health_canada:RA-1'));
        const both = await checkRecalls(db, {
            brand: 'Acme', model: 'DW100', equipmentType: 'dishwasher',
        }, NOW);
        expect(both.notices.map((n) => n.id).sort())
            .toEqual(['cpsc:1', 'health_canada:RA-1']);
    });

    it('joint dedupe requires CPSC coverage of the checked model', async () => {
        // HC lists A100 and B200, CPSC only A100: checking B200 must keep
        // the HC notice that names it; sharing A100 is not duplication.
        await db.insert(recallModels).values([
            {
                id: 'cpsc:2:exact:A100', recallId: 'cpsc:2',
                modelNormalized: 'A100', modelRaw: 'A100', matchKind: 'exact',
            },
            {
                id: 'health_canada:RA-3:exact:A100',
                recallId: 'health_canada:RA-3',
                modelNormalized: 'A100', modelRaw: 'A100', matchKind: 'exact',
            },
            {
                id: 'health_canada:RA-3:exact:B200',
                recallId: 'health_canada:RA-3',
                modelNormalized: 'B200', modelRaw: 'B200', matchKind: 'exact',
            },
        ]);
        const classified = [
            {
                row: {
                    id: 'cpsc:2', source: 'cpsc', rawJson: null,
                    title: 'Acme dishwasher heating element fire',
                    hazard: null, remedy: null,
                    recallDate: new Date(NOW - DAY),
                },
                level: 'possible',
            },
            {
                row: {
                    id: 'health_canada:RA-3', source: 'health_canada',
                    rawJson: JSON.stringify({ jointWithCpsc: true }),
                    title: 'Acme dishwasher heating element fire',
                    hazard: null, remedy: null,
                    recallDate: new Date(NOW - DAY),
                },
                level: 'possible',
            },
        ] as unknown as Classified[];
        const kept = await dedupeJointNotices(db, classified, 'B200');
        expect(kept.map((c) => c.row.id))
            .toEqual(['cpsc:2', 'health_canada:RA-3']);
        const deduped = await dedupeJointNotices(db, classified, 'A100');
        expect(deduped.map((c) => c.row.id)).toEqual(['cpsc:2']);
        // Same checked model and joint flag, but a distinct recall
        // identity: both notices stay.
        const distinct = classified.map((c) => c.row.id.startsWith('health')
            ? { ...c, row: { ...c.row, title: 'Acme dishwasher door latch injury' } }
            : c) as unknown as Classified[];
        const both = await dedupeJointNotices(db, distinct, 'A100');
        expect(both.map((c) => c.row.id))
            .toEqual(['cpsc:2', 'health_canada:RA-3']);
    });
});

describe('check metadata + readiness + duplicate serials', () => {
    let db: AppDrizzle;

    beforeEach(async () => {
        const test = createTestDb();
        db = test.db as unknown as AppDrizzle;
        await db.delete(recallCheckMetadata);
    });

    const template = {
        sections: [{
            id: 's1', title: 'Water heating',
            items: [
                {
                    id: 'wh1', label: 'Water heater',
                    attributes: [
                        { id: 'brand', name: 'Brand', type: 'text' },
                        { id: 'model', name: 'Model', type: 'text' },
                        { id: 'serial', name: 'Serial', type: 'text' },
                    ],
                },
                {
                    id: 'wh2', label: 'Water heater (basement)',
                    attributes: [
                        { id: 'brand', name: 'Brand', type: 'text' },
                        { id: 'model', name: 'Model', type: 'text' },
                        { id: 'serial', name: 'Serial', type: 'text' },
                    ],
                },
            ],
        }],
    };
    const results = {
        '_default:s1:wh1': {
            attributes: { brand: 'Giant', model: 'UG50', serial: 'ABC-123' },
        },
        '_default:s1:wh2': {
            attributes: { brand: 'Giant', model: 'UG50', serial: 'abc123' },
        },
    };

    it('extracts equipment items and flags the shared serial', () => {
        const items = extractEquipmentItems(template, results);
        expect(items).toHaveLength(2);
        expect(items[0].equipmentType).toBe('water_heater');
        const dupes = findDuplicateSerials(items);
        expect(dupes).toHaveLength(1);
        expect(dupes[0].serial).toBe('ABC123');
        expect(dupes[0].sameEquipment).toBe(true);
        expect(dupes[0].items.map((i) => i.itemId)).toEqual(['wh1', 'wh2']);
    });

    it('reads every unit scope and equipment group, with fuel and date year', () => {
        const multiTemplate = {
            sections: [{
                id: 'hvac', title: 'HVAC',
                items: [{
                    id: 'sys1', label: 'Heating system',
                    attributes: [
                        { id: 'cb', name: 'Condenser brand', type: 'text' },
                        { id: 'cm', name: 'Condenser model', type: 'text' },
                        { id: 'cs', name: 'Condenser serial', type: 'text' },
                        { id: 'ab', name: 'Air handler brand', type: 'text' },
                        { id: 'am', name: 'Air handler model', type: 'text' },
                        { id: 'af', name: 'Air handler fuel', type: 'text' },
                        { id: 'ad', name: 'Air handler manufacture date', type: 'text' },
                    ],
                }],
            }],
        };
        const multiResults = {
            '_default:hvac:sys1': {
                attributes: {
                    cb: 'Carrier', cm: 'CA1', cs: 'S100',
                    ab: 'Carrier', am: 'AH1', af: 'Natural Gas', ad: '03/2015',
                },
            },
            'unit-2:hvac:sys1': {
                attributes: { cb: 'Trane', cm: 'TR1', cs: 'S200' },
            },
        };
        const items = extractEquipmentItems(multiTemplate, multiResults);
        expect(items.map((i) => `${i.unitId}:${i.group ?? ''}:${i.model}`))
            .toEqual([
                '_default:Condenser:CA1',
                '_default:Air handler:AH1',
                'unit-2:Condenser:TR1',
            ]);
        const airHandler = items[1];
        expect(airHandler.fuel).toBe('Natural Gas');
        expect(airHandler.manufactureYear).toBe(2015);
    });

    it('malformed snapshots and results answer empty, never throw', () => {
        expect(extractEquipmentItems(
            { sections: 'nope' }, { '_default:s:i': { attributes: 'x' } },
        )).toEqual([]);
        expect(extractEquipmentItems(
            { sections: [{ id: 's', items: [{ id: 'i', attributes: [null, 42] }] }] },
            { '_default:s:i': null },
        )).toEqual([]);
        expect(extractEquipmentItems(null, null)).toEqual([]);
        expect(extractEquipmentItems('not json', '{}')).toEqual([]);
    });

    it('readiness: unchecked, then checked, then input change reopens it', async () => {
        const items = extractEquipmentItems(template, results);
        let readiness = await recallReadinessForInspection(db, 't1', 'insp1', items);
        expect(readiness.equipmentCount).toBe(2);
        expect(readiness.unchecked.map((u) => u.reason))
            .toEqual(['never_checked', 'never_checked']);

        await recordCheckMetadata(db, 't1',
            { inspectionId: 'insp1', sectionId: 's1', itemId: 'wh1' },
            { brand: 'Giant', model: 'UG50', serial: 'ABC-123' },
            {
                tier: 'none', dataAsOf: new Date(NOW).toISOString(),
                stale: false, notices: [], attribution: null,
                sources: {
                    cpsc: { available: true, dataAsOf: new Date(NOW).toISOString() },
                    healthCanada: { available: true, dataAsOf: new Date(NOW).toISOString() },
                },
            }, NOW);
        readiness = await recallReadinessForInspection(db, 't1', 'insp1', items);
        expect(readiness.checkedCount).toBe(1);
        expect(readiness.unchecked.map((u) => u.itemId)).toEqual(['wh2']);

        const changed = items.map((item) => item.itemId === 'wh1'
            ? { ...item, serial: 'XYZ-999' } : item);
        readiness = await recallReadinessForInspection(db, 't1', 'insp1', changed);
        expect(readiness.unchecked.find((u) => u.itemId === 'wh1')?.reason)
            .toBe('input_changed');

        // Another tenant's metadata never counts for this tenant.
        readiness = await recallReadinessForInspection(db, 't2', 'insp1', items);
        expect(readiness.checkedCount).toBe(0);
    });

    it('hash covers fuel, because the matcher excludes by it', async () => {
        const gas = await hashCheckInput({
            brand: 'Giant', model: 'UG50', serial: 'S1', fuel: 'Natural Gas',
        });
        const propane = await hashCheckInput({
            brand: 'Giant', model: 'UG50', serial: 'S1', fuel: 'Propane',
        });
        const lpg = await hashCheckInput({
            brand: 'Giant', model: 'UG50', serial: 'S1', fuel: 'LPG',
        });
        expect(gas).not.toBe(propane);
        expect(propane).toBe(lpg);
    });

    it('hash ignores separators and case, not identity', async () => {
        const a = await hashCheckInput({ brand: 'A. O. Smith', model: 'WH-50', serial: 'abc-1' });
        const b = await hashCheckInput({ brand: 'AO Smith', model: 'WH50', serial: 'ABC1' });
        const c = await hashCheckInput({ brand: 'AO Smith', model: 'WH51', serial: 'ABC1' });
        expect(a).toBe(b);
        expect(a).not.toBe(c);
    });
});

describe('not-a-match feedback', () => {
    let db: AppDrizzle;

    beforeEach(async () => {
        const test = createTestDb();
        db = test.db as unknown as AppDrizzle;
        await db.delete(recallMatchFeedback);
        await db.delete(recallModels);
        await db.delete(recallManufacturers);
        await db.delete(recalls);
        await db.insert(recalls).values({
            id: 'cpsc:42', source: 'cpsc', sourceId: '42', recallNumber: '42',
            recallDate: new Date(NOW), title: 'Acme dishwasher recall',
            hazard: null, remedy: null, consumerContact: null, url: null,
            productsJson: '[]', manufacturersJson: '[]',
            serialRangesJson: '{}', rawJson: null, isWithdrawn: false,
            createdAt: new Date(NOW), updatedAt: new Date(NOW),
        });
    });

    it('aggregates the unified feedback table per notice, tenant-scoped', async () => {
        await db.insert(recallMatchFeedback).values([
            {
                id: 'fb-1', tenantId: 't1', userId: 'u1', noticeId: 'cpsc:42',
                brand: 'Acme', model: 'DW-100', serial: null, createdAt: new Date(NOW),
            },
            {
                id: 'fb-2', tenantId: 't1', userId: 'u2', noticeId: 'cpsc:42',
                brand: 'Acme', model: 'DW200', serial: 'S1', createdAt: new Date(NOW + DAY),
            },
            {
                id: 'fb-3', tenantId: 't2', userId: 'u3', noticeId: 'cpsc:42',
                brand: 'Acme', model: 'DW-100', serial: null, createdAt: new Date(NOW),
            },
        ]);

        const summary = await notAMatchSummary(db, 't1');
        expect(summary).toHaveLength(1);
        expect(summary[0].dismissals).toBe(2);
        expect(summary[0].source).toBe('cpsc');
        expect(summary[0].models).toEqual(['DW100', 'DW200']);
        expect(summary[0].title).toBe('Acme dishwasher recall');
        expect(summary[0].lastDismissedAt).toBe(new Date(NOW + DAY).toISOString());
        expect((await notAMatchSummary(db, 't2'))[0].dismissals).toBe(1);
        expect(await notAMatchSummary(db, 't3')).toEqual([]);
    });
});

describe('continuous monitoring', () => {
    let db: AppDrizzle;

    beforeEach(async () => {
        const test = createTestDb();
        db = test.db as unknown as AppDrizzle;
        await db.delete(recallMonitorAlerts);
        await db.delete(notifications);
        await db.delete(recallModels);
        await db.delete(recallManufacturers);
        await db.delete(recalls);
        await db.delete(recallSyncState);
        await db.delete(inspectionResults);
        await db.delete(inspections);
        await db.delete(users);
        await db.delete(tenants);

        await db.insert(tenants).values({
            id: 't1', slug: 'acme', createdAt: new Date(NOW),
        });
        await db.insert(users).values({
            id: 'owner1', tenantId: 't1', email: 'owner@example.invalid',
            passwordHash: 'x', role: 'owner', createdAt: new Date(NOW),
        });
        await db.insert(recallSyncState).values({
            source: 'cpsc', lastSuccessAt: new Date(NOW - DAY),
            recordCount: 1, updatedAt: new Date(NOW),
        });
        const scope = JSON.stringify({
            serialRanges: [], serialPrefixes: [], serialSuffixes: [],
            manufactureFrom: null, manufactureTo: null,
            unrestricted: true, unparsedSerialScope: false,
        });
        await db.insert(recalls).values({
            id: 'cpsc:9', source: 'cpsc', sourceId: '9', recallNumber: '9',
            recallDate: new Date(NOW - DAY), title: 'Giant water heater recall',
            hazard: 'Fire hazard', remedy: 'Contact Giant', consumerContact: null,
            url: 'https://example.invalid/recall',
            productsJson: JSON.stringify([{
                name: 'Water heater', type: '', equipmentTypes: ['water_heater'],
            }]),
            manufacturersJson: '[]', serialRangesJson: scope, rawJson: null,
            isWithdrawn: false, createdAt: new Date(NOW), updatedAt: new Date(NOW),
        });
        await db.insert(recallModels).values({
            id: 'cpsc:9:exact:UG50', recallId: 'cpsc:9',
            modelNormalized: 'UG50', modelRaw: 'UG50', matchKind: 'exact',
        });
        await db.insert(recallManufacturers).values({
            id: 'cpsc:9:giant', recallId: 'cpsc:9', manufacturerNormalized: 'giant',
        });

        const template = {
            sections: [{
                id: 's1', title: 'Water heating',
                items: [{
                    id: 'wh1', label: 'Water heater',
                    attributes: [
                        { id: 'brand', name: 'Brand', type: 'text' },
                        { id: 'model', name: 'Model', type: 'text' },
                        { id: 'serial', name: 'Serial', type: 'text' },
                    ],
                }],
            }],
        };
        await db.insert(inspections).values({
            id: 'insp1', tenantId: 't1', inspectorId: 'owner1',
            propertyAddress: '1 Main St', date: '2026-12-01',
            status: 'completed', reportStatus: 'published',
            templateSnapshot: template, createdAt: new Date(NOW),
        });
        await db.insert(inspectionResults).values({
            id: 'res1', tenantId: 't1', inspectionId: 'insp1',
            data: {
                '_default:s1:wh1': {
                    attributes: { brand: 'Giant', model: 'UG50', serial: 'S1' },
                },
            },
            lastSyncedAt: new Date(NOW),
        });
    });

    it('definite recall notifies once with item location; re-scan is silent', async () => {
        const first = await runRecallMonitorChunk(db, { nowMs: NOW });
        expect(first.recallAlerts).toBe(1);
        expect(first.possibleAlerts).toBe(0);
        const notices = await db.select().from(notifications);
        expect(notices).toHaveLength(1);
        expect(notices[0].type).toBe('equipment.recall_monitor');
        expect(notices[0].body).toContain('Water heater');
        expect(notices[0].body).toContain('item wh1');
        expect((notices[0].metadata as { itemId: string }).itemId).toBe('wh1');

        const second = await runRecallMonitorChunk(db, { nowMs: NOW + DAY });
        expect(second.recallAlerts).toBe(0);
        expect(await db.select().from(notifications)).toHaveLength(1);
        expect(await db.select().from(recallMonitorAlerts)).toHaveLength(1);
    });

    it('a possible alert that upgrades to definite notifies then', async () => {
        await db.insert(recallMonitorAlerts).values({
            id: 'alert-possible', tenantId: 't1', inspectionId: 'insp1',
            unitId: '_default', sectionId: 's1', itemId: 'wh1',
            itemLabel: 'Water heater', recallId: 'cpsc:9',
            level: 'possible', notifiedAt: null, createdAt: new Date(NOW - DAY),
        });
        const result = await runRecallMonitorChunk(db, { nowMs: NOW });
        expect(result.recallAlerts).toBe(1);
        const alerts = await db.select().from(recallMonitorAlerts);
        expect(alerts).toHaveLength(1);
        expect(alerts[0].level).toBe('recall');
        expect(alerts[0].notifiedAt).not.toBeNull();
        expect(await db.select().from(notifications)).toHaveLength(1);
    });

    it('an unnotified definite alert retries instead of staying silent', async () => {
        await db.insert(recallMonitorAlerts).values({
            id: 'alert-unnotified', tenantId: 't1', inspectionId: 'insp1',
            unitId: '_default', sectionId: 's1', itemId: 'wh1',
            itemLabel: 'Water heater', recallId: 'cpsc:9',
            level: 'recall', notifiedAt: null, createdAt: new Date(NOW - DAY),
        });
        const result = await runRecallMonitorChunk(db, { nowMs: NOW });
        expect(result.recallAlerts).toBe(1);
        expect(await db.select().from(notifications)).toHaveLength(1);
        const alerts = await db.select().from(recallMonitorAlerts);
        expect(alerts[0].notifiedAt).not.toBeNull();
    });

    it('the item budget bounds a chunk and resumes inside the inspection', async () => {
        const first = await runRecallMonitorChunk(db, { nowMs: NOW, itemLimit: 0 });
        expect(first.equipmentChecked).toBe(0);
        expect(first.more).toBe(true);
        expect(first.wrapped).toBe(false);
        const second = await runRecallMonitorChunk(db, { nowMs: NOW });
        expect(second.equipmentChecked).toBe(1);
        expect(second.recallAlerts).toBe(1);
        expect(second.wrapped).toBe(true);
    });

    it('is due after a sync lands, not on a fixed clock', async () => {
        expect(await recallMonitorDue(db, NOW)).toBe(true);
        await runRecallMonitorChunk(db, { nowMs: NOW });
        expect(await recallMonitorDue(db, NOW + DAY)).toBe(false);
        await db.update(recallSyncState)
            .set({ updatedAt: new Date(NOW + DAY) })
            .where(eq(recallSyncState.source, 'cpsc'));
        expect(await recallMonitorDue(db, NOW + DAY)).toBe(true);
        const state = await db.select().from(recallMonitorState);
        expect(state[0].librarySyncedAt).not.toBeNull();
    });

    it('scans a published ancillary report, not the draft primary', async () => {
        await db.update(inspections).set({ reportStatus: 'in_progress' })
            .where(eq(inspections.id, 'insp1'));
        await db.insert(reports).values([
            {
                id: 'rep-primary', tenantId: 't1', inspectionId: 'insp1',
                kind: 'primary', title: 'Primary', status: 'in_progress',
                createdAt: new Date(NOW),
            },
            {
                id: 'rep-ancillary', tenantId: 't1', inspectionId: 'insp1',
                kind: 'ancillary', title: 'Ancillary', status: 'published',
                publishedAt: new Date(NOW - DAY), createdAt: new Date(NOW),
            },
        ]);
        await db.insert(inspectionResults).values({
            id: 'res-ancillary', tenantId: 't1', inspectionId: 'insp1',
            reportId: 'rep-ancillary',
            data: {
                '_default:s1:wh1': {
                    attributes: { brand: 'Giant', model: 'UG50', serial: 'S2' },
                },
            },
            lastSyncedAt: new Date(NOW),
        });
        const result = await runRecallMonitorChunk(db, { nowMs: NOW });
        expect(result.recallAlerts).toBe(1);
        const alerts = await db.select().from(recallMonitorAlerts);
        expect(alerts).toHaveLength(1);
        expect(alerts[0].reportId).toBe('rep-ancillary');
    });

    it('a reopened primary report keeps its identity in the scan', async () => {
        await db.insert(reports).values({
            id: 'rep-primary', tenantId: 't1', inspectionId: 'insp1',
            kind: 'primary', title: 'Primary', status: 'in_progress',
            publishedAt: new Date(NOW - DAY), createdAt: new Date(NOW),
        });
        // The draft no longer names the recalled unit; the frozen
        // published version still does, and that is what clients read.
        await db.update(inspectionResults).set({
            data: {
                '_default:s1:wh1': {
                    attributes: { brand: 'Giant', model: 'OTHER9', serial: 'S1' },
                },
            },
        }).where(eq(inspectionResults.id, 'res1'));
        const insp = await db.select().from(inspections)
            .where(eq(inspections.id, 'insp1'));
        await db.insert(reportVersions).values({
            id: 'ver1', tenantId: 't1', inspectionId: 'insp1',
            reportId: 'rep-primary', versionNumber: 1,
            snapshotJson: JSON.stringify({
                inspection: { templateSnapshot: insp[0].templateSnapshot },
                data: {
                    '_default:s1:wh1': {
                        attributes: {
                            brand: 'Giant', model: 'UG50', serial: 'S1',
                        },
                    },
                },
                units: [],
            }),
            publishedAt: new Date(NOW - DAY), publishedBy: 'owner1',
        });
        const result = await runRecallMonitorChunk(db, { nowMs: NOW });
        expect(result.recallAlerts).toBe(1);
        const alerts = await db.select().from(recallMonitorAlerts);
        expect(alerts).toHaveLength(1);
        expect(alerts[0].reportId).toBe('rep-primary');
    });

    it('lastRunAt stays at sweep start across chunks', async () => {
        const first = await runRecallMonitorChunk(db, {
            nowMs: NOW, itemLimit: 0,
        });
        expect(first.more).toBe(true);
        await runRecallMonitorChunk(db, { nowMs: NOW + DAY });
        const state = await db.select().from(recallMonitorState);
        expect(state[0].lastRunAt?.getTime()).toBe(NOW);
    });

    it('possible matches wait for the weekly digest', async () => {
        // Brand-only hit: change the recorded model so only the brand matches.
        await db.update(inspectionResults).set({
            data: {
                '_default:s1:wh1': {
                    attributes: { brand: 'Giant', model: 'OTHER9', serial: 'S1' },
                },
            },
        }).where(eq(inspectionResults.id, 'res1'));

        const first = await runRecallMonitorChunk(db, { nowMs: NOW });
        expect(first.recallAlerts).toBe(0);
        expect(first.possibleAlerts).toBe(1);
        // First sweep also sends the digest (never sent before).
        const notices = await db.select().from(notifications);
        expect(notices).toHaveLength(1);
        expect(notices[0].type).toBe('equipment.recall_possible_digest');
        const alerts = await db.select().from(recallMonitorAlerts);
        expect(alerts[0].notifiedAt).not.toBeNull();

        const second = await runRecallMonitorChunk(db, { nowMs: NOW + DAY });
        expect(second.possibleAlerts).toBe(0);
        expect(second.digestsSent).toBe(0);
        expect(await db.select().from(notifications)).toHaveLength(1);
    });
});

describe('lifespan reference', () => {
    it('answers range, position and disclaimer; unknown types answer null', () => {
        const past = lifespanReference({
            equipmentType: 'water_heater', manufactureYear: 2010, asOfYear: 2027,
        });
        expect(past?.ageYears).toBe(17);
        expect(past?.position).toBe('past_typical');
        expect(past?.label).toContain('not a prediction');
        const young = lifespanReference({
            equipmentType: 'furnace', manufactureYear: 2024, asOfYear: 2027,
        });
        expect(young?.position).toBe('within_typical');
        const unknownAge = lifespanReference({
            equipmentType: 'furnace', asOfYear: 2027,
        });
        expect(unknownAge?.position).toBe('unknown_age');
        expect(lifespanReference({
            equipmentType: 'appliance', manufactureYear: 2020, asOfYear: 2027,
        })).toBeNull();
        expect(lifespanReference({
            equipmentType: 'furnace', manufactureYear: 2999, asOfYear: 2027,
        })?.ageYears).toBeNull();
    });
});
