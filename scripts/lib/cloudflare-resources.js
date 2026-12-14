import { run, extractJson } from './cloudflare-exec.js';
import { parseQueueList } from './cloudflare-queues.js';

// =============================================================================
// OpenInspection — Cloudflare Setup: resource state (D1/KV/R2) discovery
// =============================================================================

export function getCloudflareState({ isLocal }) {
    if (isLocal) return { d1: [], kv: [], r2: [], queues: [] };
    const state = { d1: [], kv: [], r2: [], queues: [] };
    try {
        const d1Output = run('npx wrangler d1 list --json', { silent: true, ignoreError: true, stdoutOnly: true });
        const d1 = extractJson(d1Output);
        state.d1 = Array.isArray(d1) ? d1 : [];
    } catch {}
    try {
        const kvOutput = run('npx wrangler kv namespace list', { silent: true, ignoreError: true, stdoutOnly: true });
        const kv = extractJson(kvOutput);
        state.kv = Array.isArray(kv) ? kv : [];
    } catch {}
    try {
        const r2Output = run('npx wrangler r2 bucket list', { silent: true, ignoreError: true, stdoutOnly: true });
        const lines = r2Output.split('\n');
        state.r2 = lines.filter(l => l.startsWith('name:')).map(l => l.replace('name:', '').trim());
    } catch {}
    try {
        const queueOutput = run('npx wrangler queues list', { silent: true, ignoreError: true, stdoutOnly: true });
        state.queues = parseQueueList(queueOutput);
    } catch {}
    return state;
}
