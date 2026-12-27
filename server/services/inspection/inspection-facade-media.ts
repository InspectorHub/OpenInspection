/**
 * InspectionService media/content delegation: photo, annotation and
 * report-content methods, split from ../inspection.service.ts to keep
 * that file under the file-size cap.
 */
import type { CoverCrop, PhotoCrop } from '../../lib/validations/inspection.schema';
import type { ReportMediaContext } from '../../lib/report-video';
import type { PdfSettings } from '../../lib/pdf-settings';
import type { TranslationIdentity } from './report-grain';
import { InspectionServiceBase } from './inspection-facade-base';

/** Photo / annotation / report-content slice of the InspectionService facade. */
export class InspectionServiceMedia extends InspectionServiceBase {
    async uploadPhoto(id: string, tenantId: string, itemId: string, file: File) {
        return this.photo.uploadPhoto(id, tenantId, itemId, file);
    }

    async copyPhotosWithinInspection(
        id: string,
        tenantId: string,
        entries: Array<{ key: string; croppedKey?: string; annotatedKey?: string; mediaId?: string }>,
    ) {
        return this.photo.copyPhotosWithinInspection(id, tenantId, entries);
    }

    async getMediaCenter(
        inspectionId: string,
        tenantId: string,
    ): Promise<{
        attached: Array<{
            key: string;
            originalKey: string;
            url: string;
            itemId: string;
            itemLabel: string;
            sectionId: string;
            sectionTitle: string;
            photoIndex: number;
            annotated: boolean;
            defectId?: string; unitId?: string;
        }>;
        pool: Array<{
            id: string;
            key: string;
            url: string;
            uploadedAt: number;
            takenAt: number | null;
        }>;
    }> {
        return this.photoPool.getMediaCenter(inspectionId, tenantId);
    }

    async uploadPoolPhoto(
        inspectionId: string,
        tenantId: string,
        file: File,
        opts?: { takenAt?: number | null | undefined },
    ): Promise<{
        id: string;
        key: string;
        url: string;
        uploadedAt: number;
        takenAt: number | null;
    }> {
        return this.photoPool.uploadPoolPhoto(inspectionId, tenantId, file, opts);
    }

    async attachPoolPhoto(
        inspectionId: string,
        tenantId: string,
        poolId: string,
        itemId: string,
        sectionId?: string,
        reportId?: string,
    ): Promise<{ key: string; itemId: string; photoIndex: number }> {
        return this.photo.attachPoolPhoto(inspectionId, tenantId, poolId, itemId, sectionId, reportId);
    }

    async reorderItemPhotos(
        inspectionId: string,
        tenantId: string,
        itemId: string,
        order: string[],
        sectionId?: string,
        reportId?: string,
    ): Promise<void> {
        return this.photo.reorderItemPhotos(inspectionId, tenantId, itemId, order, sectionId, reportId);
    }

    async detachItemPhoto(
        inspectionId: string,
        tenantId: string,
        itemId: string,
        photoIndex: number,
        sectionId?: string,
        reportId?: string,
    ): Promise<void> {
        return this.photo.detachItemPhoto(inspectionId, tenantId, itemId, photoIndex, sectionId, reportId);
    }

    async revertPhotoEdits(
        inspectionId: string,
        tenantId: string,
        itemId: string,
        photoIndex: number,
        sectionId?: string,
        reportId?: string,
    ): Promise<void> {
        return this.photo.revertPhotoEdits(inspectionId, tenantId, itemId, photoIndex, sectionId, reportId);
    }

    async moveItemPhoto(
        inspectionId: string,
        tenantId: string,
        fromItemId: string,
        photoIndex: number,
        toItemId: string,
        fromSectionId?: string,
        toSectionId?: string,
        reportId?: string,
    ): Promise<{ toItemId: string; photoIndex: number }> {
        return this.photo.moveItemPhoto(inspectionId, tenantId, fromItemId, photoIndex, toItemId, fromSectionId, toSectionId, reportId);
    }

    async updateMediaAnnotations(
        inspectionId: string,
        mediaId: string,
        tenantId: string,
        annotations: string,
        caption: string,
    ): Promise<
        | { id: string; annotations: string | null; caption: string | null; updatedAt: number }
        | null
    > {
        return this.annotations.updateMediaAnnotations(inspectionId, mediaId, tenantId, annotations, caption);
    }

    async deletePoolPhoto(
        inspectionId: string,
        tenantId: string,
        poolId: string,
    ): Promise<void> {
        return this.photoPool.deletePoolPhoto(inspectionId, tenantId, poolId);
    }

    async isInspectionPhotoKey(inspectionId: string, tenantId: string, key: string): Promise<boolean> {
        return this.photo.isInspectionPhotoKey(inspectionId, tenantId, key);
    }

    async saveAnnotation(
        inspectionId: string,
        tenantId: string,
        itemId: string,
        photoIndex: number,
        compositeBytes: ArrayBuffer,
        nodesJson: string,
        sectionId?: string,
        opts?: { skipResultsWrite?: boolean; reportId?: string },
    ): Promise<{ annotatedKey: string }> {
        return this.annotations.saveAnnotation(inspectionId, tenantId, itemId, photoIndex, compositeBytes, nodesJson, sectionId, opts);
    }

    async setCroppedCover(
        inspectionId: string,
        tenantId: string,
        sourceKey: string,
        bakedBytes: ArrayBuffer,
        crop: CoverCrop,
    ): Promise<{ coverImageKey: string }> {
        return this.annotations.setCroppedCover(inspectionId, tenantId, sourceKey, bakedBytes, crop);
    }

    async saveCroppedItemPhoto(
        inspectionId: string,
        tenantId: string,
        itemId: string,
        photoIndex: number,
        bakedBytes: ArrayBuffer,
        crop: PhotoCrop,
        sectionId?: string,
        opts?: { skipResultsWrite?: boolean; reportId?: string },
    ): Promise<{ croppedKey: string }> {
        return this.annotations.saveCroppedItemPhoto(inspectionId, tenantId, itemId, photoIndex, bakedBytes, crop, sectionId, opts);
    }

    /**
     * Builds structured report data for a given inspection.
     *
     * `makePhotoUrl` controls how each photo key becomes a fetchable URL — see
     * `inspection/inspection-report.service.ts`, which owns the implementation.
     */
    async getReportData(
        inspectionId: string,
        tenantId: string,
        makePhotoUrl: (key: string) => string =
            (key) => `/api/inspections/${inspectionId}/photo?key=${encodeURIComponent(key)}`,
        videoCtx?: ReportMediaContext,
        /** Renders the named published version's snapshot instead of live state. */
        versionNumber?: number,
        reportId?: string, // which deliverable; absent = the primary report (report-grain.ts)
    ) {
        return this.report.getReportData(inspectionId, tenantId, makePhotoUrl, videoCtx, versionNumber, reportId);
    }

    /**
     * Compute a stable content hash over the render inputs for an inspection
     * report. Used to skip Browser Rendering when identical-content PDFs are
     * already cached.
     *
     * Photo URLs use the raw R2 key (no volatile render/auth token) so the hash
     * is stable across token refreshes. Template CSS / layout changes are
     * covered by bumping RENDER_VERSION in server/lib/pdf.ts.
     *
     * Note: branding (logo image, primaryColor) is NOT included here because
     * it is not returned by getReportData — branding changes are instead
     * covered by bumping RENDER_VERSION.
     */
    async getReportContentHash(id: string, tenantId: string, reportId?: string, translation: TranslationIdentity | null = null, versionNumber?: number): Promise<string> {
        return this.report.getReportContentHash(id, tenantId, reportId, translation, versionNumber);
    }

    async getReportPdfFooterContext(
        id: string,
        tenantId: string,
    ): Promise<{ settings: PdfSettings; address: string; license: string | null }> {
        return this.report.getReportPdfFooterContext(id, tenantId);
    }
}
