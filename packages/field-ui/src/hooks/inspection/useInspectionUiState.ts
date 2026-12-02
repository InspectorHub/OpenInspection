/**
 * Overlay / panel state slice for the inspection-editor state hook.
 *
 * Split out of `../useInspection.ts` (file-size cap): the speed-mode,
 * comment-library, UI-panel, section-picker, tags and published-version
 * state. Same `useState`/`useRef` calls in the same order — only the owner
 * moved.
 */

import { useEffect, useRef, useState } from "react";
import type { SpeedItem } from "../useSpeedRating";

export function useInspectionUiState() {
  // Speed mode
  const [speedMode, setSpeedMode] = useState(false);
  const [speedQueue, setSpeedQueue] = useState<number[]>([]);
  const [speedCurrent, setSpeedCurrent] = useState(0);
  // Rating-model scheme v11.6, §2 — the queue entry carries the item's own
  // words + override marker (see SpeedItem), so Speed Mode resolves this
  // item's levels instead of the global standard's.
  const speedItemsRef = useRef<SpeedItem[]>([]);

  // Comment library
  const [showCommentLibrary, setShowCommentLibrary] = useState(false);
  const [commentLibraryFilter, setCommentLibraryFilter] = useState("all");
  const [commentLibrarySearch, setCommentLibrarySearch] = useState("");
  const [commentLibrarySelectedIdx, setCommentLibrarySelectedIdx] = useState(0);

  // UI panels
  const [showPublishModal, setShowPublishModal] = useState(false);
  const [showCheatsheet, setShowCheatsheet] = useState(false);
  const [dockOpen, setDockOpen] = useState(false);
  const [burstCameraOpen, setBurstCameraOpen] = useState(false);
  const [burstCameraItemId, setBurstCameraItemId] = useState<string | null>(
    null,
  );

  // Section picker (G then S)
  const [sectionPickerOpen, setSectionPickerOpen] = useState(false);
  const [sectionPickerQuery, setSectionPickerQuery] = useState("");
  const [sectionPickerIdx, setSectionPickerIdx] = useState(0);

  // Tags
  const [tagsByItem, setTagsByItem] = useState<
    Record<string, Array<{ id: string; name: string; color?: string }>>
  >({});

  // Published version
  const [publishedVersion, setPublishedVersion] = useState(0);

  // Desktop detection
  const [isDesktop, setIsDesktop] = useState(
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true,
  );
  useEffect(() => {
    function onResize() {
      setIsDesktop(window.innerWidth >= 1024);
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return {
    speedMode,
    setSpeedMode,
    speedQueue,
    setSpeedQueue,
    speedCurrent,
    setSpeedCurrent,
    speedItemsRef,
    showCommentLibrary,
    setShowCommentLibrary,
    commentLibraryFilter,
    setCommentLibraryFilter,
    commentLibrarySearch,
    setCommentLibrarySearch,
    commentLibrarySelectedIdx,
    setCommentLibrarySelectedIdx,
    showPublishModal,
    setShowPublishModal,
    showCheatsheet,
    setShowCheatsheet,
    dockOpen,
    setDockOpen,
    burstCameraOpen,
    setBurstCameraOpen,
    burstCameraItemId,
    setBurstCameraItemId,
    sectionPickerOpen,
    setSectionPickerOpen,
    sectionPickerQuery,
    setSectionPickerQuery,
    sectionPickerIdx,
    setSectionPickerIdx,
    tagsByItem,
    setTagsByItem,
    publishedVersion,
    setPublishedVersion,
    isDesktop,
  };
}
