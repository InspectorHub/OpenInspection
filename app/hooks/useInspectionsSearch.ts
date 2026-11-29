/**
 * Server-side search for the inspections dashboard list, split from
 * app/hooks/useInspectionsList.ts to keep that file under the file-size cap.
 *
 * Owns the search fetcher, the fetched pages, and the debounce / load-more
 * wiring. The list hook keeps the query string and the hidden ids; this hook
 * reads both and returns the matching server rows.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useFetcher } from "react-router";
import type { InspectionSearchItem } from "~/routes/resources/inspection-search";

/**
 * @param searchQuery the current query string; empty clears the server rows.
 * @param hiddenIds ids the batch delete has hidden optimistically.
 */
export function useInspectionsSearch({ searchQuery, hiddenIds }: { searchQuery: string; hiddenIds: ReadonlySet<string> }) {
  /* ---- Server-side search (fetcher + state) ---- */
  const searchFetcher = useFetcher<{ inspections: InspectionSearchItem[]; hasMore: boolean; nextCursor: string | null }>();
  // Pages already fetched, each keyed by the cursor that fetched it (null = the first page). After a
  // write the router re-reads the URL the fetcher last loaded, which is only the LAST page; that
  // answer replaces its own page here and leaves the earlier ones alone.
  const [serverPages, setServerPages] = useState<Array<{ cursor: string | null; items: InspectionSearchItem[] }>>([]);
  const serverResults = useMemo(
    () => serverPages.flatMap((p) => p.items).filter((i) => !hiddenIds.has(i.id)),
    [serverPages, hiddenIds],
  );
  const [serverCursor, setServerCursor] = useState<string | null>(null);
  const [serverHasMore, setServerHasMore] = useState(false);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The cursor of the page last requested (null for a fresh search). */
  const requestedCursorRef = useRef<string | null>(null);

  // Debounce searchQuery → server-side search via BFF
  useEffect(() => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    if (!searchQuery.trim()) {
      setServerPages([]);
      setServerCursor(null);
      setServerHasMore(false);
      return;
    }
    searchDebounceRef.current = setTimeout(() => {
      requestedCursorRef.current = null;
      setServerPages([]);
      setServerCursor(null);
      searchFetcher.load(`/resources/inspection-search?q=${encodeURIComponent(searchQuery.trim())}`);
    }, 300);
    return () => { if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current); };
  }, [searchQuery]); // searchFetcher.load is stable; omitting it avoids infinite loop

  // Apply searchFetcher results (fresh search, load-more page, or a re-read of the last page)
  useEffect(() => {
    if (searchFetcher.state !== "idle" || !searchFetcher.data) return;
    const d = searchFetcher.data;
    const cursor = requestedCursorRef.current;
    setServerPages((prev) => {
      if (cursor === null) return [{ cursor, items: d.inspections }];
      return prev.some((p) => p.cursor === cursor)
        ? prev.map((p) => (p.cursor === cursor ? { cursor, items: d.inspections } : p))
        : [...prev, { cursor, items: d.inspections }];
    });
    setServerHasMore(d.hasMore ?? false);
    setServerCursor(d.nextCursor ?? null);
  }, [searchFetcher.state, searchFetcher.data]);

  /* ---- Server search load-more ---- */
  const handleSearchLoadMore = () => {
    if (!serverHasMore || !serverCursor || !searchQuery.trim()) return;
    requestedCursorRef.current = serverCursor;
    searchFetcher.load(`/resources/inspection-search?q=${encodeURIComponent(searchQuery.trim())}&cursor=${encodeURIComponent(serverCursor)}`);
  };

  return { searchFetcher, serverResults, serverHasMore, handleSearchLoadMore };
}
