/*
 * The canned-comments library: the tenant library, the server-fetched
 * filtered rows for the drawer / SideRail tab, the filtered memo, and the
 * shared insert + snippets-open callbacks.
 */
import { useState, useCallback, useMemo, useEffect } from "react";
import { useInspectionState } from "../hooks/useInspection";
import { useFindings } from "../hooks/useFindings";
import { useCannedComments } from "../hooks/useCannedComments";

export function useEditorComments(ctx: {
  state: ReturnType<typeof useInspectionState>;
  findings: ReturnType<typeof useFindings>;
}) {
  const { state, findings } = ctx;
  /* ---------------------------------------------------------------- */
  /* Canned comments library */
  /* ---------------------------------------------------------------- */

  const comments = useCannedComments({
  inspectionId: String(state.inspection.id),
  severityForRatingId: state.severityForRatingId,
  });

  /* ---------------------------------------------------------------- */
  /* Server-fetched comments for the library drawer + SideRail tab   */
  /* ---------------------------------------------------------------- */

  const [serverComments, setServerComments] = useState<Array<{
  id: string; text: string; useCount?: number; lastUsedAt?: string | null;
  }>>([]);

  // Tracks whether the SideRail library tab is open; combined with
  // showCommentLibrary to decide when to fetch server comments.
  const [librarySideOpen, setLibrarySideOpen] = useState(false);

  useEffect(() => {
  if (!state.showCommentLibrary && !librarySideOpen) { setServerComments([]); return; }
  const ctx: { itemLabel?: string; section?: string; severity?: string; search?: string } = {};
  if (comments.filterMode === 'auto' && state.activeItem) {
  ctx.itemLabel = (state.activeItem.label || state.activeItem.name || '') as string;
  ctx.section   = state.currentSection?.title;
  const r = state.activeItemId ? state.getResult(state.activeItemId)?.rating : null;
  if (r && state.severityForRatingId) {
  ctx.severity = state.severityForRatingId(r as string);
  }
  }
  // Track H (IA-5) — the modal's search box queries the SERVER (SQL pushdown
  // over the whole tenant library incl. imported rows); it used to only reset
  // the keyboard cursor. Severity chips override the context-derived severity.
  const q = state.commentLibrarySearch.trim();
  if (q.length >= 2) ctx.search = q;
  if (['good', 'marginal', 'significant'].includes(state.commentLibraryFilter)) {
  ctx.severity = state.commentLibraryFilter;
  }
  let cancelled = false;
  const t = setTimeout(() => {
  comments.fetchFiltered(ctx).then((rows) => {
  if (cancelled) return;
  setServerComments(rows as Array<{ id: string; text: string; useCount?: number; lastUsedAt?: string | null }>);
  });
  }, q ? 250 : 0);
  return () => { cancelled = true; clearTimeout(t); };
  }, [
  state.showCommentLibrary,
  librarySideOpen,
  state.commentLibrarySearch,
  state.commentLibraryFilter,
  comments.sort,
  comments.filterMode,
  state.activeItemId,
  state.activeItem,
  state.currentSection,
  comments.fetchFiltered,
  state.getResult,
  state.severityForRatingId,
  ]);

  /* ---------------------------------------------------------------- */
  /* Comment library filtered items */
  /* ---------------------------------------------------------------- */

  const commentLibraryItems = useMemo(
  () =>
  comments.getFilteredComments(
  state.commentLibraryFilter,
  state.commentLibrarySearch,
  ),
  [comments, state.commentLibraryFilter, state.commentLibrarySearch],
  );

  /* ---------------------------------------------------------------- */
  /* Open-snippets callback (shared by keyboard shortcut + textarea trigger) */
  /* ---------------------------------------------------------------- */

  const openSnippets = useCallback(() => {
  if (!state.activeItemId) return;
  state.setCommentLibraryFilter("my-snippets");
  state.setCommentLibrarySearch("");
  state.setCommentLibrarySelectedIdx(0);
  state.setShowCommentLibrary(true);
  }, [state]);

  // Shared insert handler used by both the CommentLibraryDrawer and the
  // SideRail library tab — keeps the insert logic in one place (DRY).
  const onInsert = useCallback((sectionId: string, itemId: string, text: string) => {
  findings.insertComment(sectionId, itemId, text);
  }, [findings]);
  return {
    comments, serverComments, setLibrarySideOpen, commentLibraryItems, openSnippets, onInsert,
  };
}
