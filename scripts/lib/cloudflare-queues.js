// Queues that the committed wrangler.jsonc binds for a standalone deployment.
// They are account-shared, so setup reuses them when they already exist.
// tests/unit/tooling/cloudflare-queues.spec.ts pins this list against the config.
export const QUEUE_NAMES = ['openinspection-cron', 'openinspection-word-export'];

/** Queue names from `wrangler queues list`, accepted as objects, strings, or table rows. */
export function missingQueues(stateQueues = [], desired = QUEUE_NAMES) {
    const existing = new Set(
        (Array.isArray(stateQueues) ? stateQueues : [])
            .map((q) => (typeof q === 'string' ? q : q?.name ?? q?.queue_name))
            .filter(Boolean),
    );
    return desired.filter((name) => !existing.has(name));
}

/**
 * Wrangler 4.x `queues list` prints a table (no --json flag). Parse the first
 * column of each row; also accept JSON for forward compatibility with newer
 * wrangler versions. Header words and box-drawing separators are ignored.
 */
export function parseQueueList(output) {
    const text = String(output ?? '').trim();
    if (!text) return [];
    if (text.startsWith('[') || text.startsWith('{')) {
        try {
            const parsed = JSON.parse(text);
            const rows = Array.isArray(parsed) ? parsed : [parsed];
            return rows.map((q) => ({ name: typeof q === 'string' ? q : q?.name ?? q?.queue_name })).filter((q) => q.name);
        } catch { /* fall through to the table parser */ }
    }
    // Column order varies (`id` may come before `name`), so inspect every cell
    // rather than committing to a column index. Header words and UUIDs are not
    // queue names; the tokens we care about are the configured queue names.
    const ignore = new Set(['queue_name', 'name', 'consumers', 'producers', 'id', 'queue']);
    const names = new Set();
    for (const line of text.split('\n')) {
        for (const cell of line.split('│').map((c) => c.trim()).filter(Boolean)) {
            if (!/^[a-z0-9][a-z0-9_-]*$/i.test(cell) || ignore.has(cell.toLowerCase())) continue;
            if (/^[0-9a-f]{16,}$/i.test(cell)) continue; // queue id
            if (/^\d+$/.test(cell)) continue; // consumer/producer counts
            names.add(cell);
        }
    }
    return [...names].map((name) => ({ name }));
}
