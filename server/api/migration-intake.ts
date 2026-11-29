import { and, desc, eq } from 'drizzle-orm';
import { createApiRouter } from '../lib/openapi-router';
import type { ApiOf } from '../lib/api-schema';
import { inviteAcceptUrl } from '../lib/url';
import { getDrizzle } from '../lib/route-helpers';
import { auditFromContext } from '../lib/audit';
import { Errors } from '../lib/errors';
import { capabilitiesFor } from '../lib/middleware/require-capability';
import { migrationBatches, migrationRows } from '../lib/db/schema';
import { limitsFor } from '../lib/migration-intake/limits';
import { MigrationReportService } from '../services/migration-intake/report.service';
import { MigrationApplyService } from '../services/migration-intake/apply.service';
import { MigrationRevertService } from '../services/migration-intake/revert.service';
import { MigrationRepairService } from '../services/migration-intake/repair.service';
import { MigrationSourceFileService } from '../services/migration-intake/source-file.service';
import { ABANDONABLE, loadGatedBatch } from './migration-intake/gates';
import { registerCreateBatchRoute } from './migration-intake/create-batch';
import {
    abandonRoute,
    applyRoute,
    createBatchRoute,
    getBatchRoute,
    listBatchesRoute,
    remapRoute,
    repairRowRoute,
    revertRoute,
} from './migration-intake/route-definitions';

/** The handlers. Their shapes — and why they share one prefix — live next door. */
const app = createApiRouter();
registerCreateBatchRoute(app);
app.openapi(listBatchesRoute, async (c) => {
    const tenantId = c.get('tenantId');
    const { limit } = c.req.valid('query');
    const db = getDrizzle(c);
    const rows = await db.select({
        id: migrationBatches.id,
        intent: migrationBatches.intent,
        vendor: migrationBatches.vendor,
        status: migrationBatches.status,
        createdAt: migrationBatches.createdAt,
        expiresAt: migrationBatches.expiresAt,
    })
        .from(migrationBatches)
        .where(eq(migrationBatches.tenantId, tenantId))
        .orderBy(desc(migrationBatches.createdAt))
        .limit(limit ?? 50)
        .all();
    return c.json({
        success: true as const,
        data: {
            items: rows.map((r) => ({
                id: r.id,
                intent: r.intent,
                vendor: r.vendor,
                status: r.status,
                createdAt: r.createdAt.toISOString(),
                expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
            })),
        },
    }, 200);
});
app.openapi(getBatchRoute, async (c) => {
    const { batchId } = c.req.valid('param');
    const { page, pageSize } = c.req.valid('query');
    const report = new MigrationReportService(c.env.DB, c.env.PHOTOS);
    const data = await report.build({
        // The verified tenant, never one named in the request: this id is
        // the whole of the scoping on a report that reads staged entries.
        tenantId: c.get('tenantId'),
        batchId,
        page,
        pageSize,
        seatQuotaEnforced: c.var.profile.hasSeatQuota,
    });
    return c.json({ success: true as const, data }, 200);
});
app.openapi(remapRoute, async (c) => {
    const { batchId } = c.req.valid('param');
    const { mapping } = c.req.valid('json');
    const { tenantId } = await loadGatedBatch(c, batchId);
    const repair = new MigrationRepairService(c.env.DB, c.env.PHOTOS);
    const data = await repair.remap({ tenantId, batchId, mapping, limits: limitsFor(c.var.profile) });
    // The mapping itself stays out of the metadata: it is column headings
    // from somebody else's export, and what a trail needs from this event is
    // that the run was re-read under a different one.
    auditFromContext(c, 'migration.remapped', 'migration_batch', { entityId: batchId });
    return c.json({ success: true as const, data }, 200);
});
app.openapi(repairRowRoute, async (c) => {
    const { batchId, rowId } = c.req.valid('param');
    const { payload } = c.req.valid('json');
    const { tenantId } = await loadGatedBatch(c, batchId);
    const repair = new MigrationRepairService(c.env.DB, c.env.PHOTOS);
    const data = await repair.repairRow({ tenantId, batchId, rowId, payload });
    // The corrected VALUES stay out of the metadata: they are a third
    // party's contact details, and the fact that this entry was edited is
    // the part an audit trail is for. This and the re-map above are the only
    // two actions on the pipeline that rewrite third-party personal data by
    // hand, so a trail recording apply, undo and abandon but not these would
    // be missing precisely the step a person typed.
    auditFromContext(c, 'migration.row_repaired', 'migration_row', { entityId: rowId });
    return c.json({ success: true as const, data }, 200);
});
app.openapi(applyRoute, async (c) => {
    const { batchId } = c.req.valid('param');
    const body = c.req.valid('json');
    const { batch, tenantId } = await loadGatedBatch(c, batchId);

    const apply = new MigrationApplyService(c.env.DB);
    const result = await apply.apply({
        tenantId,
        batchId,
        conflictPolicy: body.conflictPolicy,
        rowResolutions: body.rowResolutions,
        seatQuotaEnforced: c.var.profile.hasSeatQuota,
        billingPortalUrl: c.var.profile.billingPortalUrl,
        actor: { role: c.get('userRole'), capabilities: await capabilitiesFor(c), userId: c.get('user')?.sub },
    });

    // Delivery happens here: the only place holding both the provider and
    // the run's record of who was invited, through the SAME provider call
    // the team page uses. A failure is NOT rolled back: the invitation
    // exists and its seat is taken, and pressing apply again would skip
    // the row and send nothing. So both numbers are reported; resend from the team page.
    let invitesSent = 0;
    let invitesFailed = 0;
    for (const invite of result.invites) {
        try {
            await c.var.services.email.sendInvitation(
                invite.email, inviteAcceptUrl(c, invite.token),
            );
            invitesSent++;
        } catch {
            invitesFailed++;
        }
    }

    // Both invitation numbers are recorded, not just the successes: a run
    // that sent nine of ten is the one somebody comes back to ask about,
    // and a trail that logged only the nine could not tell it from a run of
    // nine.
    auditFromContext(c, 'migration.applied', 'migration_batch', {
        entityId: batchId,
        metadata: {
            intent: batch.intent,
            applied: result.applied,
            skipped: result.skipped,
            failed: result.failed,
            invitesSent,
            invitesFailed,
        },
    });

    return c.json({
        success: true as const,
        data: {
            status: result.status,
            applied: result.applied,
            skipped: result.skipped,
            failed: result.failed,
            invitesSent,
            invitesFailed,
        },
    }, 200);
});
app.openapi(revertRoute, async (c) => {
    const { batchId } = c.req.valid('param');
    const { tenantId } = await loadGatedBatch(c, batchId);
    const revert = new MigrationRevertService(c.env.DB);
    const data = await revert.revert({ tenantId, batchId });
    // A COUNT of refusals, not the refusals: each one carries the reason an
    // entry could not be taken back, and those reasons name the entry.
    auditFromContext(c, 'migration.reverted', 'migration_batch', {
        entityId: batchId,
        metadata: { reverted: data.reverted, refused: data.refused.length },
    });
    return c.json({ success: true as const, data }, 200);
});
/*
* There is deliberately NO route here for recording the staff-access
* agreement after the fact.
*
* A run only reaches `needs_assistance` through the upload above, which
* refuses — and stores nothing — unless that agreement came with the
* request; `createAssistanceBatch` then writes the name, the instant and
* the wording version in the same insert as the row. So there is no such
* thing as a waiting run missing the authorisation, and a route to add one
* later would have no reachable input. `routes-create.spec.ts` pins that
* property on the runs the real upload path produces.
*/
app.openapi(abandonRoute, async (c) => {
    const { batchId } = c.req.valid('param');
    const { db, batch, tenantId } = await loadGatedBatch(c, batchId);
    if (!ABANDONABLE.includes(batch.status)) {
        throw Errors.Conflict(
            'This import has been applied. Its entries are the only record of where the imported '
            + 'rows came from, so undo it instead.',
        );
    }
    // The file goes FIRST. A row deleted with its object left behind is a
    // third party's personal data retained under an authorisation for a run
    // that no longer exists, and nothing left would know the key to sweep.
    if (batch.sourceKey) {
        await new MigrationSourceFileService(c.env.PHOTOS).remove([batch.sourceKey]);
    }
    await db.delete(migrationRows).where(and(
        eq(migrationRows.batchId, batchId),
        eq(migrationRows.tenantId, tenantId),
    ));
    await db.delete(migrationBatches).where(and(
        eq(migrationBatches.id, batchId),
        eq(migrationBatches.tenantId, tenantId),
    ));
    // Written AFTER the row is gone, and it is the only thing left that says
    // the run existed: this route deletes the record rather than clearing
    // it, unlike the retention sweep, because the operator asked for it to
    // go rather than simply stopping.
    auditFromContext(c, 'migration.abandoned', 'migration_batch', { entityId: batchId });
    return c.json({ success: true as const, data: { deleted: true as const } }, 200);
});

/** Registration order. Drives `MigrationIntakeApi`; a test pins it to what `app` really registered. */
export const migrationIntakeRouteConfigs = [
    createBatchRoute,
    listBatchesRoute,
    getBatchRoute,
    remapRoute,
    repairRowRoute,
    applyRoute,
    revertRoute,
    abandonRoute,
] as const;

export type MigrationIntakeApi = ApiOf<typeof migrationIntakeRouteConfigs>;
export default app;
