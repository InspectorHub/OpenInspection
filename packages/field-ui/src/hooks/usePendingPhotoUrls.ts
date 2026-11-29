/**
 * Pending (offline) photo blob URLs for the inspection editor.
 *
 * Split out of `./usePhotoOps.ts` (file-size cap): the pending-id set, the
 * objectURL loader + revocation effects, and the `pendingPhotoUrl` reader.
 * Same state, effects and dependency arrays — only the owner moved.
 */

import { useState, useCallback, useMemo, useEffect, useRef } from "react";
import type * as Y from "yjs";
import type { FieldDataSource } from "../data-source";
import type { ResultMap, SchemaSection } from "./useInspection";
import type { ItemPhoto } from "./usePhotoOps";

/** The pending-photo-URL slice of `usePhotoOps`. */
export function usePendingPhotoUrls(args: {
  collabDoc: Y.Doc | null;
  sections: SchemaSection[];
  results: ResultMap;
  getItemPhotos: (itemId: string, sectionId?: string) => ItemPhoto[];
  dataSource: FieldDataSource;
}) {
  const { collabDoc, sections, results, getItemPhotos, dataSource } = args;

  /* #181 PR-G — local objectURL map for pending (offline) media. A pending photo
   * entry has no servable R2 key, so the strip/viewer renders the LOCAL blob from
   * the media-pending store. The effect loads a blob URL for every pending id in
   * the inspection's results and revokes URLs when their entry resolves/unmounts.
   * Pending entries with NO local blob (another device's upload) get no URL → the
   * gallery shows an "uploading…" placeholder instead of a broken image. */
  const [pendingUrls, setPendingUrls] = useState<Record<string, string>>({});

  // Collect every pending id currently present in the live results map. A change
  // to this set (a new offline capture, or one resolving) re-runs the loader.
  const pendingIds = useMemo(() => {
    const ids = new Set<string>();
    if (!collabDoc) return ids;
    for (const sec of sections) {
      for (const it of sec.items || []) {
        for (const p of getItemPhotos(it.id)) {
          if (p.pendingId) ids.add(p.pendingId);
        }
      }
    }
    return ids;
    // results drives getItemPhotos; depend on it so resolution re-runs.
  }, [collabDoc, sections, results, getItemPhotos]);

  useEffect(() => {
    let cancelled = false;
    const created: Record<string, string> = {};
    void (async () => {
      for (const id of pendingIds) {
        if (pendingUrls[id]) continue; // already have a URL for this id
        const url = await dataSource.media.store.objectUrl(id); // null: gone, or not a real Blob
        if (cancelled) { if (url) URL.revokeObjectURL(url); break; }
        if (url) created[id] = url;
      }
      if (!cancelled && Object.keys(created).length > 0) {
        setPendingUrls((prev) => ({ ...prev, ...created }));
      }
    })();

    // Revoke URLs for ids that are no longer pending (entry resolved).
    setPendingUrls((prev) => {
      let changed = false;
      const next: Record<string, string> = {};
      for (const [id, url] of Object.entries(prev)) {
        if (pendingIds.has(id)) {
          next[id] = url;
        } else {
          if (typeof URL !== "undefined") URL.revokeObjectURL(url);
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    return () => {
      cancelled = true;
    };
    // `pendingUrls` is read but intentionally excluded: including it would re-run
    // on every URL we add and loop. New ids arrive via `pendingIds`.
  }, [pendingIds, dataSource]);

  // Revoke all objectURLs on unmount. `pendingUrlsRef` mirrors the latest map so
  // the unmount cleanup revokes everything without re-subscribing per change.
  const pendingUrlsRef = useRef(pendingUrls);
  pendingUrlsRef.current = pendingUrls;
  useEffect(() => {
    return () => {
      if (typeof URL === "undefined") return;
      for (const url of Object.values(pendingUrlsRef.current)) URL.revokeObjectURL(url);
    };
  }, []);

  /* #181 PR-G — resolve a pending entry's local blob URL for the strip/viewer.
   * Returns undefined when this client does not own the blob (another device). */
  const pendingPhotoUrl = useCallback(
    (pendingId: string): string | undefined => pendingUrls[pendingId],
    [pendingUrls],
  );

  return { pendingUrls, pendingPhotoUrl };
}
