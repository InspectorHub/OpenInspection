/**
 * The push sweep: deliver staff notifications to registered devices.
 *
 * Most notices reach here rather than the immediate send — an office-alert
 * automation writes its header during the triggering request, and this job
 * is what carries it to a closed app, within one tick. The rules (claim,
 * delay, window, dead-token cleanup) live in services/push/deliver.ts.
 *
 * On a deployment with no push credentials there is no delivery work —
 * but stale-device cleanup still runs: registrations must not accumulate
 * forever just because push was never switched on. The probe therefore
 * reports work when either a notice is due (configured deployments only)
 * or a device is past the stale horizon (every deployment).
 */
import { drizzle } from 'drizzle-orm/d1';
import { TICK, type CronJob } from '../types';

/**
 * Notices settled per invocation. Each can cost a device lookup plus one
 * provider call per device; fifty bounds the subrequests while still
 * clearing a busy tick's worth of office alerts in one pass. Anything left
 * is due again next tick.
 */
const PUSH_SWEEP_BATCH = 50;

export const pushDeliveryJob: CronJob = {
    key: 'push-delivery',
    label: 'Deliver push notifications to registered devices',
    trigger: TICK,
    modes: ['standalone', 'saas'],
    maxBatch: PUSH_SWEEP_BATCH,
    probe: async (env) => {
        const { resolvePushConfig, anyPushConfigured } = await import('../../services/push/config');
        const config = resolvePushConfig(env);
        const { hasDuePush, hasStalePushDevices } = await import('../../services/push/deliver');
        const db = drizzle(env.DB);
        const now = new Date();
        if (anyPushConfigured(config) && await hasDuePush(db, config, now)) return 1;
        return (await hasStalePushDevices(db, now)) ? 1 : 0;
    },
    run: async (env) => {
        const { resolvePushConfig } = await import('../../services/push/config');
        const { sweepDuePush } = await import('../../services/push/deliver');
        // Rows still due after this pass (retryable failures, the next
        // batch) are found by the next tick's probe; no cursor is needed.
        const processed = await sweepDuePush(
            drizzle(env.DB), { config: resolvePushConfig(env) }, PUSH_SWEEP_BATCH,
        );
        return { processed, nextCursor: null };
    },
};
