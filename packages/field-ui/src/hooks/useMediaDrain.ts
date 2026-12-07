/**
 * #181 PR-G — offline media drain orchestration for the inspection editor.
 *
 * Wires the offline media-upload queue (media-upload-queue.ts) to the live
 * collab Y.Doc: the store and the uploader come from the data source
 * (`media.store`, `media.uploader`); this hook adds an `onUploaded` that swaps
 * the pending doc entry to its real key, then triggers `drainMediaQueue` on each
 * collab (re)sync and when the host reports the network is back. Idempotent — the
 * queue's own in-flight guard + empty-queue no-op make repeat triggers safe.
 *
 * The uploader resolves the photo index at DRAIN time from the doc it is given.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type * as Y from 'yjs';
import { drainMediaQueue, PermanentUploadError } from '../collab/media-upload-queue';
import type { MediaUploader as DrainUploader, UploadResult } from '../collab/media-upload-queue';
import { clearPendingDerivative, dropPendingPhoto } from '../collab/pending-photo-drop';
import { dropPendingDefectPhoto, resolvePendingDefectPhoto } from '../collab/defect-photo-binding';
import { resolvePendingPhoto } from '../collab/results-binding';
import { useFieldDataSource } from '../context';
import { onlinePhotoRejectionMessages } from '../editor/photo-rejection-messages';
import type { MediaFileResult, MediaUploader } from '../media-types';

/**
 * The drain's uploader rejects to leave a record queued; the data source's answers
 * `{ ok: false }` instead. This maps one onto the other: an ok answer carries the one
 * key the record's kind produces, and a `permanent` refusal becomes a `PermanentUploadError`
 * so the drain stops retrying it.
 */
function asDrainUploader(uploader: MediaUploader): DrainUploader {
    return {
        async upload(rec): Promise<UploadResult> {
            const out = await uploader.upload(rec);
            if (!out.ok) throw out.permanent === true ? new PermanentUploadError(out.error) : new Error(out.error);
            if (rec.kind === 'photo') return { key: out.key };
            return rec.kind === 'crop' ? { croppedKey: out.key } : { annotatedKey: out.key };
        },
    };
}

/**
 * What the phone's connection line shows about the offline photo queue
 * (#490): whether a drain is in flight, how many photos it set out to
 * upload, and how many made it or failed. `total` is the store's photo
 * count at drain start; `uploaded + failed` is the progress so far.
 * `lastFinishedAt` is null until the first drain ends — a queue that never
 * drained has no finish to report, only a count.
 */
export interface MediaDrainStatus {
    draining: boolean;
    total: number;
    uploaded: number;
    failed: number;
    lastFinishedAt: number | null;
}

const IDLE_DRAIN_STATUS: MediaDrainStatus = { draining: false, total: 0, uploaded: 0, failed: 0, lastFinishedAt: null };

/**
 * Returns a stable `drain()` callback and auto-triggers it when the host reports the
 * network is back. The caller ALSO passes `drain` as the collab `onSynced` so a
 * reconnect drains the queue. No-op (collab off) when `doc` is null.
 * `status` is the drain's progress for the connection line (#490).
 */
export function useMediaDrain(
    inspectionId: string,
    doc: Y.Doc | null,
    revokePendingUrl?: (pendingId: string) => void,
): { drain: () => void; status: MediaDrainStatus } {
    const dataSource = useFieldDataSource();
    const docRef = useRef<Y.Doc | null>(doc);
    docRef.current = doc;
    const revokeRef = useRef(revokePendingUrl);
    revokeRef.current = revokePendingUrl;
    const [status, setStatus] = useState<MediaDrainStatus>(IDLE_DRAIN_STATUS);
    const drainingRef = useRef(false);

    const drain = useCallback(() => {
        const liveDoc = docRef.current;
        if (!liveDoc) return;
        // #490 — a second trigger while a drain runs is a no-op (and must
        // not reset the progress the first drain is reporting).
        if (drainingRef.current) return;
        drainingRef.current = true;
        setStatus((prev) => ({ ...prev, draining: true, total: 0, uploaded: 0, failed: 0 }));
        // The total is the store's photo count at drain start; it lands a
        // tick after the drain does, so the line reads "Uploading…" until then.
        void dataSource.media.store.list(inspectionId).then(
            (records) => setStatus((prev) => (prev.draining ? { ...prev, total: records.filter((r) => r.kind === 'photo').length } : prev)),
            () => {},
        );
        // Photo outcomes of this drain, announced once afterwards with the fixed wording (never host text). Crops and
        // annotations are not photos: they never enter the tally, so they cannot change a photo count.
        const outcomes: MediaFileResult[] = [];
        void drainMediaQueue({
            inspectionId,
            store: dataSource.media.store,
            uploader: asDrainUploader(dataSource.media.uploader(inspectionId, liveDoc)),
            onUploaded: (rec, result) => {
                // Swap the pending doc entry to the real key + clear pending fields.
                // #475 — a defect-targeted photo swaps into the DEFECT's
                // photos array, not the item's; the queue record's meta says
                // which one.
                if (rec.kind === 'photo' && rec.meta.targetType === 'defect') {
                    if (result.key) {
                        resolvePendingDefectPhoto(
                            liveDoc,
                            rec.meta.findingKey,
                            { kind: rec.meta.defectKind, id: rec.meta.customId },
                            rec.pendingId,
                            result.key,
                        );
                    }
                } else {
                    resolvePendingPhoto(
                        liveDoc,
                        rec.meta.findingKey,
                        rec.pendingId,
                        rec.kind,
                        rec.kind === 'photo' ? undefined : rec.meta.photoKey,
                        result,
                    );
                }
                revokeRef.current?.(rec.pendingId);
                if (rec.kind === 'photo') {
                    outcomes.push({ index: outcomes.length, ok: true });
                    setStatus((prev) => ({ ...prev, uploaded: prev.uploaded + 1 }));
                }
            },
            onRejected: (rec, reason) => {
                // The host will never take these bytes: the tile goes, the local copy goes, and the person is told why.
                // Only a brand-new photo has a tile of its own; a crop or annotation sits on a photo that stays, and its
                // refusal is not a photo count and is not announced (the editor checks the image before it queues one, so
                // this is a fallback): only its pending marker goes. The outcome is recorded first so a throwing step
                // below cannot hide it.
                if (rec.kind === 'photo') {
                    outcomes.push({ index: outcomes.length, ok: false, error: reason });
                    setStatus((prev) => ({ ...prev, failed: prev.failed + 1 }));
                    // #475 — drop the pending entry from the array it lives in.
                    if (rec.meta.targetType === 'defect') {
                        dropPendingDefectPhoto(
                            liveDoc,
                            rec.meta.findingKey,
                            { kind: rec.meta.defectKind, id: rec.meta.customId },
                            rec.pendingId,
                        );
                    } else {
                        dropPendingPhoto(liveDoc, rec.meta.findingKey, rec.pendingId);
                    }
                } else {
                    clearPendingDerivative(liveDoc, rec.meta.findingKey, rec.meta.photoKey, rec.pendingId);
                }
                revokeRef.current?.(rec.pendingId);
            },
            onCleanupFailed: (rec, error) => {
                // The photo is uploaded and swapped in; only the local copy stays until the next drain deletes it.
                console.error('Could not remove an uploaded photo from the local queue:', rec.pendingId, error);
            },
        }).then(() => {
            drainingRef.current = false;
            setStatus((prev) => ({ ...prev, draining: false, lastFinishedAt: Date.now() }));
            for (const message of onlinePhotoRejectionMessages(outcomes)) dataSource.notify(message, 'error', { durationMs: 8000 });
        }).catch((error: unknown) => {
            // The queue could not even be read. Nothing was dropped; the next trigger drains again.
            drainingRef.current = false;
            setStatus((prev) => ({ ...prev, draining: false, lastFinishedAt: Date.now() }));
            console.error('The offline photo queue could not be drained:', error);
        });
    }, [dataSource, inspectionId]);

    // Drain when the network returns (in addition to the collab onSynced trigger).
    useEffect(
        () =>
            dataSource.onOnlineChange((online) => {
                if (online) drain();
            }),
        [dataSource, drain],
    );

    return { drain, status };
}
