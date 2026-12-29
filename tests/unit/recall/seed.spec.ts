/**
 * Seed migration version discipline: a notice and its index rows move
 * together. A refresh seed replaces an older stored notice whole; an
 * older seed replayed over a newer synced notice changes neither the
 * parent nor its lookup keys; the sync cursor is never reset.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import type { Database } from 'better-sqlite3';
import { createTestDb } from '../db';
import { extractRecall, type CpscRecord } from '../../../server/lib/recall/extract';
import { buildRecallSeedSql } from '../../../scripts/gen-recall-seed';

function record(model: string, title: string): CpscRecord {
    return {
        RecallID: 42, RecallNumber: '30042',
        RecallDate: '2026-12-20T00:00:00', LastPublishDate: '2026-12-28T00:00:00',
        Title: title,
        Description: `This recall involves Acme refrigerators with model number ${model}.`,
        URL: null, ConsumerContact: null,
        Products: [{ Name: 'Acme Refrigerators', Model: '', Type: 'Refrigerators' }],
        Manufacturers: [{ Name: 'Acme Appliances Inc., of Nowhere' }],
        Hazards: [], Remedies: [], Images: [],
    };
}

describe('recall seed SQL', () => {
    let sqlite: Database;

    beforeEach(() => {
        const test = createTestDb();
        sqlite = test.sqlite;
        sqlite.exec('DELETE FROM recall_models; DELETE FROM recall_manufacturers;'
            + ' DELETE FROM recalls; DELETE FROM recall_sync_state;');
    });

    function applySeed(model: string, title: string, seedMs: number) {
        const extracted = extractRecall(record(model, title));
        expect(extracted).not.toBeNull();
        const seed = buildRecallSeedSql([extracted!], seedMs);
        sqlite.exec(seed.sql);
        return seed;
    }

    const titles = () => sqlite.prepare('SELECT title, updated_at FROM recalls').all();
    const models = () => sqlite.prepare(
        'SELECT model_normalized FROM recall_models ORDER BY model_normalized',
    ).all() as Array<{ model_normalized: string }>;
    const modelNames = () => models().map((r) => r.model_normalized);

    it('fresh seed inserts notice, indexes and sync state', () => {
        const seed = applySeed('OLD123', 'Acme Recalls Refrigerators OLD', 1000);
        expect(seed.notices).toBe(1);
        expect(titles()).toEqual([{ title: 'Acme Recalls Refrigerators OLD', updated_at: 1000 }]);
        expect(modelNames()).toEqual(['OLD123']);
        const state = sqlite.prepare(
            'SELECT last_success_at, last_publish_cursor, record_count FROM recall_sync_state',
        ).all();
        expect(state).toEqual([{
            last_success_at: 1000, last_publish_cursor: 1000, record_count: 1,
        }]);
    });

    it('refresh seed replaces an older notice and its indexes together', () => {
        applySeed('OLD123', 'Acme Recalls Refrigerators OLD', 1000);
        // A deployment that has been syncing keeps its own cursor.
        sqlite.exec('UPDATE recall_sync_state SET last_publish_cursor = 5555,'
            + ' last_success_at = 5555');
        applySeed('NEW456', 'Acme Recalls Refrigerators NEW', 2000);
        expect(titles()).toEqual([{ title: 'Acme Recalls Refrigerators NEW', updated_at: 2000 }]);
        // No leftover lookup key from the older version.
        expect(modelNames()).toEqual(['NEW456']);
        const state = sqlite.prepare(
            'SELECT last_success_at, last_publish_cursor FROM recall_sync_state',
        ).all();
        expect(state).toEqual([{ last_success_at: 5555, last_publish_cursor: 5555 }]);
    });

    it('replaying an older seed over a newer notice changes nothing', () => {
        applySeed('NEW456', 'Acme Recalls Refrigerators NEW', 2000);
        applySeed('OLD123', 'Acme Recalls Refrigerators OLD', 1000);
        expect(titles()).toEqual([{ title: 'Acme Recalls Refrigerators NEW', updated_at: 2000 }]);
        // The obsolete model key is not restored.
        expect(modelNames()).toEqual(['NEW456']);
    });

    it('replaying the same seed is idempotent', () => {
        applySeed('NEW456', 'Acme Recalls Refrigerators NEW', 2000);
        applySeed('NEW456', 'Acme Recalls Refrigerators NEW', 2000);
        expect(titles()).toHaveLength(1);
        expect(modelNames()).toEqual(['NEW456']);
    });
});
