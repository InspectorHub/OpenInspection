/**
 * The equipment recall library sync.
 *
 * Daily on the 03:00 slot, both deployment modes: a standalone operator's
 * inspectors check the same public CPSC notices as a hosted workspace, and
 * the library is per-deployment reference data either way.
 *
 * The job body is one bounded chunk (server/lib/recall/sync.ts): payload
 * cap before parse, measured CPU budget before starting each record, hard
 * record cap for subrequest headroom. Continuation is the registry's own
 * mechanism — `run` returns a non-null cursor while chunked work remains
 * and the queue consumer re-enqueues it as a fresh invocation with a fresh
 * budget. The authoritative continuation state lives in
 * `recall_sync_state`, not in the cursor string, so a lost queue message or
 * an expired KV cursor loses nothing: the next tick's probe sees the owed
 * work in the state row and resumes it.
 *
 * The probe is one state-row read. On a seeded deployment inside its daily
 * window it answers 0 and the job never reaches an invocation.
 */
import { DAILY_03, db, type CronJob } from '../types';
import { recallSyncDue, runRecallSyncChunk, MAX_RECORDS_PER_CHUNK } from '../../lib/recall/sync';

export const RECALL_SYNC_JOB_KEY = 'recall-sync';

export const recallSyncJob: CronJob = {
    key: 'recall-sync',
    label: 'Sync the equipment recall library from CPSC',
    trigger: DAILY_03,
    modes: ['standalone', 'saas'],
    maxBatch: MAX_RECORDS_PER_CHUNK,
    probe: async (env) => (await recallSyncDue(db(env), Date.now())) ? 1 : 0,
    run: async (env) => {
        const result = await runRecallSyncChunk({ db: db(env) });
        return {
            processed: result.processed,
            nextCursor: result.more ? 'continue' : null,
        };
    },
};
