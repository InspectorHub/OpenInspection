/*
 * "Download for offline use": the cached-copy check and the banner that
 * offers one tap to fetch the editor payload + photos while online.
 */
import { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { Banner, Button } from "@core/shared-ui";
import type { FieldDataSource } from "../data-source";
import { useInspectionState } from "../hooks/useInspection";
import {
  collectPhotoKeys,
  coreOfflineUrls,
  downloadForOffline,
  offlineBannerState,
  offlineCopyStatus,
  readOfflineBannerDismissal,
  writeOfflineBannerDismissal,
  type OfflineCopyStatus,
} from "../offline/download-for-offline";
import { m } from "../i18n";

export function useEditorOffline(ctx: {
  dataSource: FieldDataSource;
  state: ReturnType<typeof useInspectionState>;
  notify: FieldDataSource["notify"];
}) {
  const { dataSource, state, notify } = ctx;
   // #476 — "Download for offline use". The service worker only caches what
   // the device has already fetched, so an inspection opened for the first
   // time in a dead zone opens nothing. While online the banner offers one
   // tap to fetch the editor page + loader payload + photos now. The check
   // re-runs when the photo count changes and when the device comes back
   // online; while offline with no cached copy it says so, without a button
   // that could not work.
   //
   // A downloaded inspection gets no standing banner: success is a toast
   // that goes away, and reopening an already-downloaded inspection says
   // nothing. The not-downloaded banner can be dismissed; the dismissal is
   // remembered per inspection for the state it was made in, so it returns
   // when the state changes, and the download entry itself stays.
   const inspectionIdForOffline = String(state.inspection.id);
   const offlinePhotoKeys = useMemo(() => collectPhotoKeys(state.results), [state.results]);
   const offlinePhotoUrls = useMemo(
     () => offlinePhotoKeys.map((key) => dataSource.urls.photo(inspectionIdForOffline, key)),
     [dataSource, inspectionIdForOffline, offlinePhotoKeys],
   );
   const offlinePhotoUrlsRef = useRef(offlinePhotoUrls);
   offlinePhotoUrlsRef.current = offlinePhotoUrls;
   const [offlineStatus, setOfflineStatus] = useState<OfflineCopyStatus | null>(null);
   const [offlineDownloading, setOfflineDownloading] = useState(false);
   const [online, setOnline] = useState(() => dataSource.isOnline());
   const [dismissedState, setDismissedState] = useState<string | null>(() =>
     readOfflineBannerDismissal(inspectionIdForOffline),
   );
   useEffect(() => {
     setDismissedState(readOfflineBannerDismissal(inspectionIdForOffline));
   }, [inspectionIdForOffline]);
   useEffect(() => dataSource.onOnlineChange((isOnline) => setOnline(isOnline)), [dataSource]);
   useEffect(() => {
     let alive = true;
     void (async () => {
       const status = await offlineCopyStatus(inspectionIdForOffline, offlinePhotoUrlsRef.current);
       if (alive) setOfflineStatus(status);
     })();
     return () => { alive = false; };
   }, [inspectionIdForOffline, offlinePhotoKeys.length, online]);
   const handleOfflineDownload = useCallback(async () => {
     if (offlineDownloading) return;
     setOfflineDownloading(true);
     try {
       const result = await downloadForOffline(inspectionIdForOffline, [
         ...coreOfflineUrls(inspectionIdForOffline),
         ...offlinePhotoUrlsRef.current,
       ]);
       const status = await offlineCopyStatus(inspectionIdForOffline, offlinePhotoUrlsRef.current);
       setOfflineStatus(status);
       if (!result.ok || result.cached !== result.total) {
         notify(m.editor_offline_download_failed(), "error", { durationMs: 8000 });
       } else {
         notify(
           status.photosTotal > 0
             ? `${m.editor_offline_downloaded()} ${m.editor_offline_photos_cached({ cached: status.photosCached, total: status.photosTotal })}`
             : m.editor_offline_downloaded(),
           "success",
         );
       }
     } finally {
       setOfflineDownloading(false);
     }
   }, [inspectionIdForOffline, offlineDownloading, notify]);
   const downloadButton = (variant: "primary" | "ghost") => online ? (
     <Button
       variant={variant}
       size="sm"
       onClick={() => void handleOfflineDownload()}
       disabled={offlineDownloading}
       pending={offlineDownloading}
     >
       {offlineDownloading ? m.editor_offline_downloading() : m.editor_offline_download()}
     </Button>
   ) : null;
   const offlineBannerEl = (() => {
     if (!offlineStatus || !offlineStatus.supported) return null;
     const fullyCached = offlineStatus.inspectionCached && offlineStatus.photosCached === offlineStatus.photosTotal;
     if (fullyCached) return null;
     const bannerState = offlineBannerState(offlineStatus, online);
     if (dismissedState === bannerState) {
       // The banner is dismissed for this state, but the way to download is
       // not: a quiet entry stays while online.
       if (!online) return null;
       return (
         <div data-testid="offline-download-state" data-state="dismissed" className="mb-4 flex justify-end">
           {downloadButton("ghost")}
         </div>
       );
     }
     return (
       <div data-testid="offline-download-state" data-state={online ? "not-cached" : "not-cached-offline"} className="mb-4">
         <Banner
           tone="warn"
           dismissible
           onDismiss={() => {
             writeOfflineBannerDismissal(inspectionIdForOffline, bannerState);
             setDismissedState(bannerState);
           }}
           actions={downloadButton("primary")}
           className="text-[12px]"
         >
           {online ? m.editor_offline_not_downloaded() : m.editor_offline_not_downloaded_offline()}
         </Banner>
       </div>
     );
   })();
  return { offlineBannerEl };
}
