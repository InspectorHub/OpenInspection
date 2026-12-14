import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain .js helper, no types alongside it (same as the other tooling specs).
import { QUEUE_NAMES, missingQueues, parseQueueList } from '../../../scripts/lib/cloudflare-queues.js';

describe('setup queue plan', () => {
    it('creates both queues on an empty account', () => {
        expect(missingQueues([])).toEqual(QUEUE_NAMES);
    });

    it('creates only the missing queue when one already exists', () => {
        expect(missingQueues([{ name: 'openinspection-cron' }])).toEqual(['openinspection-word-export']);
        expect(missingQueues(['openinspection-word-export'])).toEqual(['openinspection-cron']);
    });

    it('creates nothing when both queues already exist', () => {
        expect(missingQueues(QUEUE_NAMES.map((name: string) => ({ name })))).toEqual([]);
    });

    it('ignores malformed state entries instead of creating duplicates', () => {
        expect(missingQueues([null, {}, { name: '' }, ...QUEUE_NAMES])).toEqual([]);
    });

    it('parses the table printed by wrangler queues list (no --json flag)', () => {
        // Real `wrangler queues list` puts the id first and the name second.
        const table = [
            '┌──────────────────────────────────────┬───────────────────────────┬───────────┬───────────┐',
            '│ id                                   │ name                      │ consumers │ producers │',
            '├──────────────────────────────────────┼───────────────────────────┼───────────┼───────────┤',
            '│ 8f3c2b1a4d5e6f708192a3b4c5d6e7f8     │ openinspection-cron       │ 1         │ 1         │',
            '│ a1b2c3d4e5f60718293a4b5c6d7e8f90     │ openinspection-word-export│ 1         │ 1         │',
            '└──────────────────────────────────────┴───────────────────────────┴───────────┴───────────┘',
        ].join('\n');
        expect(parseQueueList(table)).toEqual(QUEUE_NAMES.map((name: string) => ({ name })));
        expect(missingQueues(parseQueueList(table))).toEqual([]);
    });

    it('accepts JSON output and tolerates empty or malformed output', () => {
        expect(parseQueueList('[{"name":"openinspection-cron"}]')).toEqual([{ name: 'openinspection-cron' }]);
        expect(parseQueueList('')).toEqual([]);
        expect(parseQueueList('not a queue')).toEqual([]);
    });

    it('matches the queues committed in wrangler.jsonc in both directions', () => {
        const src = readFileSync(resolve(__dirname, '../../../wrangler.jsonc'), 'utf8');
        const committed = [...src.matchAll(/"queue":\s*"([^"]+)"/g)].map((m) => m[1]);
        expect(new Set(committed)).toEqual(new Set(QUEUE_NAMES));
    });
});
