/**
 * Commercial PCA Phase W Task 5 — the `.docx` export queue consumer. Batch
 * handler for the `WORD_EXPORT_QUEUE` producer (bound as
 * `openinspection-word-export`; see server/index.ts `queue` dispatch).
 *
 * Pipeline per message: parse envelope -> markBuilding -> getReportData
 * (identity photo-url mode) -> ADAPT the real report payload into the
 * `report-docx.ts` builder's input shape -> fetch + downscale appendix
 * photos SEQUENTIALLY (one at a time — never Promise.all over 50-100 photos,
 * see the plan's memory constraint) -> buildReportDocx -> R2 -> markReady.
 * On any throw: markFailed (status visible to the polling UI even if the
 * queue message is eventually dropped) + msg.retry with the SAME backoff
 * curve as server/portal/cmd-consumer.ts's handleCmdBatch; exhaustion is
 * governed by the consumer's `max_retries` (wrangler.jsonc) — no dedicated
 * word-export DLQ queue exists (see the plan report's deviations note).
 *
 * The consumer is NOT inside the JWT middleware — `tenantId`/`inspectionId`
 * come exclusively from the job envelope (server-written at enqueue time from
 * the JWT claim, never client input). Every D1/R2 read below stays scoped to
 * that tenantId.
 */
import { logger } from '../lib/logger';
import { r2Keys } from '../lib/r2-keys';
import { InspectionService } from './inspection.service';
import { ReportExportService } from './report-export.service';
import { BrandingService } from './branding.service';
import type { DocxAppendixPhoto } from '../lib/report-docx';
import { buildReportDocx } from '../lib/report-docx';
import { parseWordExportJob } from '../lib/sync-events/word-export-job';
import { sniffImageDimensions } from '../lib/media/image-dimensions';
import type { ImagesBinding } from '../lib/media/strip-exif';
import { signingKeySecrets } from '../lib/signing-key-secrets';
import { adaptReportDocxInput } from './report-export-adapt';

/** Minimal binding surface the consumer needs, decoupled from the full
 *  Hono `AppEnv` (the queue handler runs outside request context). */
export interface WordExportConsumerEnv {
    DB: D1Database;
    PHOTOS: R2Bucket;
    TENANT_CACHE?: KVNamespace;
    KEY_ENCRYPTION_SECRET?: string | undefined;
    JWT_SECRET?: string; JWT_SECRET_PREVIOUS?: string | undefined;
    IMAGES?: ImagesBinding;
}

// Downscale target for embedded appendix photos — 2x the builder's
// PRINT_THUMB_WIDTH_PX (480) display bound, enough headroom for print
// fidelity without embedding full-resolution originals in the .docx.
const APPENDIX_PHOTO_DOWNSCALE_WIDTH_PX = 960;

// Hard ceiling on the total bytes embedded into one .docx Appendix B. `docx`'s
// `Packer.toBuffer` (report-docx.ts) is not streaming — it materializes the whole
// document, including every embedded image, as one in-memory buffer, so peak
// memory is ~2x the embedded bytes. When the IMAGES binding is present each photo
// is a ~200 KB downscaled JPEG and 50-100 photos fit comfortably. When it is
// absent (env.IMAGES unset — e.g. an account without Images Transformations
// enabled) photos embed at full resolution (2-4 MB each), and without a cap a
// large report would blow past the ~128 MB isolate limit and OOM. Photos are
// embedded in order until this budget is reached; the rest are omitted (logged)
// so the export always completes. 32 MiB keeps the ~2x peak (~64 MiB + overhead)
// well under the limit.
export const APPENDIX_PHOTO_TOTAL_BYTE_BUDGET = 32 * 1024 * 1024;


/** Mirror of cmd-consumer.ts's backoff curve — capped exponential. */
function backoffSeconds(attempts: number): number {
    return Math.min(30 * 2 ** attempts, 3600);
}

/**
 * Fetch one appendix photo's bytes from R2 and (when `images` is bound)
 * downscale it. Returns `null` when the object is missing in R2 — the caller
 * skips that photo rather than failing the whole export. `originalBytes` is
 * loop-local in the caller and goes out of scope once this resolves, so peak
 * memory across the appendix loop stays O(one original + N downscaled), not
 * O(N originals).
 */
async function loadAppendixPhotoBytes(
    photos: R2Bucket,
    images: ImagesBinding | undefined,
    key: string,
): Promise<{ bytes: Uint8Array; widthPx: number; heightPx: number; type: 'jpg' | 'png' } | null> {
    const obj = await photos.get(key);
    if (!obj) return null;
    const originalBytes = new Uint8Array(await obj.arrayBuffer());
    const sniffed = sniffImageDimensions(originalBytes);
    // Fallback dims when the header sniff fails (unrecognized format) — a 4:3
    // guess is close enough that a mis-sized embed never blocks the export.
    const origWidth = sniffed?.width ?? APPENDIX_PHOTO_DOWNSCALE_WIDTH_PX;
    const origHeight = sniffed?.height ?? Math.round(APPENDIX_PHOTO_DOWNSCALE_WIDTH_PX * 0.75);
    const type = sniffed?.type ?? 'jpg';

    if (!images) {
        return { bytes: originalBytes, widthPx: origWidth, heightPx: origHeight, type };
    }
    try {
        const out = await images.input(originalBytes)
            .transform({ width: APPENDIX_PHOTO_DOWNSCALE_WIDTH_PX })
            .output({ format: 'image/jpeg' });
        const downscaled = new Uint8Array(await out.response().arrayBuffer());
        // CF Images 'scale-down' fit never upscales — the true output width is
        // min(original, target); height follows the ORIGINAL aspect ratio.
        const embedWidth = Math.min(origWidth, APPENDIX_PHOTO_DOWNSCALE_WIDTH_PX);
        const embedHeight = origWidth > 0 ? Math.round(origHeight * (embedWidth / origWidth)) : origHeight;
        return { bytes: downscaled, widthPx: embedWidth, heightPx: embedHeight, type: 'jpg' };
    } catch (err) {
        logger.warn('[word-export] photo downscale failed — embedding original', { key, error: String(err) });
        return { bytes: originalBytes, widthPx: origWidth, heightPx: origHeight, type };
    }
}

/** Minimal shape of one `photoAppendix` entry (server/lib/report-photos.ts AppendixPhoto). */
interface AppendixPhotoRef { photoNo: number; key: string; caption: string | null }

/** Sequentially fetch + downscale every appendix photo. Never parallelizes
 *  the fetch loop — see the module doc comment. Embeds photos in order until
 *  APPENDIX_PHOTO_TOTAL_BYTE_BUDGET is reached, then omits the rest (logged) so
 *  a large report can never OOM the isolate — critical when env.IMAGES is unset
 *  and photos embed at full resolution. Exported for the memory-budget unit test. */
export async function buildAppendixPhotoInputs(
    photos: R2Bucket,
    images: ImagesBinding | undefined,
    appendix: AppendixPhotoRef[],
): Promise<DocxAppendixPhoto[]> {
    const out: DocxAppendixPhoto[] = [];
    let embeddedBytes = 0;
    let skipped = 0;
    for (const p of appendix) {
        const loaded = await loadAppendixPhotoBytes(photos, images, p.key);
        if (!loaded) {
            logger.warn('[word-export] appendix photo missing in R2 — skipped', { key: p.key, photoNo: p.photoNo });
            continue;
        }
        // Always keep at least one photo (out.length === 0) so a single oversized
        // original never yields an empty appendix; after that, stop once the
        // running total would exceed the embed budget.
        if (out.length > 0 && embeddedBytes + loaded.bytes.byteLength > APPENDIX_PHOTO_TOTAL_BYTE_BUDGET) {
            skipped++;
            continue;
        }
        embeddedBytes += loaded.bytes.byteLength;
        out.push({
            photoNo: String(p.photoNo),
            ...(p.caption ? { caption: p.caption } : {}),
            bytes: loaded.bytes,
            widthPx: loaded.widthPx,
            heightPx: loaded.heightPx,
            type: loaded.type,
        });
    }
    if (skipped > 0) {
        logger.warn('[word-export] appendix photo byte budget reached — remaining photos omitted from .docx', {
            embeddedCount: out.length,
            skippedCount: skipped,
            embeddedBytes,
            budgetBytes: APPENDIX_PHOTO_TOTAL_BYTE_BUDGET,
        });
    }
    return out;
}


/**
 * Batch handler for the `openinspection-word-export` queue. Never throws —
 * every failure path is caught per-message so one bad job cannot wedge the
 * batch (mirrors `handleCmdBatch`'s strictly-per-message ack/retry).
 */
export async function handleWordExportBatch(env: WordExportConsumerEnv, batch: MessageBatch<unknown>): Promise<void> {
    const exportService = new ReportExportService(env.DB, env.PHOTOS);
    for (const msg of batch.messages) {
        const job = parseWordExportJob(msg.body);
        if (!job) {
            // A malformed envelope can never succeed on retry — ack (drop) and
            // log loudly rather than retrying forever.
            logger.error('[word-export] malformed job envelope — dropping', { id: msg.id });
            msg.ack();
            continue;
        }
        try {
            await exportService.markBuilding(job.exportId, job.tenantId);

            const inspectionService = new InspectionService(
                env.DB, env.PHOTOS, undefined, env.TENANT_CACHE, env.IMAGES, undefined,
                signingKeySecrets(env),
            );
            // Identity makePhotoUrl: photoAppendix entries carry the raw R2 key, so this consumer can PHOTOS.get it.
            const reportData = await inspectionService.getReportData(job.inspectionId, job.tenantId, (key) => key);

            if (!reportData.reportTier || !reportData.pcaReport) {
                throw new Error(`Word export is commercial-only — inspection ${job.inspectionId} has no report tier`);
            }
            // Bind narrowed locals immediately — property-access narrowing on
            // `reportData.reportTier`/`.pcaReport` is not guaranteed to survive
            // the `await`s below, but a fresh `const` binding's type is fixed at
            // assignment.
            const reportTier = reportData.reportTier;
            const pcaReport = reportData.pcaReport;

            const brand = await new BrandingService(env.DB).getBrand(job.tenantId);
            const appendixPhotos = reportTier === 'light_commercial'
                ? []
                : await buildAppendixPhotoInputs(env.PHOTOS, env.IMAGES, reportData.photoAppendix);

            const input = adaptReportDocxInput(
                { ...reportData, reportTier, pcaReport },
                brand.companyName,
                appendixPhotos,
            );
            const bytes = await buildReportDocx(input);

            const key = r2Keys.reportWordExport(job.tenantId, job.inspectionId, job.exportId);
            await env.PHOTOS.put(key, bytes, {
                httpMetadata: { contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
            });
            await exportService.markReady(job.exportId, job.tenantId, key, bytes.byteLength);
            logger.info('[word-export] build complete', { exportId: job.exportId, inspectionId: job.inspectionId, sizeBytes: bytes.byteLength });
            msg.ack();
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            logger.error('[word-export] build failed — retrying', { exportId: job.exportId, inspectionId: job.inspectionId, attempts: msg.attempts },
                err instanceof Error ? err : undefined);
            await exportService.markFailed(job.exportId, job.tenantId, message).catch(() => {});
            msg.retry({ delaySeconds: backoffSeconds(msg.attempts) });
        }
    }
}
