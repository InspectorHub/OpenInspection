/**
 * Row building and upsert for the recall sync (see `sync.ts` for the sync
 * design): an extracted notice becomes its recall row plus model and
 * manufacturer index rows, written as one batch per record.
 */
import { eq } from 'drizzle-orm';
import { recalls, recallModels, recallManufacturers } from '../db/schema/recall';
import type { AppDrizzle } from '../route-helpers';
import type { ExtractedRecall } from './extract';
import { RECALL_SOURCE } from './sync-state';

/** Deterministic row id shared by seed and sync: `<source>:<source_id>`. */
function recallRowId(sourceId: string): string {
    return `${RECALL_SOURCE}:${sourceId}`;
}

export function buildRecallRows(extracted: ExtractedRecall, nowMs: number) {
    const id = recallRowId(extracted.sourceId);
    return {
        recall: {
            id,
            source: RECALL_SOURCE,
            sourceId: extracted.sourceId,
            recallNumber: extracted.recallNumber,
            recallDate: extracted.recallDateMs === null ? null : new Date(extracted.recallDateMs),
            title: extracted.title,
            hazard: extracted.hazard,
            remedy: extracted.remedy,
            consumerContact: extracted.consumerContact,
            url: extracted.url,
            productsJson: JSON.stringify(extracted.products),
            manufacturersJson: JSON.stringify(extracted.manufacturerNames),
            serialRangesJson: JSON.stringify(extracted.serialScope),
            rawJson: JSON.stringify(extracted.raw),
            isWithdrawn: false,
            createdAt: new Date(nowMs),
            updatedAt: new Date(nowMs),
        },
        models: extracted.models.map((m) => ({
            id: `${id}:${m.kind}:${m.normalized}`,
            recallId: id,
            modelNormalized: m.normalized,
            modelRaw: m.raw,
            matchKind: m.kind,
        })),
        manufacturers: extracted.manufacturerAliases.map((alias) => ({
            id: `${id}:${alias}`,
            recallId: id,
            manufacturerNormalized: alias,
        })),
    };
}

/**
 * Run statements as one D1 batch when the driver supports it (production),
 * sequentially otherwise (better-sqlite3 in unit tests has no batch). One
 * batch per record keeps a record's recall/models/manufacturers atomic and
 * counts as one D1 subrequest.
 */
async function runBatch(db: AppDrizzle, statements: unknown[]): Promise<void> {
    const maybeBatch = (db as { batch?: (s: unknown[]) => Promise<unknown> }).batch;
    if (typeof maybeBatch === 'function') {
        await maybeBatch.call(db, statements);
        return;
    }
    for (const statement of statements) await statement;
}

export async function upsertRows(
    db: AppDrizzle, rows: ReturnType<typeof buildRecallRows>,
): Promise<void> {
    const update: Record<string, unknown> = { ...rows.recall };
    delete update.id;
    delete update.createdAt;
    const statements: unknown[] = [
        db.insert(recalls).values(rows.recall).onConflictDoUpdate({
            target: [recalls.source, recalls.sourceId],
            set: update,
        }),
        db.delete(recallModels).where(eq(recallModels.recallId, rows.recall.id)),
        db.delete(recallManufacturers).where(eq(recallManufacturers.recallId, rows.recall.id)),
    ];
    if (rows.models.length > 0) statements.push(db.insert(recallModels).values(rows.models));
    if (rows.manufacturers.length > 0) statements.push(db.insert(recallManufacturers).values(rows.manufacturers));
    await runBatch(db, statements);
}
