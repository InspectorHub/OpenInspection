/**
 * Row building and upsert for the recall sync (see `sync.ts` for the sync
 * design): an extracted notice becomes its recall row plus model and
 * manufacturer index rows, written as one batch per record.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { recalls, recallModels, recallManufacturers } from '../db/schema/recall';
import type { AppDrizzle } from '../route-helpers';
import type { ExtractedRecall } from './extract';
import { RECALL_SOURCE, lockFenceStatement, type SyncSource } from './sync-state';

/** Deterministic row id shared by seed and sync: `<source>:<source_id>`. */
function recallRowId(source: SyncSource, sourceId: string): string {
    return `${source}:${sourceId}`;
}

export function buildRecallRows(
    extracted: ExtractedRecall, nowMs: number, source: SyncSource = RECALL_SOURCE,
) {
    const id = recallRowId(source, extracted.sourceId);
    return {
        recall: {
            id,
            source,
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

/** D1 binds at most 100 parameters per statement, batch or not. */
const D1_MAX_PARAMETERS = 100;

/**
 * Split rows so no insert statement binds more than D1's parameter
 * limit: model rows bind five parameters (20 rows per statement),
 * manufacturer rows three (33). A notice with 124 models is one batch
 * of split statements, still atomic per record.
 */
export function chunkByParameters<T>(rows: T[], parametersPerRow: number): T[][] {
    const size = Math.max(1, Math.floor(D1_MAX_PARAMETERS / parametersPerRow));
    const chunks: T[][] = [];
    for (let i = 0; i < rows.length; i += size) chunks.push(rows.slice(i, i + size));
    return chunks;
}

export async function upsertRows(
    db: AppDrizzle,
    rows: ReturnType<typeof buildRecallRows>,
    fence?: { token: string; nowMs: number; source?: SyncSource },
): Promise<void> {
    const update: Record<string, unknown> = { ...rows.recall };
    delete update.id;
    delete update.createdAt;
    const statements: unknown[] = [
        // First in the batch: aborts the whole record write when the
        // sync lease is no longer ours (see lockFenceStatement).
        ...(fence ? [lockFenceStatement(db, fence.token, fence.nowMs, fence.source)] : []),
        db.insert(recalls).values(rows.recall).onConflictDoUpdate({
            target: [recalls.source, recalls.sourceId],
            set: update,
        }),
        db.delete(recallModels).where(eq(recallModels.recallId, rows.recall.id)),
        db.delete(recallManufacturers).where(eq(recallManufacturers.recallId, rows.recall.id)),
    ];
    for (const chunk of chunkByParameters(rows.models, 5)) {
        statements.push(db.insert(recallModels).values(chunk));
    }
    for (const chunk of chunkByParameters(rows.manufacturers, 3)) {
        statements.push(db.insert(recallManufacturers).values(chunk));
    }
    await runBatch(db, statements);
}

/** Withdraw stored notices under the sync lock fence, like upserts. */
export async function withdrawRows(
    db: AppDrizzle,
    ids: readonly string[],
    fence: { token: string; nowMs: number; source: SyncSource },
): Promise<void> {
    if (ids.length === 0) return;
    await runBatch(db, [
        lockFenceStatement(db, fence.token, fence.nowMs, fence.source),
        db.update(recalls)
            .set({ isWithdrawn: true, updatedAt: new Date(fence.nowMs) })
            .where(and(
                eq(recalls.source, fence.source),
                inArray(recalls.id, [...ids]),
            )),
    ]);
}
