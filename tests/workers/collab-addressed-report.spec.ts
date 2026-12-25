/**
 * One collaborative document per REPORT: hydrating an ancillary report's
 * document seeds that report's own template structure and imports that
 * report's own findings — never the primary report's.
 *
 * The document object is keyed by report, but hydration used to read the
 * inspection's template snapshot and whichever `inspection_results` row an
 * inspection-keyed read reached first. On an inspection delivering a
 * standard report and a sewer report, opening the sewer editor could seed
 * the standard structure, import the standard findings, and then persist
 * them over the sewer row.
 *
 * Real Durable Object in workerd, seeded through D1 like production.
 */
import { env, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import type * as Y from 'yjs';
import { INSPECTION_RESULTS_TEST_DDL } from '../helpers/inline-ddl';
import type { InspectionDocDO } from '../../server/durable-objects/inspection-doc';

interface TestBindings { DB: D1Database; INSPECTION_DOC: DurableObjectNamespace<InspectionDocDO> }
const b = env as unknown as TestBindings;

const TENANT = 'tenant-addressed';
const PRIMARY_KEY = '_default:roof:covering';
const SEWER_KEY = '_default:sewer:line';

const snapshot = (section: string, item: string) => JSON.stringify({
    schemaVersion: 2,
    sections: [{ id: section, title: section, items: [{ id: item, label: item, type: 'rich' }] }],
});
const finding = (key: string, notes: string) => JSON.stringify({ [key]: { rating: 'Defect', notes } });

interface DOInternals { doc: Y.Doc }

function notesOf(doc: Y.Doc, key: string): unknown {
    const entry = doc.getMap('results').get(key) as Y.Map<unknown> | undefined;
    return entry?.get('notes');
}
function keysOf(doc: Y.Doc): string[] {
    return [...doc.getMap('results').keys()].sort();
}

async function openDocument(inspectionId: string, reportId: string): Promise<{ keys: string[]; primaryNotes: unknown; sewerNotes: unknown }> {
    const stub = b.INSPECTION_DOC.get(b.INSPECTION_DOC.idFromName(`${TENANT}:${reportId}`));
    return runInDurableObject(stub, async (instance: InspectionDocDO) => {
        const res = await instance.fetch(new Request('https://do.local/ws', {
            headers: {
                Upgrade: 'websocket',
                'x-tenant-id': TENANT,
                'x-inspection-id': inspectionId,
                'x-report-id': reportId,
                'x-user-id': 'u1',
                'x-report-locked': '0',
                'x-report-checked-at': String(Date.now() + 1_000),
            },
        }));
        res.webSocket?.accept();
        res.webSocket?.close();
        const doc = (instance as unknown as DOInternals).doc;
        return { keys: keysOf(doc), primaryNotes: notesOf(doc, PRIMARY_KEY), sewerNotes: notesOf(doc, SEWER_KEY) };
    });
}

describe('a report document hydrates from its own report', () => {
    beforeAll(async () => {
        await b.DB.exec(INSPECTION_RESULTS_TEST_DDL);
        await b.DB.exec('CREATE TABLE IF NOT EXISTS inspections (id TEXT PRIMARY KEY NOT NULL, tenant_id TEXT NOT NULL, template_snapshot TEXT);');
        await b.DB.exec('CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY NOT NULL, tenant_id TEXT NOT NULL, inspection_id TEXT NOT NULL, kind TEXT NOT NULL, template_snapshot TEXT);');
    });

    beforeEach(async () => {
        await b.DB.exec('DELETE FROM inspection_results; DELETE FROM reports; DELETE FROM inspections;');
    });

    async function seed(inspectionId: string, primaryId: string, sewerId: string) {
        await b.DB.prepare('INSERT INTO inspections (id, tenant_id, template_snapshot) VALUES (?, ?, ?)')
            .bind(inspectionId, TENANT, snapshot('roof', 'covering')).run();
        await b.DB.prepare('INSERT INTO reports (id, tenant_id, inspection_id, kind, template_snapshot) VALUES (?, ?, ?, ?, ?)')
            .bind(primaryId, TENANT, inspectionId, 'primary', null).run();
        await b.DB.prepare('INSERT INTO reports (id, tenant_id, inspection_id, kind, template_snapshot) VALUES (?, ?, ?, ?, ?)')
            .bind(sewerId, TENANT, inspectionId, 'ancillary', snapshot('sewer', 'line')).run();
        // The primary row is inserted first on purpose: an inspection-keyed
        // read reaches it first, which is the old cross-report import.
        await b.DB.prepare('INSERT INTO inspection_results (id, tenant_id, inspection_id, data, last_synced_at, report_id) VALUES (?, ?, ?, ?, ?, ?)')
            .bind(`res-${primaryId}`, TENANT, inspectionId, finding(PRIMARY_KEY, 'Primary finding.'), 1, primaryId).run();
        await b.DB.prepare('INSERT INTO inspection_results (id, tenant_id, inspection_id, data, last_synced_at, report_id) VALUES (?, ?, ?, ?, ?, ?)')
            .bind(`res-${sewerId}`, TENANT, inspectionId, finding(SEWER_KEY, 'Sewer finding.'), 1, sewerId).run();
    }

    it('the ancillary document seeds the ancillary structure and imports the ancillary findings only', async () => {
        const inspectionId = `insp-${crypto.randomUUID()}`;
        const primaryId = `rep-primary-${crypto.randomUUID()}`;
        const sewerId = `rep-sewer-${crypto.randomUUID()}`;
        await seed(inspectionId, primaryId, sewerId);

        const sewer = await openDocument(inspectionId, sewerId);
        expect(sewer.keys).toEqual([SEWER_KEY]);
        expect(sewer.sewerNotes).toBe('Sewer finding.');
        expect(sewer.primaryNotes).toBeUndefined();
    });

    it('the primary document seeds the inspection structure and imports the primary findings only (control)', async () => {
        const inspectionId = `insp-${crypto.randomUUID()}`;
        const primaryId = `rep-primary-${crypto.randomUUID()}`;
        const sewerId = `rep-sewer-${crypto.randomUUID()}`;
        await seed(inspectionId, primaryId, sewerId);

        const primary = await openDocument(inspectionId, primaryId);
        expect(primary.keys).toEqual([PRIMARY_KEY]);
        expect(primary.primaryNotes).toBe('Primary finding.');
        expect(primary.sewerNotes).toBeUndefined();
    });
});
