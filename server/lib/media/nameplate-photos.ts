/**
 * Resolve nameplate photo keys to image bytes for the vision read.
 *
 * The client names photos by their stored key; the server must prove each
 * key sits inside the caller's own tenant + inspection photos folder
 * before reading a byte (the serve-photo rule), because the bytes leave
 * the deployment for the workspace's AI provider. Only the raster types
 * the vision adapter can carry are accepted — a HEIC original answers a
 * sentence the inspector can act on, not a provider error. Size caps keep
 * one read inside provider image limits; they are read caps, not upload
 * policy, so the stored photo is untouched.
 */
import { r2Get } from '../r2/objects';
import { r2Keys } from '../r2-keys';
import type { NameplatePhotoInput } from '../ai/nameplate-read';

const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 16 * 1024 * 1024;

const MIME_BY_EXT: Record<string, 'image/jpeg' | 'image/png' | 'image/webp'> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
};

export type NameplatePhotoResolution =
    | { ok: true; photos: NameplatePhotoInput[] }
    | { ok: false; error: string };

function mimeOf(key: string, stored: string | undefined): 'image/jpeg' | 'image/png' | 'image/webp' | null {
    if (stored === 'image/jpeg' || stored === 'image/jpg') return 'image/jpeg';
    if (stored === 'image/png' || stored === 'image/webp') return stored;
    const ext = key.split('.').pop()?.toLowerCase() ?? '';
    return MIME_BY_EXT[ext] ?? null;
}

function base64Of(bytes: Uint8Array): string {
    let binary = '';
    const CHUNK = 0x8000;
    for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
}

export async function resolveNameplatePhotos(
    bucket: R2Bucket | undefined,
    tenantId: string,
    inspectionId: string,
    keys: readonly string[],
): Promise<NameplatePhotoResolution> {
    if (!bucket) {
        return { ok: false, error: 'Photo storage is unavailable on this deployment.' };
    }
    const prefix = r2Keys.inspectionPhotosPrefix(tenantId, inspectionId);
    const unique = [...new Set(keys)];
    const photos: NameplatePhotoInput[] = [];
    let total = 0;
    for (const key of unique) {
        if (!key.startsWith(prefix) || key.includes('..')) {
            return { ok: false, error: 'That photo does not belong to this inspection.' };
        }
        const obj = await r2Get(bucket, key);
        if (!obj) {
            return { ok: false, error: 'That photo could not be found. It may still be uploading.' };
        }
        const mimeType = mimeOf(key, obj.httpMetadata?.contentType);
        if (!mimeType) {
            return {
                ok: false,
                error: 'That photo format cannot be sent to the AI provider. '
                    + 'Use a JPEG, PNG or WebP photo of the plate.',
            };
        }
        if (obj.size > MAX_PHOTO_BYTES || total + obj.size > MAX_TOTAL_BYTES) {
            return {
                ok: false,
                error: 'Those photos are too large to send for reading. '
                    + 'Select fewer, or smaller, photos of the plate.',
            };
        }
        total += obj.size;
        const bytes = new Uint8Array(await obj.arrayBuffer());
        photos.push({ photoId: key, image: { mimeType, base64: base64Of(bytes) } });
    }
    if (photos.length === 0) {
        return { ok: false, error: 'No photo was selected to read.' };
    }
    return { ok: true, photos };
}
