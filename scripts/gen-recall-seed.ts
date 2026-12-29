#!/usr/bin/env tsx
/**
 * Generate the equipment-recall seed migration from the CPSC corpus.
 *
 *   npx tsx scripts/gen-recall-seed.ts --out migrations/0007_recall_seed.sql
 *   npx tsx scripts/gen-recall-seed.ts --input corpus.json --out <file>
 *   npx tsx scripts/gen-recall-seed.ts --since 2027-01-01 --out migrations/NNNN_recall_seed_refresh.sql
 *
 * Why a seed migration at all: the full CPSC corpus is ~10k notices /
 * ~28 MB of JSON. Parsing it inside a Worker invocation is far beyond the
 * Workers Free 10 ms CPU ceiling, so a fresh standalone deployment must not
 * start by fetching it. The equipment-relevant subset (a few hundred
 * notices) ships as INSERTs in a migration — applied by
 * `wrangler d1 migrations apply`, zero Worker CPU — and the daily sync job
 * only fetches small incremental windows afterwards. Importing the seed as
 * JSON into the Worker bundle was rejected: it would count against the
 * 3 MiB Free script limit and its parse would land in an invocation.
 *
 * This script runs offline (release-time), where CPU is not the constraint,
 * and reuses the exact extraction code the sync job runs
 * (server/lib/recall/extract.ts) so seeded rows and synced rows are
 * identical in shape and normalization.
 *
 * Refreshing in a later release: generate a NEW numbered migration with
 * --since <previous seed date>; INSERT OR IGNORE makes overlap harmless,
 * and the sync-state row is only inserted when absent, so a deployment
 * that has been syncing keeps its own cursor. Never edit a shipped seed
 * migration in place — deployments that applied it will not re-run it.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { extractRecall, parseCpscDate, type ExtractedRecall } from '../server/lib/recall/extract';
import { parseCpscText, CPSC_ENDPOINT } from '../server/lib/recall/cpsc';
import { buildRecallRows } from '../server/lib/recall/sync';

interface Args {
    out: string;
    input: string | null;
    sinceMs: number | null;
    seedMs: number;
}

function parseArgs(argv: string[]): Args {
    const args: Args = { out: '', input: null, sinceMs: null, seedMs: Date.now() };
    for (let i = 0; i < argv.length; i++) {
        const flag = argv[i];
        const value = argv[++i];
        if (!value) throw new Error(`${flag} needs a value`);
        if (flag === '--out') args.out = value;
        else if (flag === '--input') args.input = value;
        else if (flag === '--since') args.sinceMs = Date.parse(value);
        else if (flag === '--seed-date') args.seedMs = Date.parse(value);
        else throw new Error(`unknown flag ${flag}`);
    }
    if (!args.out) throw new Error('--out <migration.sql> is required');
    if (args.sinceMs !== null && !Number.isFinite(args.sinceMs)) throw new Error('--since is not a date');
    if (!Number.isFinite(args.seedMs)) throw new Error('--seed-date is not a date');
    return args;
}

function sqlValue(value: string | number | boolean | Date | null): string {
    if (value === null) return 'NULL';
    if (value instanceof Date) return String(value.getTime());
    if (typeof value === 'boolean') return value ? '1' : '0';
    if (typeof value === 'number') return String(value);
    return `'${value.replace(/'/g, "''")}'`;
}

function insertStatement(table: string, columns: string[], rows: Array<Array<string | number | boolean | Date | null>>): string {
    const values = rows.map((row) => `(${row.map(sqlValue).join(',')})`).join(',\n');
    return `INSERT OR IGNORE INTO \`${table}\` (${columns.map((c) => `\`${c}\``).join(',')}) VALUES\n${values};`;
}

async function main(): Promise<void> {
    const args = parseArgs(process.argv.slice(2));
    const text = args.input
        ? readFileSync(args.input, 'utf8')
        : await (await fetch(`${CPSC_ENDPOINT}?format=json`)).text();
    // Offline corpus: no window cap, but the error-record shape check stands.
    const records = parseCpscText(text, Number.MAX_SAFE_INTEGER);

    const extracted: ExtractedRecall[] = [];
    for (const record of records) {
        if (args.sinceMs !== null) {
            const published = parseCpscDate(record.LastPublishDate);
            if (published === null || published < args.sinceMs) continue;
        }
        const result = extractRecall(record);
        if (result) extracted.push(result);
    }
    extracted.sort((a, b) => Number(a.sourceId) - Number(b.sourceId));

    const seedDate = new Date(args.seedMs).toISOString();
    const header: string[] = [
        '-- Equipment recall seed: CPSC notices filtered to major appliances,',
        '-- HVAC and water heating, extracted by scripts/gen-recall-seed.ts',
        `-- from the SaferProducts corpus as of ${seedDate}.`,
        '--',
        '-- Seed-first is a CPU decision, not a convenience: parsing the full',
        '-- corpus in a Worker would exceed the Free-tier 10 ms invocation',
        '-- ceiling many times over, so a fresh deployment starts populated',
        '-- from this migration and the daily sync job only fetches small',
        '-- incremental windows. INSERT OR IGNORE throughout: replaying this',
        '-- file, or overlapping a later refresh seed, changes nothing.',
        `-- Notices: ${extracted.length}. Source: ${CPSC_ENDPOINT} (public data).`,
        '',
    ];

    const statements: string[] = [];
    const recallColumns = [
        'id', 'source', 'source_id', 'recall_number', 'recall_date', 'title',
        'hazard', 'remedy', 'consumer_contact', 'url', 'products_json',
        'manufacturers_json', 'serial_ranges_json', 'raw_json', 'is_withdrawn',
        'created_at', 'updated_at',
    ];
    const modelRows: Array<Array<string | number | boolean | Date | null>> = [];
    const manufacturerRows: Array<Array<string | number | boolean | Date | null>> = [];

    for (const item of extracted) {
        const rows = buildRecallRows(item, args.seedMs);
        const r = rows.recall;
        statements.push(insertStatement('recalls', recallColumns, [[
            r.id, r.source, r.sourceId, r.recallNumber, r.recallDate, r.title,
            r.hazard, r.remedy, r.consumerContact, r.url, r.productsJson,
            r.manufacturersJson, r.serialRangesJson, r.rawJson, r.isWithdrawn,
            r.createdAt, r.updatedAt,
        ]]));
        for (const m of rows.models) modelRows.push([m.id, m.recallId, m.modelNormalized, m.modelRaw, m.matchKind]);
        for (const m of rows.manufacturers) manufacturerRows.push([m.id, m.recallId, m.manufacturerNormalized]);
    }

    const chunk = <T,>(items: T[], size: number): T[][] => {
        const out: T[][] = [];
        for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
        return out;
    };
    for (const rows of chunk(modelRows, 100)) {
        statements.push(insertStatement('recall_models',
            ['id', 'recall_id', 'model_normalized', 'model_raw', 'match_kind'], rows));
    }
    for (const rows of chunk(manufacturerRows, 100)) {
        statements.push(insertStatement('recall_manufacturers',
            ['id', 'recall_id', 'manufacturer_normalized'], rows));
    }

    // The sync-state row is what makes the seed a library rather than a pile
    // of rows: last_success_at is the snapshot date (matching answers with
    // that data date, stale after 3 days until the first daily sync), and
    // the publish cursor tells the first incremental window where to start.
    // INSERT OR IGNORE: a deployment that already syncs keeps its own state.
    statements.push(insertStatement('recall_sync_state', [
        'source', 'last_success_at', 'last_publish_cursor', 'record_count',
        'last_error', 'lock_token', 'lock_expires_at', 'backfill_cursor',
        'continuation_json', 'last_reconciled_at', 'updated_at',
    ], [[
        'cpsc', args.seedMs, args.seedMs, extracted.length,
        null, null, null, null, null, args.seedMs, args.seedMs,
    ]]));

    // Every statement carries the drizzle `--> statement-breakpoint`
    // separator: wrangler and the worker-test migration replay split a
    // migration file on it, so without separators the whole seed is sent
    // to D1 as one 1.4 MB statement and rejected (D1_EXEC_ERROR).
    const sql = `${header.join('\n')}\n${statements.join('--> statement-breakpoint\n')}\n`;
    writeFileSync(args.out, sql);
    console.log(
        `seed: ${extracted.length} notices, ${modelRows.length} model rows, `
        + `${manufacturerRows.length} manufacturer rows, ${sql.length} bytes -> ${args.out}`,
    );
}

main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
});
