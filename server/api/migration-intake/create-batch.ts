import { createApiRouter } from '../../lib/openapi-router';
import { auditFromContext } from '../../lib/audit';
import { Errors } from '../../lib/errors';
import type { VendorId } from '../../lib/migration-intake/bundle';
import { MIGRATION_BATCH_STATUS } from '../../lib/status/migration-batch-status';
import { assertSourceSizeWithin, limitsFor } from '../../lib/migration-intake/limits';
import { parkUnlessMisdeclared } from '../../lib/migration-intake/adapters/vendor-correction';
import {
    buildBundle,
    defaultMappingFor,
    intakeSourceFromBytes,
    matchAdapter,
} from '../../lib/migration-intake/adapters/registry';
import { assertConversionByPersonAvailable } from '../../lib/migration-intake/unreadable-file';
import { assertStaffAccessDecisionIsOwners } from '../../services/migration-intake/staff-access';
import { announceWaitingRun } from '../../services/migration-intake/waiting-run-notice';
import { MigrationStageService } from '../../services/migration-intake/stage.service';
import { MigrationSourceFileService, extForFileName } from '../../services/migration-intake/source-file.service';
import { expiryFor } from '../../services/migration-intake/assistance.service';
import { assertIntentAllowed } from './gates';
import { createBatchRoute } from './route-definitions';

/**
 * The upload handler, split out of `migration-intake.ts` when that file
 * crossed the 400-line gate. Pure movement: the handler body is byte-identical
 * to the inline `app.openapi(createBatchRoute, …)` it replaces, and it is
 * registered onto the same router in the same order by the parent module.
 */
export function registerCreateBatchRoute(app: ReturnType<typeof createApiRouter>): void {
    app.openapi(createBatchRoute, async (c) => {
        const tenantId = c.get('tenantId');
        // `userId` is not a context variable in this app; the verified JWT
        // payload is, and the subject is its `sub`.
        const userId = c.get('user').sub;
        const profile = c.var.profile;
        const limits = limitsFor(profile);

        const form = c.req.valid('form');
        const intent = form.intent;
        await assertIntentAllowed(c, intent);

        if (form.uploadAuthorized !== 'true') {
            throw Errors.BadRequest('The file can only be kept with your agreement, and this upload did not carry it.');
        }
        const staffAccessAuthorized = form.staffAccessAuthorized === 'true';

        const file = (await c.req.formData()).get('file');
        if (!(file instanceof File)) throw Errors.BadRequest('Attach the file you exported.');
        // By SIZE, not by a trimmed decode. A container format whose bytes
        // happen to decode to whitespace is a file, not an empty upload.
        if (file.size === 0) throw Errors.BadRequest('That file is empty.');

        const bytes = new Uint8Array(await file.arrayBuffer());
        const ext = extForFileName(file.name);
        // The file's own length. Measuring a re-encoding of a decode inflates a
        // binary by every byte the decode replaced.
        assertSourceSizeWithin(limits, ext, bytes.byteLength);

        const source = intakeSourceFromBytes(file.name, bytes);
        const stage = new MigrationStageService(c.env.DB);
        const files = new MigrationSourceFileService(c.env.PHOTOS);
        const now = new Date();

        /**
         * The id the stored object is filed under.
         *
         * Its own id, not the run's. The run does not exist yet — the staging
         * service mints that id as it writes the row — and a batch has to carry
         * the key from its FIRST write, because a row that names no file is a
         * run nothing can resume and the sweep cannot delete by key. Nothing
         * rebuilds this key from a batch id: every reader takes it off
         * `migration_batches.source_key`, which is where the tie between the two
         * actually lives.
         */
        const sourceId = crypto.randomUUID();

        /**
         * Runs a write that the stored object only makes sense alongside, and
         * takes the object back out if it refuses.
         *
         * Leaving it for the sweep instead would retain a third party's file
         * under an authorisation given for a run that does not exist.
         */
        const withStoredFile = async <T>(write: (sourceKey: string) => Promise<T>): Promise<T> => {
            const sourceKey = await files.put(tenantId, sourceId, ext, bytes);
            try {
                return await write(sourceKey);
            } catch (err) {
                await files.remove([sourceKey]);
                throw err;
            }
        };

        /** Nothing here can read it: the run waits for a person, or it is refused unstored. */
        const openWaitingRun = async () => {
            // BOTH doors into a waiting run pass through here, which is why the
            // owner rule is stated here rather than only on the intent that
            // names assistance outright. `assertIntentAllowed` sees the intent
            // the operator chose; whether the file turns out to be readable is
            // decided afterwards, so a manager importing contacts could reach
            // this exact decision — put a third party's file in front of an
            // outside person — through a gate that never asked about it.
            // Order matters. Whether this path EXISTS is asked first, because on
            // a deployment with no support path "only an owner can decide" would
            // be false — no owner can either.
            assertConversionByPersonAvailable(profile, staffAccessAuthorized);
            assertStaffAccessDecisionIsOwners(c.get('userRole'));
            const expiresAt = expiryFor(true, now);
            const created = await withStoredFile((sourceKey) => stage.createAssistanceBatch({
                tenantId,
                createdBy: userId,
                intent,
                targetId: form.targetId ?? null,
                sourceKey,
                expiresAt,
                uploadAuthorizedBy: userId,
                staffAccessAuthorizedBy: userId,
            }));
            // The vendor is deliberately absent: nothing has read this file, so
            // naming one would be a guess written into a trail.
            auditFromContext(c, 'migration.assistance_requested', 'migration_batch', {
                entityId: created.batchId,
                metadata: { intent },
            });
            // Tell the DEPLOYMENT OPERATOR, which nothing here used to do. Same
            // NAME as the audit action above, different artefact: that row is
            // this workspace's own trail, this event is the only thing that
            // crosses. See `announceWaitingRun` for the whole of that reasoning.
            announceWaitingRun(c.var.services?.outbox, {
                tenantId,
                batchId: created.batchId,
                vendor: form.vendor ?? null,
                uploadedAt: now,
                expiresAt,
            });
            return c.json({
                success: true as const,
                data: {
                    batchId: created.batchId,
                    status: MIGRATION_BATCH_STATUS.NEEDS_ASSISTANCE,
                    needsAssistance: true,
                },
            }, 201);
        };

        // Asked before the adapters are, and not by them: this entry point
        // exists for a file nobody could classify, so letting it guess would be
        // the inference every other entry point is built to avoid.
        if (intent === 'assisted.full') return openWaitingRun();

        // The operator's own declaration, never derived. A default here was
        // the deleted "the intent decides the vendor" rule in another coat: it
        // made `templates.create` mean one product, so the wizard's picker
        // could be answered and silently ignored. Refused rather than guessed,
        // because the guess is wrong exactly when it matters — for the person
        // whose file came from the other product.
        if (!form.vendor) {
            throw Errors.BadRequest('Say which product this export came from, so the right reader is used.');
        }
        const declaredVendor: VendorId = form.vendor;

        const match = await matchAdapter(intent, declaredVendor, source);
        if (!match) return parkUnlessMisdeclared(intent, declaredVendor, source, openWaitingRun);

        const built = await buildBundle(match.vendor, source, defaultMappingFor(intent, match.inspection, source));
        if (!built.ok) throw Errors.UnprocessableEntity(built.error.message);

        const staged = await withStoredFile((sourceKey) => stage.stage({
            tenantId,
            createdBy: userId,
            intent,
            targetId: form.targetId,
            bundle: built.bundle,
            limits,
            sourceKey,
            expiresAt: expiryFor(false, now),
            uploadAuthorizedBy: userId,
        }));
        // Counts and provenance only. The file name is left out on purpose: an
        // export is routinely named after the person it is about.
        auditFromContext(c, 'migration.staged', 'migration_batch', {
            entityId: staged.batchId,
            metadata: { intent, vendor: match.vendor, adapterName: match.adapterName, adapterVersion: match.adapterVersion, rows: staged.rows.length },
    });
    return c.json({
        success: true as const,
        data: {
            batchId: staged.batchId,
            status: MIGRATION_BATCH_STATUS.STAGED,
            needsAssistance: false,
        },
    }, 201);
    });
}
