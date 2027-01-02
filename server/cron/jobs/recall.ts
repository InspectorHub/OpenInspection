/**
 * The equipment recall library sync.
 *
 * Probed on the 5-minute tick, both deployment modes: the due probe
 * gates the daily cadence, and unfinished chunked work resumes on the
 * next tick instead of waiting a day. A standalone operator's
 * inspectors check the same public CPSC notices as a hosted workspace, and
 * the library is per-deployment reference data either way.
 *
 * The job body is one bounded chunk (server/lib/recall/sync.ts): payload
 * cap before parse, deterministic caps on records and record text per
 * chunk. Continuation is the registry's own mechanism — `run` returns a
 * non-null cursor while chunked work remains and the queue consumer
 * re-enqueues it as a fresh invocation. The authoritative continuation state lives in
 * `recall_sync_state`, not in the cursor string, so a lost queue message or
 * an expired KV cursor loses nothing: the next tick's probe sees the owed
 * work in the state row and resumes it.
 *
 * The probe is one state-row read. On a seeded deployment inside its daily
 * window it answers 0 and the job never reaches an invocation.
 */
import { TICK, db, type CronJob } from '../types';
import { recallSyncDue, runRecallSyncChunk, MAX_RECORDS_PER_CHUNK } from '../../lib/recall/sync';
import {
    healthCanadaSyncDue, runHealthCanadaSyncChunk, HC_DETAILS_PER_CHUNK,
} from '../../lib/recall/health-canada-sync';
import {
    recallMonitorDue, runRecallMonitorChunk, MONITOR_INSPECTIONS_PER_CHUNK,
} from '../../services/recall-monitor.service';

export const RECALL_SYNC_JOB_KEY = 'recall-sync';

export const recallSyncJob: CronJob = {
    key: 'recall-sync',
    label: 'Sync the equipment recall library from CPSC',
    trigger: TICK,
    modes: ['standalone', 'saas'],
    maxBatch: MAX_RECORDS_PER_CHUNK,
    probe: async (env) => (await recallSyncDue(db(env), Date.now())) ? 1 : 0,
    run: async (env) => {
        const result = await runRecallSyncChunk({ db: db(env) });
        // A failed chunk must reach the queue consumer as a failure so
        // it retries; returning a null cursor would ack the work away.
        if (result.error) throw new Error(result.error);
        return {
            processed: result.processed,
            nextCursor: result.more ? 'continue' : null,
        };
    },
};

export const HEALTH_CANADA_SYNC_JOB_KEY = 'recall-sync-health-canada';

/**
 * The Health Canada source, same tick probe and chunk discipline as CPSC:
 * byte-range slices of the open-data index, then a few detail pages per
 * invocation (server/lib/recall/health-canada-sync.ts). Its state row is
 * separate, so a Health Canada outage never blocks the CPSC pass.
 */
export const healthCanadaSyncJob: CronJob = {
    key: 'recall-sync-health-canada',
    label: 'Sync the equipment recall library from Health Canada',
    trigger: TICK,
    modes: ['standalone', 'saas'],
    maxBatch: HC_DETAILS_PER_CHUNK,
    probe: async (env) => (await healthCanadaSyncDue(db(env), Date.now())) ? 1 : 0,
    run: async (env) => {
        const result = await runHealthCanadaSyncChunk({ db: db(env) });
        if (result.error) throw new Error(result.error);
        return {
            processed: result.processed,
            nextCursor: result.more ? 'continue' : null,
        };
    },
};

/**
 * Continuous monitoring of delivered equipment. The probe runs on the
 * 5-minute tick but only reads state: a sweep is due when a library sync
 * landed after the last sweep started (or a sweep/digest is owed), so
 * monitoring follows sync completion whenever it happens instead of
 * assuming a fixed hour is after both syncs. One bounded chunk per
 * invocation; definite recalls notify immediately, possibles digest
 * weekly (server/services/recall-monitor.service.ts).
 */
export const recallMonitorJob: CronJob = {
    key: 'recall-monitor',
    label: 'Monitor delivered equipment against new recall notices',
    trigger: TICK,
    modes: ['standalone', 'saas'],
    maxBatch: MONITOR_INSPECTIONS_PER_CHUNK,
    probe: async (env) => (await recallMonitorDue(db(env), Date.now())) ? 1 : 0,
    run: async (env) => {
        const result = await runRecallMonitorChunk(db(env));
        return {
            processed: result.inspectionsScanned,
            nextCursor: result.more ? 'continue' : null,
        };
    },
};
